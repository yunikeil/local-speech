import single from '../wasm/tinyasr.wasm';
import multi from '../wasm/tinyasr-mt.wasm';
import { initialize } from '../wasm/threads.js';
import { catalog, resolveLanguage } from './catalog.js';
import type { Engine, EngineOptions, Publish } from './engine.js';
import { Models, inflate } from './models.js';
import { SpeechError, type Segment, type Word } from './types.js';

type NativeEvent =
  | { type: 'partial'; open: Word[]; tail: Word[] }
  | { type: 'commit'; words: Word[] }
  | { type: 'eou'; at: number; p: number };

const RATE = 16_000;
const unpack = (encoded: string) => inflate(Uint8Array.from(atob(encoded), c => c.charCodeAt(0)));
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function segment(words: Word[], language: string): Segment {
  return { language, words, text: words.map((w, i) => (i && !w.join ? ' ' : '') + w.text).join('') };
}

// A single WASM instance owns the VAD, detector, and at most one loaded ASR pack.
export class TinyASR implements Engine {
  private models: Models;
  private x!: Awaited<ReturnType<typeof initialize>>['functions'];
  private memory!: WebAssembly.Memory;
  private threads = 1;
  private vad!: Uint8Array;
  private lid = 0;
  private model = 0;
  private pack = '';
  private session = 0;
  private language = '';
  private words: Word[] = [];
  private speaking = false;
  private prefix = new Float32Array(3 * RATE);
  private filled = 0;
  private offset = 0;

  constructor(private options: EngineOptions, private publish: Publish) {
    this.models = new Models(options.modelBaseUrl, options.cache, p => publish('progress', p));
  }

  private string(p: number): string {
    if (!p) return '';
    const bytes = new Uint8Array(this.memory.buffer);
    let end = p;
    while (bytes[end]) end++;
    return decoder.decode(bytes.slice(p, end));
  }

  // Never retain a view across a native call. WASM may grow its linear memory.
  private alloc<T>(n: number, use: (ptr: number) => T): T {
    const p = this.x.tinyasr_alloc(n);
    if (!p) throw new Error('WASM allocation failed');
    try { return use(p); }
    finally { this.x.tinyasr_dealloc(p, n); }
  }

  private bytes<T>(data: Uint8Array, use: (ptr: number, size: number) => T): T {
    return this.alloc(data.length, p => {
      new Uint8Array(this.memory.buffer, p, data.length).set(data);
      return use(p, data.length);
    });
  }

  private pcm<T>(data: Float32Array, use: (ptr: number, count: number) => T): T {
    return this.alloc(data.byteLength, p => {
      new Float32Array(this.memory.buffer, p, data.length).set(data);
      return use(p, data.length);
    });
  }

  private checked(build: (err: number, n: number) => number) {
    return this.alloc(512, err => {
      new Uint8Array(this.memory.buffer)[err] = 0;
      const handle = build(err, 512);
      if (!handle) throw new Error(this.string(err) || 'TinyASR initialization failed');
      return handle;
    });
  }

  private configure(handle: number, set: (...args: number[]) => number) {
    if (this.threads > 1) set(handle, this.x.tinyasr_web_parallel_for(), 0, this.threads);
  }

  async prepare() {
    const threaded = this.options.threads > 1 && globalThis.crossOriginIsolated;
    const [runtime, vad, detector] = await Promise.all([
      Promise.all([unpack(single), threaded ? unpack(multi) : undefined])
        .then(([wasm, mt]) => initialize(wasm, mt, this.options.threads)),
      this.models.read('silero_vad.onnx.gz'),
      this.options.language === 'auto' ? this.models.read('tinylid.bin.gz') : undefined,
    ]);
    this.memory = runtime.memory;
    this.x = runtime.functions;
    this.threads = runtime.threads;
    this.vad = new Uint8Array(vad);
    if (detector) {
      const lid = new Uint8Array(detector);
      this.lid = this.bytes(lid, this.x.tinylid_load);
      if (!this.lid || this.bytes(this.vad, (v, n) => this.x.tinylid_set_vad(this.lid, v, n)) !== 0)
        throw new SpeechError('MODEL', 'Could not load TinyLID or Silero VAD');
      this.configure(this.lid, this.x.tinylid_set_parallel_for);
    } else await this.load(this.options.language);
    return this.threads;
  }

  private async load(language: string) {
    // Report the detector's decision even while its ASR pack is still downloading.
    if (this.lid) this.publish('language', {language});
    const [file] = catalog[language];
    if (this.pack !== file) {
      const data = new Uint8Array(await this.models.read(file));
      if (this.model) this.x.tinyasr_free(this.model);
      this.pack = '';
      this.model = 0;
      this.model = this.bytes(data, (p, n) => this.bytes(this.vad, (v, size) =>
        this.checked((err, len) => this.x.tinyasr_load(p, n, v, size, err, len))));
      this.configure(this.model, this.x.tinyasr_set_parallel_for);
      this.pack = file;
    }
    this.language = language;
  }

  private detect(audio: Float32Array) {
    if (!audio.length) return '';
    const candidates = encoder.encode(Object.keys(catalog).join(',') + '\0');
    return this.bytes(candidates, list => this.pcm(audio, (p, n) => this.alloc(64, out => {
      const rc = this.x.tinylid_detect(this.lid, p, n, list, out, 64, 0);
      if (rc < 0) throw new SpeechError('LANGUAGE', 'Language detection failed');
      if (!rc) return '';
      const code = this.string(out);
      const language = resolveLanguage(code);
      if (!language) throw new SpeechError('LANGUAGE', 'Unsupported detection: ' + code);
      return language;
    })));
  }

  private open(live: boolean) {
    if (!this.lid) this.publish('language', {language: this.language});
    return this.bytes(encoder.encode(this.language + '\0'), lang => this.checked((err, n) =>
      live ? this.x.tinyasr_session_new(this.model, lang, this.x.tinyasr_clock(), 1, 0, err, n)
           : this.x.tinyasr_file_new(this.model, lang, 0, err, n)));
  }

  private end(at: number) {
    if (this.speaking) this.publish('speechend', {at});
    this.speaking = false;
  }

  private events(data: NativeEvent[], live = true) {
    for (const event of data) {
      if (event.type === 'eou') {
        if (event.p > 0.5) this.end(event.at + this.offset);
        continue;
      }
      const words = event.type === 'partial' ? [...event.open, ...event.tail] : event.words;
      if (this.offset) for (const word of words) {
        word.start += this.offset;
        word.end += this.offset;
      }
      // An eou can immediately precede the final commit for the same turn.
      if (live && event.type === 'partial' && words.length && !this.speaking) {
        this.speaking = true;
        this.publish('speechstart', {at: words[0].start});
      }
      if (event.type === 'partial') this.publish('partial', segment(words, this.language));
      else if (words.length) {
        for (const word of words) this.words.push(word);
        this.publish('result', segment(words, this.language));
        if (live) this.end(words[words.length - 1].end);
      }
    }
  }

  start() {
    this.words = [];
    this.filled = this.offset = 0;
    this.language = this.options.language;
    this.speaking = false;
    if (!this.lid) this.session = this.open(true);
  }

  private feed(pcm: Float32Array) {
    const events = this.pcm(pcm, (p, n) => this.string(this.x.tinyasr_session_push(this.session, p, n)));
    this.events(JSON.parse(events));
  }

  private async identify() {
    const initial = this.prefix.subarray(0, this.filled);
    const language = this.detect(initial);
    if (language) {
      await this.load(language);
      this.session = this.open(true);
      for (let i = 0; i < initial.length; i += 640) this.feed(initial.subarray(i, i + 640));
      this.filled = 0;
    } else if (this.filled === this.prefix.length) {
      // Preserve timing and the most recent second across silent windows.
      this.prefix.copyWithin(0, this.filled - RATE);
      this.offset += (this.filled - RATE) / RATE;
      this.filled = RATE;
    }
  }

  async push(pcm: Float32Array) {
    while (!this.session && pcm.length) {
      const count = Math.min(this.prefix.length - this.filled, pcm.length);
      this.prefix.set(pcm.subarray(0, count), this.filled);
      this.filled += count;
      pcm = pcm.subarray(count);
      if (this.filled === this.prefix.length) await this.identify();
    }
    if (pcm.length) this.feed(pcm);
  }

  async finish() {
    if (!this.session && this.filled) await this.identify();
    if (this.session) {
      try { this.events(JSON.parse(this.string(this.x.tinyasr_session_finish(this.session)))); }
      finally { this.x.tinyasr_session_free(this.session); this.session = 0; }
    }
    this.end(this.words.at(-1)?.end ?? this.offset);
    this.prefix.fill(0);
    return segment(this.words, this.language);
  }

  async file(audio: Float32Array) {
    this.words = [];
    this.offset = 0;
    if (this.lid) {
      let lang = '';
      for (let i = 0; i < audio.length && !lang; i += RATE * 59)
        lang = this.detect(audio.subarray(i, i + RATE * 60));
      if (!lang) return segment([], 'auto');
      await this.load(lang);
    }
    const f = this.open(false);
    const drain = () => {
      for (let p; (p = this.x.tinyasr_file_next(f));)
        this.events([{type: 'commit', words: JSON.parse(this.string(p))}], false);
    };
    try {
      for (let i = 0; i < audio.length; i += 80000) {
        this.pcm(audio.subarray(i, i + 80000), (p, n) => this.x.tinyasr_file_push(f, p, n));
        drain();
      }
      this.x.tinyasr_file_finish(f);
      drain();
      return segment(this.words, this.language);
    } finally { this.x.tinyasr_file_free(f); }
  }
}

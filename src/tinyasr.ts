import single from '../wasm/tinyasr.wasm';
import multi from '../wasm/tinyasr-mt.wasm';
import { initialize } from '../wasm/threads.js';
import { catalog, resolveLanguage } from './catalog.js';
import { chooseLanguage, DEFAULT_LANGUAGE_THRESHOLD, detectorCode, nextCheck, type Prediction } from './language.js';
import type { Engine, EngineOptions, Publish } from './engine.js';
import { ModelLoader, inflate, supportFiles } from './models.js';
import { ReplayBuffer } from './replay.js';
import { SpeechError, type Segment, type Word } from './types.js';

type NativeEvent =
  | { type: 'partial'; open: Word[]; tail: Word[] }
  | { type: 'commit' | 'replace'; words: Word[] }
  | { type: 'eou'; at: number; p: number };

const RATE = 16_000;
const unpack = (encoded: string) => inflate(Uint8Array.from(atob(encoded), c => c.charCodeAt(0)));
const encoder = new TextEncoder();
const decoder = new TextDecoder();

// A single WASM instance owns the VAD, detector, and at most one loaded ASR pack.
export class TinyASR implements Engine {
  private models: ModelLoader;
  private x!: Awaited<ReturnType<typeof initialize>>['functions'];
  private memory!: WebAssembly.Memory;
  private threads = 1;
  private vad!: Uint8Array;
  private para?: Uint8Array;
  private replay?: ReplayBuffer;
  private lid = 0;
  private codes: (string | undefined)[] = [];
  private candidates!: Uint8Array<ArrayBuffer>;
  private model = 0;
  private pack = '';
  private session = 0;
  private language = '';
  private words: Word[] = [];
  private speaking = false;
  private lastSpeechEnd = 0;
  private prefix = new Float32Array(10 * RATE);
  private checkAt = 3 * RATE;
  private languageThreshold = DEFAULT_LANGUAGE_THRESHOLD;
  private pending: Prediction[] = [];
  private confidence?: number;
  private filled = 0;
  private offset = 0;

  constructor(private options: EngineOptions, private publish: Publish) {
    this.models = new ModelLoader(options.modelBaseUrl, options.cache, p => publish('progress', p));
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
    const language = this.options.language;
    const [runtime, vad, model, para] = await Promise.all([
      Promise.all([unpack(single), threaded ? unpack(multi) : undefined])
        .then(([wasm, mt]) => initialize(wasm, mt, this.options.threads)),
      this.models.read(supportFiles['silero-vad']),
      this.models.read(language === 'auto' ? supportFiles.tinylid : catalog[language][0]),
      this.options.paragraphs ? this.models.read(supportFiles.tinypar).catch(() => {
        this.publish('warning', {feature:'paragraphs', message:'TinyPar unavailable. Using plain text.'});
        return undefined;
      }) : undefined,
    ]);
    this.memory = runtime.memory;
    this.x = runtime.functions;
    this.threads = runtime.threads;
    this.vad = new Uint8Array(vad);
    this.para = para && new Uint8Array(para);
    if (language === 'auto') {
      const lid = new Uint8Array(model);
      this.lid = this.bytes(lid, this.x.tinylid_load);
      if (!this.lid || this.bytes(this.vad, (v, n) => this.x.tinylid_set_vad(this.lid, v, n)) !== 0)
        throw new SpeechError('MODEL', 'Could not load TinyLID or Silero VAD');
      this.configure(this.lid, this.x.tinylid_set_parallel_for);
      const allowed = this.options.candidates;
      const codes = [...new Set((allowed ?? Object.keys(catalog)).map(detectorCode))];
      this.candidates = encoder.encode(codes.join(',') + '\0');
      this.codes = Array.from({length: this.x.tinylid_num_languages(this.lid)}, (_, i) => {
        const code = this.string(this.x.tinylid_language(this.lid, i));
        return allowed ? allowed.find(c => detectorCode(c) === code) : resolveLanguage(code);
      });
    } else await this.load(language, undefined, model);
    return this.threads;
  }

  private async load(language: string, confidence?: number, prepared?: ArrayBuffer, candidates?: Prediction[]) {
    // Report the detector's decision even while its ASR pack is still downloading.
    this.confidence = confidence;
    if (this.lid) this.publish('language', {language, confidence, candidates});
    const [file] = catalog[language];
    if (this.pack !== file) {
      const data = new Uint8Array(prepared ?? await this.models.read(file));
      if (this.model) this.x.tinyasr_free(this.model);
      this.pack = '';
      this.model = 0;
      this.model = this.bytes(data, (p, n) => this.bytes(this.vad, (v, size) =>
        this.checked((err, len) => this.x.tinyasr_load(p, n, v, size, err, len))));
      this.configure(this.model, this.x.tinyasr_set_parallel_for);
      // TinyASR requires the formatter to be linked before opening any session or file.
      if (this.para && !this.bytes(this.para, (p, n) => this.x.tinyasr_set_para(this.model, p, n, 0, 0)))
        this.publish('warning', {feature:'paragraphs', message:'Could not initialize TinyPar. Using plain text.'});
      this.pack = file;
    }
    this.language = language;
  }

  private detect(audio: Float32Array): Prediction[] {
    if (!audio.length) return [];
    // Same VAD, fast prediction and candidate restriction as tinylid_detect, but
    // keep the runner-up too so a near tie can be resolved without a second pass.
    return this.pcm(audio, (p, n) => this.alloc(audio.byteLength, speech => {
      const length = Number(this.x.tinylid_speech(this.lid, p, n, speech));
      if (length < 0 || length > n) throw new SpeechError('LANGUAGE', 'Speech detection failed');
      if (!length) return [];
      return this.alloc(this.codes.length * 4, out => {
        const rc = this.x.tinylid_predict_parallel(this.lid, speech, length, RATE, +this.options.accurate, out);
        if (rc || this.bytes(this.candidates, list => this.x.tinylid_restrict(this.lid, out, list, out)))
          throw new SpeechError('LANGUAGE', 'Language detection failed');
        const scores = new Float32Array(this.memory.buffer, out, this.codes.length);
        const ranked: Prediction[] = [];
        this.codes.forEach((language, i) => {
          if (language && scores[i] > 0) ranked.push({language, confidence: scores[i]});
        });
        return ranked.sort((a, b) => b.confidence - a.confidence);
      });
    }));
  }

  private segment(raw: Word[]): Segment {
    // TinyPar emits zero-duration newline tokens. Keep timing on spoken words only.
    const words: Word[] = [];
    let text = '', separator = '';
    for (const word of raw) {
      if (word.text === '\n' || word.text === '\n\n') {
        separator = word.text;
        continue;
      }
      if (words.length) text += separator || (word.join ? '' : ' ');
      text += word.text;
      words.push(separator ? {...word, breakBefore:separator === '\n\n' ? 'paragraph' : 'line'} : word);
      separator = '';
    }
    return {text, words, language: this.language, languageConfidence: this.confidence};
  }

  private open(live: boolean, notify = true) {
    if (notify && !this.lid) this.publish('language', {language: this.language});
    const {vocabulary, context, vocabularyWeight, beam, lowCpu} = this.options;
    const create = (terms: number, background: number) => {
      const handle = this.bytes(encoder.encode(this.language + '\0'), lang => this.checked((err, n) =>
        live ? this.x.tinyasr_session_new(this.model, lang, this.x.tinyasr_clock(), beam, +lowCpu, err, n)
             : this.x.tinyasr_file_new(this.model, lang, beam, err, n)));
      if (terms || background) {
        // Explicit terms take priority over background text.
        const setContext = live ? this.x.tinyasr_session_set_context : this.x.tinyasr_file_set_context;
        setContext(handle, terms, background, 0, vocabularyWeight);
      }
      return handle;
    };
    const withText = (text: string, use: (ptr: number) => number) =>
      text ? this.bytes(encoder.encode(text + '\0'), use) : use(0);
    return withText(vocabulary, terms => withText(context, background => create(terms, background)));
  }

  private end(at: number, confidence?: number) {
    if (!this.speaking) return;
    this.speaking = false;
    this.lastSpeechEnd = at;
    this.publish('speechend', confidence === undefined ? {at} : {at, confidence});
  }

  private events(data: NativeEvent[], live = true) {
    for (const event of data) {
      if (event.type === 'eou') {
        if (event.p > 0.5) this.end(event.at + this.offset, event.p);
        continue;
      }
      const words = event.type === 'partial' ? [...event.open, ...event.tail] : event.words;
      if (this.offset) for (const word of words) {
        word.start += this.offset;
        word.end += this.offset;
      }
      if (event.type === 'replace') {
        this.words = words;
        continue;
      }
      // TinyASR can revise the same partial after an end-of-turn event.
      if (live && event.type === 'partial' && !this.speaking && words.length && words[0].start >= this.lastSpeechEnd) {
        this.speaking = true;
        this.publish('speechstart', {at: words[0].start});
      }
      if (event.type === 'partial') this.publish('partial', this.segment(words));
      else if (words.length) {
        for (const word of words) this.words.push(word);
        this.publish('result', this.segment(words));
        if (live) this.end(words[words.length - 1].end);
      }
    }
  }

  start(replayId?: string, languageThreshold = DEFAULT_LANGUAGE_THRESHOLD) {
    this.languageThreshold = languageThreshold;
    this.replay = replayId ? new ReplayBuffer(replayId) : undefined;
    this.words = [];
    this.pending = [];
    this.checkAt = 3 * RATE;
    this.confidence = undefined;
    this.filled = this.offset = 0;
    this.language = this.options.language;
    this.speaking = false;
    this.lastSpeechEnd = 0;
    if (!this.lid) this.session = this.open(true);
  }

  private feed(pcm: Float32Array) {
    const events = this.pcm(pcm, (p, n) => this.string(this.x.tinyasr_session_push(this.session, p, n)));
    this.events(JSON.parse(events));
  }

  private async identify(finishing = false) {
    const initial = this.prefix.subarray(0, this.filled);
    const predictions = this.detect(initial);
    if (predictions.length) this.pending = predictions;
    if (!this.pending.length) {
      if (finishing) return;
      // Preserve timing and the most recent second across silent windows.
      this.prefix.copyWithin(0, this.filled - RATE, this.filled);
      this.offset += (this.filled - RATE) / RATE;
      this.filled = RATE;
      return;
    }
    const best = this.pending[0];
    const next = finishing ? undefined : nextCheck(this.filled / RATE, best, this.languageThreshold);
    if (next !== undefined) {
      this.checkAt = next * RATE;
      this.publish('detecting', {...best, candidates:this.pending, nextCheckSeconds: next});
      return;
    }
    const early = !finishing && this.filled < this.prefix.length;
    const {language, confidence} = chooseLanguage(this.pending, navigator.language, early ? this.languageThreshold : 0);
    await this.load(language, confidence, undefined, this.pending);
    this.pending = [];
    this.session = this.open(true);
    // Replay once, after choosing. No provisional text or downloads for rejected guesses.
    for (let i = 0; i < initial.length; i += 640) this.feed(initial.subarray(i, i + 640));
    this.filled = 0;
    this.prefix.fill(0);
  }

  async push(pcm: Float32Array) {
    // Capture before language detection removes silence or replays its prefix.
    if (this.replay) {
      try { await this.replay.append(pcm); }
      catch {
        await this.releaseReplay();
        this.publish('warning', {feature:'secondPass', message:'Temporary storage unavailable. Keeping live text.'});
      }
    }
    while (!this.session && pcm.length) {
      const count = Math.min(this.checkAt - this.filled, pcm.length);
      this.prefix.set(pcm.subarray(0, count), this.filled);
      this.filled += count;
      pcm = pcm.subarray(count);
      if (this.filled === this.checkAt) await this.identify();
    }
    if (pcm.length) this.feed(pcm);
  }

  private async releaseReplay() {
    const replay = this.replay;
    this.replay = undefined;
    try { await replay?.clear(); }
    catch { this.publish('warning', {feature:'cleanup', message:'Could not remove temporary audio storage.'}); }
  }

  async finish() {
    try {
      const live = await this.finishLive();
      if (!this.replay || this.language === 'auto') return live;
      this.publish('refining', live);
      try {
        const refined = await this.decode(this.replay.chunks(), false, this.replay.samples);
        if (refined.words.length || !live.words.length) return refined;
      } catch { /* A failed optional pass must not discard the live transcript. */ }
      this.publish('warning', {feature:'secondPass', message:'Could not refine the recording. Keeping live text.'});
      return live;
    } finally { await this.releaseReplay(); }
  }

  private async finishLive() {
    if (!this.session && this.filled) await this.identify(true);
    if (this.session) {
      try { this.events(JSON.parse(this.string(this.x.tinyasr_session_finish(this.session)))); }
      finally { this.x.tinyasr_session_free(this.session); this.session = 0; }
    }
    this.end(this.words.at(-1)?.end ?? this.offset);
    this.prefix.fill(0);
    return this.segment(this.words);
  }

  async file(chunks: AsyncIterableIterator<Float32Array>, total: number, detectOnly: boolean) {
    this.words = [];
    this.offset = 0;
    const duration = total / RATE;
    if (!detectOnly) this.publish('transcribing', {position:0, duration, percent:0});
    const prefix: Float32Array[] = [];
    if (this.lid) {
      this.language = 'auto';
      this.confidence = undefined;
      // Search bounded windows for speech. Retain the last block across silent
      // windows so that a word straddling a boundary is still recognized.
      let read = 0;
      for (;;) {
        let length = prefix[0]?.length ?? 0;
        while (length < 30 * RATE && read < total) {
          const next = await chunks.next();
          if (next.done) throw new SpeechError('DECODE', 'Incomplete audio file');
          prefix.push(next.value);
          length += next.value.length;
          read += next.value.length;
        }
        const audio = new Float32Array(length);
        let at = 0;
        for (const block of prefix) { audio.set(block, at); at += block.length; }
        const candidates = this.detect(audio);
        if (candidates.length) {
          const best = chooseLanguage(candidates, navigator.language);
          if (detectOnly) return {...best, candidates};
          await this.load(best.language, best.confidence, undefined, candidates);
          break;
        }
        if (read >= total) {
          if (detectOnly) return null;
          this.publish('transcribing', {position:duration, duration, percent:100});
          return this.segment([]);
        }
        prefix.splice(0, prefix.length - 1);
        this.offset = (read - prefix[0].length) / RATE;
        if (!detectOnly) this.publish('transcribing', {position:this.offset, duration, percent:this.offset / duration * 100});
      }
    }
    async function* all() {
      yield* prefix;
      prefix.length = 0;
      yield* chunks;
    }
    return this.decode(all(), true, total);
  }

  private async decode(chunks: AsyncIterable<Float32Array>, emitResults: boolean, total: number) {
    // Replay includes the original silence, including any skipped by live detection.
    const duration = total / RATE;
    if (!emitResults) {
      this.offset = 0;
      this.publish('transcribing', {position:0, duration, percent:0});
    }
    this.words = [];
    const f = this.open(false, emitResults);
    const drain = () => {
      for (let p; (p = this.x.tinyasr_file_next(f));) {
        const words: Word[] = JSON.parse(this.string(p));
        if (emitResults) this.events([{type:'commit', words}], false);
        else for (const word of words) this.words.push(word);
      }
    };
    let position = this.offset;
    try {
      for await (const chunk of chunks) {
        this.pcm(chunk, (p, n) => this.x.tinyasr_file_push(f, p, n));
        drain();
        const decoded = this.offset + this.x.tinyasr_file_position(f);
        if (decoded > position && decoded < duration) {
          position = decoded;
          this.publish('transcribing', {position, duration, percent:position / duration * 100});
        }
      }
      this.x.tinyasr_file_finish(f);
      drain();
      this.publish('transcribing', {position:duration, duration, percent:100});
      return this.segment(this.words);
    } finally { this.x.tinyasr_file_free(f); }
  }
}

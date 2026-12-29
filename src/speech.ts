import workerSource from './worker.ts?inline';
import { capture, decodeAudio } from './audio.js';
import { resolveLanguage } from './catalog.js';
import { modelDirectory } from './models.js';
import { DEFAULT_LANGUAGE_THRESHOLD } from './language.js';
import { removeReplay } from './replay.js';
import { Events } from './events.js';
import { toSRT, toVTT } from './subtitles.js';
import { SpeechError } from './types.js';
import type { ErrorCode, Segment, SpeechOptions, SpeechState, Transcript } from './types.js';
import type { Request, EngineOptions } from './engine.js';

function validateThreshold(value = DEFAULT_LANGUAGE_THRESHOLD): number {
  if (!Number.isFinite(value) || value < 0 || value > 1)
    throw new SpeechError('OPTIONS', 'languageThreshold must be between 0 and 1');
  return value;
}

function vocabularyText(words: readonly string[] = []): string {
  if (!Array.isArray(words)) throw new SpeechError('OPTIONS', 'vocabulary must be an array of strings');
  const terms = new Set<string>();
  for (const word of words) {
    if (typeof word !== 'string' || word.includes('\0'))
      throw new SpeechError('OPTIONS', 'Vocabulary entries must be strings without null characters');
    const term = word.trim();
    if (term) terms.add(term);
  }
  return [...terms].join('\n');
}

function transcript(segment: Segment): Transcript {
  return {...segment, toSRT: () => toSRT(segment.words), toVTT: () => toVTT(segment.words)};
}

function wrap(reason: unknown, fallback: ErrorCode): SpeechError {
  if (reason instanceof SpeechError) return reason;
  const name = (reason as Error)?.name;
  const code = name === 'NotAllowedError' ? 'PERMISSION' :
    name === 'NotSupportedError' ? 'UNSUPPORTED' : fallback;
  return new SpeechError(code, (reason as Error)?.message ?? String(reason), reason);
}

export class Speech extends Events {
  private status: SpeechState = 'idle';
  private count = 0;
  private options: EngineOptions;
  private readonly secondPass: boolean;
  private readonly languageThreshold: number;
  private replayId?: string;
  private worker?: Worker;
  private url?: string;
  private init?: Promise<void>;
  private closing?: Promise<Transcript>;
  private active?: AbortController;
  private input?: Awaited<ReturnType<typeof capture>>;
  private last?: Transcript;
  private sequence = 0;
  private pending = new Map<number, {resolve: (v: unknown) => void; reject: (e: SpeechError) => void}>();

  constructor(options: SpeechOptions = {}) {
    super();
    const code = options.language ?? 'auto';
    const language = code === 'auto' ? code : resolveLanguage(code);
    if (!language) throw new SpeechError('LANGUAGE', 'Unsupported language: ' + code);
    const threads = options.threads === undefined || options.threads === 'auto'
      ? Math.min(4, globalThis.navigator?.hardwareConcurrency || 1) : options.threads;
    if (!Number.isInteger(threads) || threads < 1 || threads > 16)
      throw new SpeechError('OPTIONS', 'threads must be auto or an integer from 1 to 16');
    const modelBaseUrl = modelDirectory(options.modelBaseUrl);
    if (options.secondPass !== undefined && typeof options.secondPass !== 'boolean')
      throw new SpeechError('OPTIONS', 'secondPass must be a boolean');
    if (options.paragraphs !== undefined && typeof options.paragraphs !== 'boolean')
      throw new SpeechError('OPTIONS', 'paragraphs must be a boolean');
    this.secondPass = options.secondPass ?? false;
    this.languageThreshold = validateThreshold(options.languageThreshold);
    this.options = {
      language, threads, modelBaseUrl, vocabulary: vocabularyText(options.vocabulary),
      cache: options.cache ?? true, paragraphs: options.paragraphs ?? true
    };
  }

  get state(): SpeechState { return this.status; }
  get threads(): number { return this.count; }

  static async transcribe(file: Blob, options?: SpeechOptions) {
    const speech = new Speech(options);
    try { return await speech.transcribe(file); }
    finally { speech.dispose(); }
  }

  private check() {
    if (this.status === 'disposed') throw new SpeechError('DISPOSED', 'This Speech instance has been disposed');
  }

  private begin(state: SpeechState) {
    this.check();
    if (this.active) throw new SpeechError('BUSY', 'Finish the current operation first');
    this.status = state;
    this.active = new AbortController();
    return this.active;
  }

  private reset(error: SpeechError) {
    this.worker?.terminate();
    if (this.replayId) {
      void removeReplay(this.replayId).catch(() => {});
      this.replayId = undefined;
    }
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = this.worker = this.init = this.input = this.closing = undefined;
    this.count = 0;
    this.active?.abort(error);
    this.active = undefined;
    for (const wait of this.pending.values()) wait.reject(error);
    this.pending.clear();
    if (this.status !== 'disposed') {
      this.status = 'idle';
      this.emit('error', error);
    }
  }

  private rpc<T>(request: Request): Promise<T> {
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      this.pending.set(id, {resolve: value => resolve(value as T), reject});
      this.worker!.postMessage({...request, id}, 'pcm' in request ? [request.pcm.buffer] : []);
    });
  }

  private async boot() {
    if (typeof Worker === 'undefined' || typeof DecompressionStream === 'undefined' ||
        !globalThis.crypto?.subtle || !globalThis.WebAssembly)
      throw new SpeechError('UNSUPPORTED', 'Use a modern browser on HTTPS or localhost');
    this.url = URL.createObjectURL(new Blob([workerSource], {type:'text/javascript'}));
    const worker = this.worker = new Worker(this.url, {name:'local-speech'});
    worker.onmessage = ({data}) => {
      if (worker !== this.worker) return;
      if (data.code) this.reset(new SpeechError(data.code, data.message));
      else if (data.event) this.emit(data.event, data.data);
      else {
        this.pending.get(data.id)?.resolve(data.value);
        this.pending.delete(data.id);
      }
    };
    worker.onerror = event => {
      if (worker === this.worker) this.reset(new SpeechError('ENGINE', event.message || 'Worker failed to load'));
    };
    const threads = await this.rpc<number>({op:'prepare', options:this.options});
    this.check();
    this.count = threads;
    if (this.status === 'preparing') this.status = 'ready';
  }

  async prepare(): Promise<void> {
    this.check();
    if (!this.init) {
      if (!this.active) this.status = 'preparing';
      const task = this.init = this.boot();
      try { await task; }
      catch (reason) {
        const error = wrap(reason, 'ENGINE');
        if (this.init === task) this.reset(error);
        throw error;
      }
    } else await this.init;
  }

  async start(stream?: MediaStream, options: Pick<SpeechOptions, 'secondPass' | 'languageThreshold'> = {}): Promise<void> {
    const {secondPass = this.secondPass, languageThreshold = this.languageThreshold} = options;
    validateThreshold(languageThreshold);
    if (typeof secondPass !== 'boolean') throw new SpeechError('OPTIONS', 'secondPass must be a boolean');
    const session = this.begin('starting');
    this.last = undefined;
    const queue: Float32Array[] = [];
    let started = false;
    const send = (pcm: Float32Array) => {
      this.worker!.postMessage({op:'push', pcm}, [pcm.buffer]);
    };
    try {
      const input = capture(stream, pcm => {
        if (this.active !== session) return;
        let sum = 0;
        for (const sample of pcm) sum += sample * sample;
        const rms = Math.sqrt(sum / pcm.length);
        if (started) send(pcm);
        else queue.push(pcm);
        this.emit('level', {rms});
      }, cause => {
        if (this.active === session) this.reset(wrap(cause, 'MICROPHONE'));
      }, session.signal);
      const [device] = await Promise.all([input, this.prepare()]);
      session.signal.throwIfAborted();
      this.input = device;
      this.replayId = secondPass ? crypto.randomUUID() : undefined;
      await this.rpc({op:'start', replayId:this.replayId, languageThreshold});
      session.signal.throwIfAborted();
      started = true;
      for (const pcm of queue) send(pcm);
      queue.length = 0;
      this.status = 'listening';
    } catch (reason) {
      const error = wrap(reason, 'MICROPHONE');
      if (this.active === session) this.reset(error);
      throw error;
    }
  }

  async stop(): Promise<Transcript> {
    this.check();
    if (this.closing) return this.closing;
    if (!this.active) return this.last ?? transcript({text:'', words:[], language:this.options.language});
    if (this.status !== 'listening') throw new SpeechError('BUSY', 'Wait for start() before stopping');
    const session = this.active;
    this.status = 'stopping';
    this.closing = (async () => {
      try {
        await this.input!.stop();
        session.signal.throwIfAborted();
        const result = await this.rpc<Segment>({op:'finish'});
        session.signal.throwIfAborted();
        this.replayId = undefined;
        this.input = this.active = undefined;
        this.status = 'ready';
        return this.last = transcript(result);
      } catch (reason) {
        const error = wrap(reason, 'ENGINE');
        if (this.active === session) this.reset(error);
        throw error;
      } finally { if (!this.active || this.active === session) this.closing = undefined; }
    })();
    return this.closing;
  }

  async transcribe(file: Blob): Promise<Transcript> {
    const session = this.begin('transcribing');
    try {
      const pcm = await decodeAudio(file, session.signal);
      await this.prepare();
      session.signal.throwIfAborted();
      const result = await this.rpc<Segment>({op:'file', pcm});
      session.signal.throwIfAborted();
      this.active = undefined;
      this.status = 'ready';
      return transcript(result);
    } catch (reason) {
      const error = wrap(reason, 'DECODE');
      if (this.active === session) this.reset(error);
      throw error;
    }
  }

  dispose(): void {
    if (this.status === 'disposed') return;
    this.status = 'disposed';
    this.reset(new SpeechError('DISPOSED', 'Speech disposed'));
    this.last = undefined;
    this.clear();
  }
}

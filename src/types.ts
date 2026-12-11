export interface SpeechOptions {
  /** A TinyASR language code, or 'auto' to identify one language per recording. */
  language?: string;
  /** A directory containing version-matched .gz files. Defaults to the pinned upstream revision. */
  modelBaseUrl?: string | URL;
  /** Total WASM threads, including the recognition worker. */
  threads?: number | 'auto';
  /** Disable persistent model caching, e.g. for a cold-start benchmark. */
  cache?: boolean;
}

export interface Word {
  text: string;
  /** Seconds since the start of this input. */
  start: number;
  end: number;
  join?: boolean;
}

export interface Segment {
  text: string;
  words: Word[];
  language: string;
}

export interface Transcript extends Segment {
  toSRT(): string;
  toVTT(): string;
}

export interface Progress {
  file: string;
  loaded: number;
  total: number;
  percent: number;
  cached: boolean;
}

export type ErrorCode = 'UNSUPPORTED' | 'LANGUAGE' | 'MODEL' | 'MICROPHONE' | 'PERMISSION' |
  'DECODE' | 'ENGINE' | 'BUSY' | 'DISPOSED' | 'OPTIONS';

export class SpeechError extends Error {
  constructor(public readonly code: ErrorCode, message: string, cause?: unknown) {
    super(message, {cause});
    this.name = 'SpeechError';
  }
}

export interface SpeechEvents {
  partial: Segment;
  result: Segment;
  language: { language: string };
  progress: Progress;
  level: { rms: number };
  speechstart: { at: number };
  speechend: { at: number };
  error: SpeechError;
}

export type SpeechState = 'idle' | 'preparing' | 'ready' | 'starting' | 'listening' | 'stopping' | 'transcribing' | 'disposed';

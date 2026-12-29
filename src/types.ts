export interface SpeechOptions {
  /** A TinyASR language code, or 'auto' to identify one language per recording. */
  language?: string;
  /** Names and terms to favor during recognition. Hints do not constrain the output. */
  vocabulary?: readonly string[];
  /** Confidence for early live language selection, in [0, 1]. Default 0.51. */
  languageThreshold?: number;
  /** A directory containing version-matched .gz files. Defaults to the pinned upstream revision. */
  modelBaseUrl?: string | URL;
  /** Total WASM threads, including the recognition worker. */
  threads?: number | 'auto';
  /** Disable persistent model caching, e.g. for a cold-start benchmark. */
  cache?: boolean;
  /** Retain live audio locally for a full-context pass at stop(). Default false. */
  secondPass?: boolean;
  /** Use TinyPar to format long transcripts. Default true. */
  paragraphs?: boolean;
}

export interface Word {
  text: string;
  /** Seconds since the start of this input. */
  start: number;
  end: number;
  join?: boolean;
  /** Formatting before this spoken word, without artificial zero-duration words. */
  breakBefore?: 'line' | 'paragraph';
}

export interface Segment {
  text: string;
  words: Word[];
  language: string;
  /** TinyLID score in [0, 1]. Absent for a fixed language or no detection. */
  languageConfidence?: number;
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
  /** Complete streaming text, just before a second pass starts. */
  refining: Segment;
  /** Optional processing failed. The unmodified recognition result remains available. */
  warning: { feature: 'secondPass' | 'paragraphs' | 'cleanup'; message: string };
  language: { language: string; confidence?: number };
  /** The current guess needs more audio. No language pack has been selected yet. */
  detecting: { language: string; confidence: number; nextCheckSeconds: number };
  progress: Progress;
  level: { rms: number };
  speechstart: { at: number };
  speechend: { at: number };
  error: SpeechError;
}

export type SpeechState = 'idle' | 'preparing' | 'ready' | 'starting' | 'listening' | 'stopping' | 'transcribing' | 'disposed';

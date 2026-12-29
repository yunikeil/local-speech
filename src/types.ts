export interface SpeechOptions {
  /** One code, 'auto', or an ordered list of candidates for detection. */
  language?: string | readonly string[];
  /** Accurate mode pads short utterances to TinyLID's training window. */
  languageMode?: 'fast' | 'accurate';
  /** Beam width for full-context decoding. Live partials are always greedy. */
  quality?: 'fast' | 'balanced' | 'high';
  /** Ask TinyASR to reduce compute during live capture. */
  lowCpu?: boolean;
  /** Background text for the decoder, below vocabulary terms in priority. */
  context?: string;
  /** Positive context bias score for both vocabulary and context. Default 1.5. */
  vocabularyWeight?: number;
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

export type DetectLanguageOptions = Pick<SpeechOptions, 'languageMode' | 'threads' | 'modelBaseUrl' | 'cache'> & {
  language?: 'auto' | readonly string[];
};

export interface LanguageCandidate {
  language: string;
  confidence: number;
}

export interface LanguageDetection extends LanguageCandidate {
  candidates: LanguageCandidate[];
}

export interface TranscriptionProgress {
  /** Decoded position and input duration in seconds. */
  position: number;
  duration: number;
  percent: number;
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
  language: { language: string; confidence?: number; candidates?: LanguageCandidate[] };
  /** The current guess needs more audio. No language pack has been selected yet. */
  detecting: LanguageDetection & { nextCheckSeconds: number };
  transcribing: TranscriptionProgress;
  progress: Progress;
  level: { rms: number };
  speechstart: { at: number };
  speechend: { at: number; confidence?: number };
  error: SpeechError;
}

export type SpeechState = 'idle' | 'preparing' | 'ready' | 'starting' | 'listening' | 'stopping' | 'transcribing' | 'disposed';

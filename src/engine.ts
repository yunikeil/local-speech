import type { LanguageDetection, Segment, SpeechEvents } from './types.js';

// Engines only receive mono 16 kHz PCM. Audio capture and UI-facing lifecycle stay outside.
export interface Engine {
  prepare(): Promise<number>;
  start(replayId?: string, languageThreshold?: number): void;
  push(pcm: Float32Array): Promise<void>;
  finish(): Promise<Segment>;
  file(chunks: AsyncIterableIterator<Float32Array>, total: number, detectOnly: boolean): Promise<Segment | LanguageDetection | null>;
}

export interface EngineOptions {
  language: string;
  candidates?: string[];
  accurate: boolean;
  beam: number;
  lowCpu: boolean;
  context: string;
  vocabularyWeight: number;
  vocabulary: string;
  modelBaseUrl: string;
  threads: number;
  cache: boolean;
  paragraphs: boolean;
}

export type Publish = <K extends Exclude<keyof SpeechEvents,'error'|'level'>>(event: K, data: SpeechEvents[K]) => void;

export type Request =
  | { op:'prepare'; options:EngineOptions }
  | { op:'start'; replayId?: string; languageThreshold: number }
  | { op:'finish' }
  | { op:'push'; pcm:Float32Array }
  | { op:'file'; port:MessagePort; total:number; detectOnly:boolean };

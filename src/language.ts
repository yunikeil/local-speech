// Scores are TinyLID probabilities over the supported codes, not word accuracy.
import type { LanguageCandidate } from './types.js';
export type Prediction = LanguageCandidate;

// TinyLID distinguishes the two Kurdish varieties but shares scores across scripts.
export function detectorCode(code: string): string {
  return code.startsWith('ku-') ? code : code.split(/[-_]/)[0];
}

export const DEFAULT_LANGUAGE_THRESHOLD = 0.51;
const LOCALE_MARGIN = 0.05;

export function nextCheck(seconds: number, best: Prediction, threshold = DEFAULT_LANGUAGE_THRESHOLD): number | undefined {
  // TinyLID returns float32 scores, including 0.50999999046 for exactly 51%.
  if (Math.fround(best.confidence) >= Math.fround(threshold)) return;
  if (seconds < 5) return 5;
  if (seconds < 10) return 10;
}

// Only use the browser's locale to break a close finish. Preserve its actual score.
export function chooseLanguage(ranked: Prediction[], locale?: string, threshold = 0): Prediction {
  const best = ranked[0];
  const second = ranked[1];
  if (!locale || !second || second.confidence < Math.fround(Math.max(0.20, threshold)) ||
      best.confidence - second.confidence > LOCALE_MARGIN + 1e-7) return best;
  const base = (code: string) => code.toLowerCase().split(/[-_]/)[0];
  return base(second.language) === base(locale) && base(best.language) !== base(locale)
    ? second : best;
}

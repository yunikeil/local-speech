// Scores are TinyLID probabilities over the supported codes, not word accuracy.
export interface Prediction {
  language: string;
  confidence: number;
}

const MIN_EARLY_CONFIDENCE = 0.75;
const LOCALE_MARGIN = 0.05;

export function nextCheck(seconds: number, best: Prediction): number | undefined {
  if (best.confidence >= MIN_EARLY_CONFIDENCE) return;
  if (seconds < 5) return 5;
  if (seconds < 10) return 10;
}

// Only use the browser's locale to break a close finish. Preserve its actual score.
export function chooseLanguage(ranked: Prediction[], locale?: string): Prediction {
  const best = ranked[0];
  const second = ranked[1];
  if (!locale || !second || second.confidence < 0.20 ||
      best.confidence - second.confidence > LOCALE_MARGIN + 1e-7) return best;
  const base = (code: string) => code.toLowerCase().split(/[-_]/)[0];
  return base(second.language) === base(locale) && base(best.language) !== base(locale)
    ? second : best;
}

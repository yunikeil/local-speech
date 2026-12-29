import type { Word } from './types.js';

const MAX_CUE_MS = 6_000;
const PAUSE_MS = 750;
const LINE_WIDTH = 42;
const MAX_LINES = 2;
const unspacedCjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const hangul = /\p{Script=Hangul}/u;
const cjkPunctuation = /[、。，！？；：]/u;
const opens = /[\p{Ps}\p{Pi}]/u;
const closes = /[\p{Pe}\p{Pf},.!?;:%…、。，！？；：％]/u;
const sentenceEnd = /[.!?…。！？][\p{Pe}\p{Pf}"']*$/u;
const continuation = /^(?:[\p{Pe}\p{Pf}"'])+$/u;

interface Cue {
  start: number;
  end: number;
  lines: string[];
}

function attach(text: string, word: string): string {
  const last = Array.from(text).at(-1);
  const first = Array.from(word)[0];
  if (!last || !first) return text + word;
  if (opens.test(last) || closes.test(first)
    || ((unspacedCjk.test(last) || cjkPunctuation.test(last)) && unspacedCjk.test(first))) {
    return text + word;
  }
  return text + ' ' + word;
}

function lineWidth(character: string): number {
  if (/^[\p{M}\u200d]$/u.test(character)) return 0;
  return unspacedCjk.test(character) || hangul.test(character)
    || /[\u3000-\u303f\uff01-\uff60]/u.test(character) ? 2 : 1;
}

function linesFor(text: string): string[] {
  const characters = Array.from(text);
  const lines: string[] = [];
  let start = 0;

  while (start < characters.length) {
    let end = start;
    let width = 0;
    let breakAt = start;
    while (end < characters.length) {
      const current = characters[end];
      const previous = characters[end - 1];
      if (current === ' ' || (previous && !opens.test(previous) && !closes.test(current)
        && (unspacedCjk.test(previous) || unspacedCjk.test(current)) && lineWidth(current) > 0)) {
        breakAt = end;
      }

      width += lineWidth(current);
      if (width > LINE_WIDTH) break;
      end++;
    }

    if (end < characters.length && breakAt > start) end = breakAt;
    // Keep trailing punctuation with the preceding text when hard-wrapping a token.
    while (end < characters.length && (closes.test(characters[end]) || lineWidth(characters[end]) === 0)) end++;
    lines.push(characters.slice(start, end).join('').trimEnd());
    start = end;
    while (characters[start] === ' ') start++;
  }

  return lines;
}

function cuesFor(words: readonly Word[]): Cue[] {
  const cues: Cue[] = [];
  let text = '';
  let cue: Cue | undefined;

  for (const word of words) {
    const wordText = word.text.replace(/\s+/gu, ' ').replace(/[\u0000-\u001f\u007f]/gu, '').trim();
    const start = Math.max(0, Math.round(word.start * 1_000));
    const end = Math.max(start + 1, Math.round(word.end * 1_000));
    if (!wordText || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)) continue;

    const candidate = word.join ? text + wordText : attach(text, wordText);
    const lines = linesFor(candidate);
    if (cue && (word.breakBefore || start - cue.end >= PAUSE_MS
      || Math.max(cue.end, end) - cue.start > MAX_CUE_MS
      || lines.length > MAX_LINES
      || (sentenceEnd.test(text) && !continuation.test(wordText)))) {
      const newStart = Math.max(cue.start + 1, start);
      cue.end = Math.min(cue.end, newStart);
      cue = { start: newStart, end: Math.max(newStart + 1, end), lines: linesFor(wordText) };
      cues.push(cue);
      text = wordText;
    } else if (cue) {
      cue.end = Math.max(cue.end, end);
      cue.lines = lines;
      text = candidate;
    } else {
      cue = { start, end, lines };
      cues.push(cue);
      text = candidate;
    }
  }

  return cues;
}

function timestamp(ms: number, separator: string): string {
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor(ms / 60_000) % 60;
  const seconds = Math.floor(ms / 1_000) % 60;
  return [hours, minutes, seconds].map(value => String(value).padStart(2, '0')).join(':')
    + separator + String(ms % 1_000).padStart(3, '0');
}

function cueBody(cue: Cue, separator: string): string {
  const start = timestamp(cue.start, separator);
  const end = timestamp(cue.end, separator);
  const escapedText = cue.lines.join('\n').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `${start} --> ${end}\n${escapedText}\n\n`;
}

/** Render time-aligned words in SubRip subtitle format. */
export function toSRT(words: readonly Word[]): string {
  return cuesFor(words).map((cue, index) => `${index + 1}\n${cueBody(cue, ',')}`).join('');
}

/** Render time-aligned words in WebVTT subtitle format. */
export function toVTT(words: readonly Word[]): string {
  return 'WEBVTT\n\n' + cuesFor(words).map(cue => cueBody(cue, '.')).join('');
}

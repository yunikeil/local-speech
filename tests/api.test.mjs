import assert from 'node:assert/strict';
import test from 'node:test';
import { Speech, SpeechError, languages, languageForLocale, deleteCachedModels } from '../dist/index.js';
import { catalog } from '../src/catalog.ts';
import manifest from '../src/manifest.json' with {type:'json'};

test('model deletion rejects unknown files and unsupported storage', async () => {
  for (const file of ['../silero_vad.onnx.gz', 'constructor', '', 'other.bin', null])
    await assert.rejects(deleteCachedModels(undefined, file), {code:'OPTIONS'});
  await assert.rejects(deleteCachedModels(), {code:'UNSUPPORTED'});
});

test('browser locale keeps supported regions and scripts and never guesses an unsupported language', () => {
  for (const [locale, code] of Object.entries({
    'ru-RU':'ru', en_US:'en', 'ar-EG':'ar-EG', 'zh-TW':'zh-Hant', 'zh-CN':'zh-Hans',
    'sr-Latn-RS':'sr_latn', 'nb-NO':'no-Bokmål', 'uz-Cyrl-UZ':'uz-Cyrl',
    'cy-GB':undefined, 'not a locale':undefined
  })) assert.equal(languageForLocale(locale), code, locale);
});

test('construction is lazy and every writing variant has an upstream asset', () => {
  for (const [code, label] of Object.entries(languages)) {
    assert.ok(label);
    assert.ok(manifest[catalog[code][0]]);
    const speech = new Speech({language:code});
    assert.equal(speech.state,'idle');
    assert.equal(speech.threads,0);
    speech.dispose();
  }
});

test('reject invalid options before downloading anything', () => {
  for (const language of ['constructor','__proto__','unknown']) {
    assert.throws(() => new Speech({language}), {code:'LANGUAGE'});
  }
  for (const threads of [0,1.5,17]) assert.throws(() => new Speech({threads}), {code:'OPTIONS'});
  assert.throws(() => new Speech({modelBaseUrl:'file:///models/'}), {code:'OPTIONS'});
  assert.throws(() => new Speech({secondPass:'false'}), {code:'OPTIONS'});
  assert.throws(() => new Speech({paragraphs:1}), {code:'OPTIONS'});
  for (const languageThreshold of [-0.1, 51, NaN, Infinity, '0.51', null])
    assert.throws(() => new Speech({languageThreshold}), {code:'OPTIONS'});
});

test('invalid live threshold rejects before capture or model preparation', async () => {
  const s = new Speech({languageThreshold:0.51});
  await assert.rejects(s.start(undefined, {languageThreshold:1.1}), {code:'OPTIONS'});
  assert.equal(s.state,'idle');
  s.dispose();
});

test('missing browser capabilities, unsubscribe, and disposal', async () => {
  const speech = new Speech({language:'ru'});
  const errors = [];
  const off = speech.on('error', error => errors.push(error));
  await assert.rejects(speech.prepare(), {code:'UNSUPPORTED'});
  assert(errors[0] instanceof SpeechError);
  off();
  await assert.rejects(speech.prepare(), {code:'UNSUPPORTED'});
  assert.equal(errors.length,1);
  assert.equal((await speech.stop()).text,'');
  speech.dispose();
  speech.dispose();
  assert.equal(speech.state,'disposed');
  await assert.rejects(speech.start(), {code:'DISPOSED'});
  await assert.rejects(speech.transcribe(new Blob()), {code:'DISPOSED'});
});

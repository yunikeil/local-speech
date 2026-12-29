import assert from 'node:assert/strict';
import test from 'node:test';
import { Speech, SpeechError, languages, languageForLocale, models } from '../dist/index.js';
import { catalog } from '../src/catalog.ts';
import manifest from '../src/manifest.json' with {type:'json'};

test('model management has four operations and subtitle formatters belong to transcripts', async () => {
  const sdk = await import('../dist/index.js');
  assert.deepEqual(Object.keys(models).sort(), ['clear', 'download', 'list', 'remove']);
  assert.equal('toSRT' in sdk, false);
  assert.equal('toVTT' in sdk, false);
  const empty = await new Speech().stop();
  assert.equal(empty.toSRT(), '');
  assert.equal(empty.toVTT(), 'WEBVTT\n\n');
});

test('model list is local, unique and usable even without Cache Storage', async () => {
  const all = await models.list();
  assert(all.every(model => model.cached === false));
  assert.equal(new Set(all.map(m => m.id)).size, all.length);
  assert.equal(new Set(all.map(m => m.file)).size, all.length);
  assert.deepEqual(all.filter(m => !m.languages.length).map(m => m.id), ['silero-vad','tinylid','tinypar']);
  assert.deepEqual(all.flatMap(m => m.languages).sort(), Object.keys(languages).sort());
  for (const model of all) {
    assert.equal(model.size, manifest[model.file].size);
    for (const code of model.languages) assert.equal(model.file, catalog[code][0]);
  }
  all[0].languages.push('bad');
  assert.deepEqual((await models.list())[0].languages, []);
});

test('model requests validate the full selection before accessing storage', async () => {
  for (const name of ['../silero_vad.onnx.gz', 'constructor', '', 'other.bin', null, undefined]) {
    await assert.rejects(models.remove(name), {code:'OPTIONS'});
    await assert.rejects(models.download(['ru',name]), {code:'OPTIONS'});
  }
  await assert.rejects(models.list({modelBaseUrl:'file:///models'}), {code:'OPTIONS'});
  await assert.rejects(models.download('en', {modelBaseUrl:'file:///models'}), {code:'OPTIONS'});
  await assert.rejects(models.clear(), {code:'UNSUPPORTED'});
  await assert.rejects(models.download('tinylid'), {code:'UNSUPPORTED'});
});

test('model downloads can be cancelled before opening the cache', async () => {
  const signal = AbortSignal.abort();
  await assert.rejects(models.download(['en','ru'], {signal}), {name:'AbortError'});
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
  for (const vocabulary of ['hello', null, {}, [42], ['a\0b'], [undefined]])
    assert.throws(() => new Speech({vocabulary}), {code:'OPTIONS'});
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

test('validate detection, context and quality options before accessing audio', async () => {
  for (const language of [[], ['auto'], ['ru', 'unknown'], [null], 1, {}, null])
    assert.throws(() => new Speech({language}), {code:'LANGUAGE'});
  await assert.rejects(Speech.detectLanguage(new Blob(), {language:'ru'}), {code:'LANGUAGE'});
  for (const options of [{context:12}, {context:'bad\0text'}, {languageMode:'slow'}, {quality:'ultra'}, {lowCpu:0}])
    assert.throws(() => new Speech(options), {code:'OPTIONS'});
  for (const vocabularyWeight of [0, -1, 1e-60, 1e50, NaN, Infinity, '1.5', null])
    assert.throws(() => new Speech({vocabularyWeight}), {code:'OPTIONS'});
  const speech = new Speech({language:['ru','en','ru'], quality:'high', languageMode:'accurate',
    vocabularyWeight:1.75, lowCpu:true, context:'Meeting'});
  assert.equal(speech.state, 'idle');
  speech.dispose();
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

import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { chooseLanguage, nextCheck } from '../src/language.ts';

test('accept 75% immediately and bound the wait for weaker predictions', () => {
  const best = {language:'ru', confidence:0.749};
  assert.equal(nextCheck(3, best), 5);
  assert.equal(nextCheck(5, best), 10);
  assert.equal(nextCheck(10, best), undefined);
  assert.equal(nextCheck(3, {...best, confidence:0.75}), undefined);
});

test('locale breaks close ties only and preserves the actual score', () => {
  const be = {language:'be', confidence:0.40};
  const ru = {language:'ru', confidence:0.35};
  assert.equal(chooseLanguage([be, ru], 'ru-RU'), ru);
  assert.equal(chooseLanguage([be, ru], 'en-US'), be);
  assert.equal(chooseLanguage([be, ru], undefined), be);
  assert.equal(chooseLanguage([be, {...ru, confidence:0.34}], 'ru'), be);
  const weak = {...be, confidence:0.18};
  assert.equal(chooseLanguage([weak, {...ru, confidence:0.17}], 'ru'), weak);
});

test('a revised live guess loads only the final pack and replays every sample once', async () => {
  const {outputFiles} = await build({
    entryPoints:['src/tinyasr.ts'], format:'esm', bundle:true, write:false, loader:{'.wasm':'empty'}
  });
  const {TinyASR} = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
  const events = [], loads = [], chunks = [];
  const engine = new TinyASR({language:'auto'}, (name, data) => events.push([name, data]));
  // Substitute deterministic predictions and a PCM sink for the native models.
  engine.lid = 1;
  engine.detect = audio => [audio.length === 3 * 16000
    ? {language:'be', confidence:0.57} : {language:'ru', confidence:0.91}];
  engine.load = async (...args) => loads.push(args);
  engine.open = () => 1;
  engine.feed = pcm => chunks.push(pcm.slice());
  engine.start();
  const audio = Float32Array.from({length:5 * 16000 + 320}, (_, i) => i);
  await engine.push(audio.subarray(0, 3 * 16000));
  assert.deepEqual(events, [['detecting', {language:'be', confidence:0.57, nextCheckSeconds:5}]]);
  assert.deepEqual(loads, []);
  assert.equal(chunks.length, 0);
  await engine.push(audio.subarray(3 * 16000));
  assert.deepEqual(loads, [['ru', 0.91]]);
  assert.deepEqual(Float32Array.from(chunks.flatMap(chunk => [...chunk])), audio);
});

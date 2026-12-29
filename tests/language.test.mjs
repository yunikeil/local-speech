import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { chooseLanguage, nextCheck } from '../src/language.ts';

test('accept 51% from TinyLID by default and bound the wait for weaker predictions', () => {
  const best = {language:'ru', confidence:0.509};
  assert.equal(nextCheck(3, best), 5);
  assert.equal(nextCheck(5, best), 10);
  assert.equal(nextCheck(10, best), undefined);
  assert.equal(nextCheck(3, {...best, confidence:Math.fround(0.51)}), undefined);
  assert.equal(nextCheck(3, {...best, confidence:0.60}, 0.75), 5);
  assert.equal(nextCheck(3, {...best, confidence:0.75}, 0.75), undefined);
  assert.equal(nextCheck(3, best, 0.50), undefined);
});

test('locale breaks close ties only and preserves the actual score', () => {
  const be = {language:'be', confidence:0.40};
  const ru = {language:'ru', confidence:0.35};
  assert.equal(chooseLanguage([be, ru], 'ru-RU'), ru);
  assert.equal(chooseLanguage([be, ru], 'ru-RU', 0.40), be);
  assert.equal(chooseLanguage([be, ru], 'en-US'), be);
  assert.equal(chooseLanguage([be, ru], undefined), be);
  assert.equal(chooseLanguage([be, {...ru, confidence:0.34}], 'ru'), be);
  const weak = {...be, confidence:0.18};
  assert.equal(chooseLanguage([weak, {...ru, confidence:0.17}], 'ru'), weak);
});

async function loadEngine() {
  const {outputFiles} = await build({
    entryPoints:['src/tinyasr.ts'], format:'esm', bundle:true, write:false, loader:{'.wasm':'empty'}
  });
  const {TinyASR} = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
  return TinyASR;
}

test('every new live or file decoder receives the UTF-8 vocabulary before decoding', async () => {
  const TinyASR = await loadEngine();
  const vocabulary = 'Кузнецов\nLocalSpeech';
  const engine = new TinyASR({language:'ru', vocabulary, context:'Разработка', vocabularyWeight:2, beam:8, lowCpu:true}, () => {});
  const calls = [];
  let next = 8;
  engine.memory = new WebAssembly.Memory({initial:1});
  engine.x = {
    tinyasr_alloc(size) { const p = next; next += size; return p; },
    tinyasr_dealloc() {},
    tinyasr_clock: () => 0,
    tinyasr_session_new: (m, lang, clock, beam, lowCpu) => {
      assert.deepEqual([beam,lowCpu], [8,1]);
      return 1;
    },
    tinyasr_file_new: (m, lang, beam) => { assert.equal(beam, 8); return 2; },
    tinyasr_session_set_context: (id, p, c, caption, w) => calls.push([id, engine.string(p), engine.string(c), caption, w]),
    tinyasr_file_set_context: (id, p, c, caption, w) => calls.push([id, engine.string(p), engine.string(c), caption, w])
  };
  engine.start();
  engine.open(false, false);
  engine.open(false);
  assert.deepEqual(calls, [1,2,2].map(id => [id, vocabulary, 'Разработка', 0, 2]));
});

test('a revised live guess loads only the final pack and replays every sample once', async () => {
  const TinyASR = await loadEngine();
  const events = [], loads = [], chunks = [];
  const engine = new TinyASR({language:'auto'}, (name, data) => events.push([name, data]));
  // Substitute deterministic predictions and a PCM sink for the native models.
  engine.lid = 1;
  engine.detect = audio => [audio.length === 3 * 16000
    ? {language:'be', confidence:0.57} : {language:'ru', confidence:0.91}];
  engine.load = async (...args) => loads.push(args);
  engine.open = () => 1;
  engine.feed = pcm => chunks.push(pcm.slice());
  engine.start(undefined, 0.75);
  const audio = Float32Array.from({length:5 * 16000 + 320}, (_, i) => i);
  await engine.push(audio.subarray(0, 3 * 16000));
  assert.deepEqual(events, [['detecting', {language:'be', confidence:0.57, candidates:[{language:'be',confidence:0.57}], nextCheckSeconds:5}]]);
  assert.deepEqual(loads, []);
  assert.equal(chunks.length, 0);
  await engine.push(audio.subarray(3 * 16000));
  assert.deepEqual(loads, [['ru', 0.91, undefined, [{language:'ru',confidence:0.91}]]]);
  assert.deepEqual(Float32Array.from(chunks.flatMap(chunk => [...chunk])), audio);
});

test('a trailing partial after end-of-turn cannot restart the same speech interval', async () => {
  const TinyASR = await loadEngine();
  const boundaries = [];
  const engine = new TinyASR({language:'auto'}, (name, data) => {
    if (name === 'speechstart' || name === 'speechend') boundaries.push([name, data]);
  });
  const word = {text:'Hello.',start:0.12,end:1.48};
  const next = {text:'Again.',start:2.24,end:4.52};
  engine.lid = 1;
  engine.start();
  engine.events([{type:'partial', open:[word], tail:[]}, {type:'eou', at:1.72, p:0.9}]);
  engine.events([{type:'partial', open:[word], tail:[]}, {type:'commit', words:[word]}]);
  engine.events([{type:'partial', open:[next], tail:[]}, {type:'commit', words:[next]}]);
  engine.start();
  engine.events([{type:'partial', open:[word], tail:[]}]);
  assert.deepEqual(boundaries, [
    ['speechstart',{at:0.12}], ['speechend',{at:1.72,confidence:0.9}],
    ['speechstart',{at:2.24}], ['speechend',{at:4.52}], ['speechstart',{at:0.12}]
  ]);
});

test('final TinyPar replacement keeps real timestamps and never appends the transcript twice', async () => {
  const TinyASR = await loadEngine();
  const events = [];
  const engine = new TinyASR({language:'ru'}, name => events.push(name));
  engine.language = 'ru';
  engine.offset = 2;
  const one = {text:'Привет!',start:0,end:1};
  const two = {text:'Слушаю.',start:2,end:3};
  engine.events([
    {type:'commit', words:[{...one},{...two}]},
    {type:'replace', words:[one,{text:'\n\n',start:2,end:2,join:true},{...two,join:true}]}
  ]);
  const final = await engine.finish();
  assert.deepEqual(events, ['result']);
  assert.equal(final.text, 'Привет!\n\nСлушаю.');
  assert.equal(final.words.length, 2);
  assert.equal(final.words[1].breakBefore, 'paragraph');
  assert.equal(final.words[1].start, 4);
});

test('a failed second pass preserves live text and releases the temporary recording', async () => {
  const TinyASR = await loadEngine();
  const events = [];
  const engine = new TinyASR({language:'en'}, name => events.push(name));
  engine.language = 'en';
  engine.words = [{text:'Hello.',start:0,end:0.6}];
  engine.replay = {chunks:async function*(){},clear:async () => events.push('clear')};
  engine.decode = async () => { throw new Error('Failed to read local audio'); };
  const final = await engine.finish();
  assert.equal(final.text, 'Hello.');
  assert.deepEqual(events, ['refining','warning','clear']);
});

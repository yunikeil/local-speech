import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { serve } from '../scripts/server.mjs';
import { revision, upstream } from '../src/catalog.ts';
import manifest from '../src/manifest.json' with {type:'json'};

const args = [
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
  '--use-file-for-fake-audio-capture=' + resolve('examples/sample.wav'),
  '--autoplay-policy=no-user-gesture-required'
];
const browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL || 'chrome', args});

// Keep CI deterministic while exercising the SDK's real Hub URLs and cache keys.
function serveFixture(route) {
  const file = route.request().url().slice(upstream.length);
  assert(Object.hasOwn(manifest, file));
  return route.fulfill({path:'models/' + file, headers:{'Access-Control-Allow-Origin':'*'}});
}

function assertProgress(events) {
  assert.equal(events[0].percent, 0);
  assert.equal(events.at(-1).percent, 100);
  assert.equal(events.at(-1).position, events.at(-1).duration);
  assert(events.some(e => e.percent > 0 && e.percent < 100));
  for (const [i, event] of events.entries()) {
    assert(event.duration > 0 && event.duration === events[0].duration);
    if (i) assert(event.position >= events[i-1].position && event.percent >= events[i-1].percent);
  }
}

async function checkDetection(server) {
  const page = await browser.newPage();
  const downloads = [];
  await page.context().route(upstream + '*', serveFixture);
  page.context().on('request', r => {
    if (r.url().includes('/models/')) downloads.push(r.url().split('/').at(-1));
  });
  try {
    await page.route('**/detect-test', r => r.fulfill({contentType:'text/html', body:'<p>Detection</p>'}));
    await page.goto(server.url + '/detect-test');
    const detection = await page.evaluate(async () => {
      const {Speech} = await import('/dist/index.js');
      const options = {language:['ru','en','en'], languageMode:'accurate'};
      const sample = await (await fetch('/examples/sample.wav')).blob();
      const bytes = new Uint8Array(await sample.arrayBuffer());
      const header = new DataView(bytes.buffer);
      const data = new TextDecoder().decode(bytes).indexOf('data') + 8;
      const silence = new Blob([new Uint8Array(header.getUint32(28,true) * 32)]);
      function wav(audio) {
        header.setUint32(4, data + audio.size - 8, true);
        header.setUint32(data - 4, audio.size, true);
        return new Blob([bytes.subarray(0,data), audio]);
      }
      const delayed = wav(new Blob([silence, sample.slice(data)]));
      delayed.arrayBuffer = () => { throw new Error('Unexpected full file read'); };
      Object.assign(window, {Speech, delayed, options});
      return {
        silent: await Speech.detectLanguage(wav(silence), options),
        found: await Speech.detectLanguage(delayed, options)
      };
    });
    assert.equal(detection.silent, null);
    assert.equal(detection.found.language, 'en');
    assert.deepEqual(detection.found.candidates.map(c => c.language), ['en','ru']);
    assert.equal(detection.found.confidence, detection.found.candidates[0].confidence);
    assert.deepEqual(downloads.sort(), ['silero_vad.onnx.gz','tinylid.bin.gz']);
    const result = await page.evaluate(async () => {
      const progress = [];
      const s = new Speech({...options, quality:'high', context:'LocalSpeech', vocabularyWeight:1.75});
      s.on('transcribing', e => progress.push(e));
      const transcript = await s.transcribe(delayed);
      s.dispose();
      return {text:transcript.text, start:transcript.words[0].start, progress};
    });
    assert.match(result.text, /LocalSpeech/);
    assert(result.start >= 32 && result.start < 33);
    assertProgress(result.progress);
    console.log('Detection without ASR, restricted candidates, leading silence and file progress OK');
  } finally { await page.close(); }
}
const ru = (await readFile('tests/russian.wav')).toString('base64');
const errors = [];
try {
  console.log('Browser', browser.version());
  for (const isolated of [false, true]) {
    const server = await serve({isolated});
    const page = await browser.newPage({locale: isolated ? 'ru-RU' : 'cy-GB'});
    try {
      if (isolated) await checkDetection(server);
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (m.type() === 'warning') console.warn(m.text()); });
      const requests = [];
      const context = page.context();
      context.on('request', r => requests.push([r.method(),r.url()]));
      const models = () => requests.filter(([,url]) => url.includes('/models/'))
        .map(([,url]) => url.split('/').at(-1)).sort();
      const detectors = ['silero_vad.onnx.gz', 'tinylid.bin.gz', 'tinypar.tpar.gz'];
      const preload = Promise.withResolvers();
      const pack = Promise.withResolvers();
      await context.route(upstream + '*', async route => {
        await (route.request().url().endsWith('.tzf.gz') ? pack.promise : preload.promise);
        await serveFixture(route);
      });
      const startupFiles = isolated ? ['en-ru-uk.tzf.gz', ...detectors] : detectors;
      const started = startupFiles.map(file => context.waitForEvent('request', r => r.url().endsWith('/' + file)));
      await page.goto(server.url);
      assert.equal(await page.title(), 'Local Speech Demo');
      assert(await page.getByRole('heading', {name: /^Local Speech Demo$/i}).isVisible());
      await Promise.all(started);
      await page.waitForFunction(() => !document.querySelector('#sample').disabled);
      assert.deepEqual(models(), startupFiles);
      assert.equal(page.workers().length, 0, 'Background downloads must not start a recognizer');
      assert.equal(await page.locator('#browser-language').isVisible(), isolated);
      assert.equal(await page.locator('#browser-language').isChecked(), isolated);
      assert.equal(await page.locator('#language-label').innerText(), isolated ? 'Russian' : 'Auto-detect');
      assert.equal(await page.locator('#download').isVisible(), false);
      assert.equal(await page.locator('#record').isEnabled(), true);
      assert.equal(await page.locator('#language').isDisabled(), isolated);
      assert.equal(await page.locator('#threshold').isVisible(), !isolated);
      assert(await page.locator('#waveform').isVisible());
      for (const id of ['second-pass', 'timestamps', 'vocabulary']) {
        assert(await page.locator('#' + id).isHidden());
      }
      await page.click('#more-options > summary');
      assert(!await page.locator('#second-pass').isChecked());
      await page.check('#second-pass');
      const vocabulary = page.getByLabel('Vocabulary', {exact:true});
      const terms = ' TinyASR, Кузнецов,\nLocalSpeech, TinyASR ';
      await vocabulary.fill(terms);

      await page.getByText('No models saved in this browser.').waitFor();
      assert(await page.locator('#storage').isVisible());

      await page.evaluate(() => {
        window.phases = [];
        const label = document.querySelector('#placeholder-text');
        new MutationObserver(() => window.phases.push(label.textContent)).observe(label,{childList:true});
      });
      if (isolated) {
        await page.setInputFiles('#audio-file', 'tests/russian.wav');
        assert(await vocabulary.isDisabled());
        await page.getByText('Preparing speech model…', {exact:true}).waitFor();
        assert(await page.locator('#browser-language').isDisabled());
        preload.resolve();
        await page.locator('#model-list li').nth(2).waitFor();
        assert.equal(await page.locator('#model-list li').count(), 3);
        pack.resolve();
        await page.waitForFunction(() => !document.querySelector('#sample').disabled);
        assert.match(await page.locator('#transcript-text').innerText(), /русской речи/i);
        assert.equal(await page.locator('#transcript-state').innerText(), 'Russian');
        assert(!(await page.evaluate(() => window.phases)).includes('Detecting language…'));
        // A longer version of the same WAV exercises TinyPar in the actual WASM decoder.
        const wav = Buffer.from(ru, 'base64');
        const data = wav.indexOf('data') + 8;
        const long = Buffer.concat([wav.subarray(0,data), ...Array(6).fill(wav.subarray(data))]);
        long.writeUInt32LE(long.length - 8, 4);
        long.writeUInt32LE(long.length - data, data - 4);
        await page.setInputFiles('#audio-file', {name:'long.wav', mimeType:'audio/wav', buffer:long});
        await page.waitForFunction(() => !document.querySelector('#sample').disabled);
        const formatted = await page.locator('#transcript-text').textContent();
        assert.match(formatted, /\n\n/);
        assert.equal(formatted.match(/Добрый день/gi)?.length, 6);
        await page.check('#timestamps');
        assert(await page.locator('.timed.paragraph time').count() > 0);
        await page.uncheck('#timestamps');
        console.log('TinyPar paragraphs and timestamped rows OK');
        await page.uncheck('#browser-language');
        assert.equal(await page.locator('#language-label').innerText(), 'Auto-detect');
        await page.check('#browser-language');
        assert.equal(await page.locator('#language-label').innerText(), 'Russian');
        assert(await page.locator('#language').isDisabled());
        await page.uncheck('#browser-language');
        assert(await page.locator('#language').isEnabled());
        assert(!(await page.locator('#browser-language').isChecked()));
      }
      // Unsupported locales use TinyLID without a speculative pack download.
      assert.equal(await page.locator('#threshold-label').innerText(), '51%');
      await page.click('#threshold');
      const selectedPreset = page.locator('#threshold-presets button[aria-pressed="true"]');
      assert.equal(await selectedPreset.getAttribute('value'), '51');
      await page.click('#threshold-presets button[value="75"]');
      assert.equal(await page.locator('#threshold-label').innerText(), '75%');
      await page.click('#threshold');
      assert.equal(await selectedPreset.getAttribute('value'), '75');
      await page.locator('#threshold-range').press('ArrowRight');
      assert.equal(await page.locator('#threshold-value').innerText(), '76%');
      assert.equal(await selectedPreset.count(), 0);
      await page.locator('#threshold-range').press('End');
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#threshold-label').innerText(), '100%');
      await page.click('#threshold');
      await page.click('#threshold-presets button[value="51"]');
      await page.evaluate(() => {
        window.originalMic = navigator.mediaDevices.getUserMedia;
        navigator.mediaDevices.getUserMedia = () => { throw new Error('Sample requested the microphone'); };
        window.sampleBars = [];
        for (const id of ['download', 'transcribing']) {
          const element = document.getElementById(id);
          new MutationObserver(() => {
            if (!element.hidden) window.sampleBars.push(id);
          }).observe(element, {attributes:true, attributeFilter:['hidden']});
        }
      });
      await page.click('#sample');
      if (!isolated) {
        await page.getByText('Preparing language detection…', {exact:true}).waitFor();
        preload.resolve();
      }
      await page.getByRole('button', {name:'Stop recording'}).waitFor();
      await page.waitForFunction(() => Number(document.querySelector('#level').getAttribute('aria-valuenow')) > -60);
      if (!isolated) {
        await page.getByText('Loading speech model…', {exact:true}).waitFor();
        await page.locator('#model-list li').nth(2).waitFor();
        assert.equal(await page.locator('#model-list li').count(), 3);
        assert.match(await page.locator('#model-list').innerText(), /Silero VAD[\s\S]*TinyLID/);
        assert.match(await page.locator('#transcript-state').innerText(), /^English · \d+%$/);
        pack.resolve();
      }
      await page.locator('#model-list li').nth(3).waitFor();
      assert.equal(await page.locator('#model-list li').count(), 4);
      assert.match(await page.locator('#model-list').innerText(), /English, Russian, Ukrainian[\s\S]*31\.9 MiB/);
      assert.match(await page.locator('#model-list').innerText(), /TinyPar/);
      assert.match(await page.locator('#model-total').innerText(), /38\.1 MiB/);

      await page.waitForFunction(() => document.querySelector('#partial-text').textContent.length > 0);
      assert.notEqual(await page.locator('#record-time').innerText(), '00:00');
      await page.waitForFunction(() => !document.querySelector('#sample').disabled);
      assert.equal(await page.locator('#record').innerText(), 'Record');
      assert.deepEqual(await page.evaluate(() => {
        navigator.mediaDevices.getUserMedia = window.originalMic;
        return window.sampleBars;
      }), []);
      assert((await page.evaluate(() => window.phases)).includes('Detecting language…'));
      assert(await vocabulary.isEnabled());
      assert.match(await page.locator('#transcript-state').innerText(), /^English · \d+%$/);
      assert.match(await page.locator('#transcript-text').innerText(), /LocalSpeech/);
      assert.deepEqual(models(), ['en-ru-uk.tzf.gz', ...detectors]);
      assert(requests.filter(([,url]) => url.includes('/models/')).every(([,url]) => url.startsWith(upstream)));
      assert.equal((await context.request.get(server.url + '/models/tinylid.bin.gz')).status(), 404);
      const inventory = await page.evaluate(async () => {
        const {models} = await import('/dist/index.js');
        return [await models.list(), await models.list({modelBaseUrl:'/elsewhere/'})];
      });
      assert.equal(inventory[0].filter(m => m.cached).length, 4);
      assert.deepEqual(inventory[0].find(m => m.file === 'en-ru-uk.tzf.gz'),
        {id:'en-ru-uk',file:'en-ru-uk.tzf.gz',size:33400935,languages:['en','ru','uk'],cached:true});
      assert.deepEqual(inventory[1], inventory[0].map(m => ({...m,cached:false})));
      console.log('Background preload, detection and deferred pack OK');
      if (isolated) {
        await page.click('#threshold');
        await page.locator('#threshold-range').press('End');
        await page.keyboard.press('Escape');
        await page.evaluate(() => {
          window.stages = [];
          const state = document.querySelector('#transcript-state');
          new MutationObserver(() => window.stages.push(state.textContent)).observe(state,{childList:true});
        });
        await page.click('#record');
        assert(await vocabulary.isDisabled());
        await page.waitForFunction(() => Number(document.querySelector('#level').getAttribute('aria-valuenow')) > -60);
        assert(await page.locator('#second-pass').isDisabled());
        assert(await page.locator('#threshold').isDisabled());
        assert(await page.locator('#clear-models').isDisabled());
        assert(await page.locator('#model-list button').first().isDisabled());
        await page.getByText('Detecting language…', {exact:true}).waitFor();
        await page.waitForFunction(() => document.querySelector('#transcript-state').textContent.startsWith('Possible match'));
        await page.waitForFunction(() => document.querySelector('#transcript-state').textContent.startsWith('English ·'));
        await page.click('#record');
        await page.waitForFunction(() => !document.querySelector('#sample').disabled);
        assert.match(await page.locator('#transcript-text').innerText(), /local ?speech|recording|device/i);
        assert((await page.evaluate(() => window.stages)).includes('Refining transcript…'));
        assert.equal(await page.locator('#warning').isVisible(), false);
        assert.deepEqual(models(), ['en-ru-uk.tzf.gz', ...detectors]);
      }
      const result = await page.evaluate(async russian => {
        const {Speech} = await import('/dist/index.js');
        const options = {language:'auto', threads:3};
        const file = await (await fetch('/examples/sample.wav')).blob();
        Object.assign(window, {Speech, options, file});
        const s = new Speech(options);
        const progress = [];
        s.on('progress', p => { if (p.percent === 100) progress.push(p.file); });
        await Promise.all([s.prepare(),s.prepare()]);
        const t = await s.transcribe(file);
        const other = await s.transcribe(new Blob([Uint8Array.from(atob(russian), c => c.charCodeAt(0))]));
        const start = performance.now();
        const repeated = await s.transcribe(file);
        const ms = performance.now() - start;
        const info = {threads:s.threads, text:t.text, language:t.language, words:t.words.length,
          enConfidence:t.languageConfidence, ruConfidence:other.languageConfidence,
          ru:other.text, ruCode:other.language, vtt:t.toVTT(), srt:t.toSRT(), repeated:repeated.text, ms, progress};
        s.dispose();
        return info;
      }, ru);
      console.log('File',result.threads, result.text,result.ru, Math.round(result.ms),'ms warm');
      assert.equal(result.threads, isolated ? 3 : 1);
      assert.match(result.text,/local speech/i);
      assert.equal(result.language,'en');
      assert.match(result.ru,/русской речи/i);
      assert.equal(result.ruCode,'ru');
      assert(result.enConfidence > 0.8 && result.enConfidence <= 1);
      assert(result.ruConfidence > 0.8 && result.ruConfidence <= 1);
      console.log('TinyLID confidence', {en:result.enConfidence, ru:result.ruConfidence});
      assert.equal(result.repeated, result.text);
      assert.match(result.vtt,/^WEBVTT[\s\S]*--> /);
      assert.match(result.srt,/00:00:\d\d,\d{3} --> /);
      assert.equal(new Set(result.progress).size,4);
      assert(requests.every(([method, url]) => method === 'GET' &&
        (url.startsWith(server.url + '/') || url.startsWith('blob:') || url.startsWith(upstream))));
      await page.context().setOffline(true);
      const cached = await page.evaluate(async () => {
        const s = new Speech(options);
        const files = new Set();
        s.on('progress', p => { if (p.cached) files.add(p.file); });
        const transcript = await s.transcribe(file);
        s.dispose();
        return {count:files.size,text:transcript.text};
      });
      assert.deepEqual(cached, {count:4, text:result.text});
      console.log('Offline cache OK');
      if (!isolated) {
        const api = await page.evaluate(async () => {
          const instance = new Speech({...options,language:'en'});
          const badFile = await instance.transcribe(new Blob(['bad file'])).catch(e => e.code);
          const pending = instance.prepare().catch(e => e.code);
          instance.dispose();
          const staticResult = await Speech.transcribe(file, {...options,language:'en',vocabulary:['TinyASR']});
          const denied = new Speech(options);
          const media = navigator.mediaDevices, get = media.getUserMedia;
          media.getUserMedia = async () => { throw new DOMException('Denied', 'NotAllowedError'); };
          try {
            const permission = await denied.start().catch(e => e.code);
            return {badFile, disposed:await pending, text:staticResult.text, permission, manualScore:staticResult.languageConfidence};
          } finally {
            denied.dispose();
            media.getUserMedia = get;
          }
        });
        assert.deepEqual(api,{badFile:'DECODE', disposed:'DISPOSED', text:result.text, permission:'PERMISSION', manualScore:undefined});
      }
      await page.context().setOffline(false);
      if (isolated) {
        const live = await page.evaluate(async () => {
          const s = new Speech({...options,secondPass:true,lowCpu:true,vocabulary:['LocalSpeech','Кузнецов']});
          const progress = [], turns = [];
          s.on('transcribing', e => progress.push(e));
          s.on('speechend', e => turns.push(e));
          let refinements = 0, repeated = 0;
          s.on('refining', () => refinements++);
          s.on('result', () => { if (refinements) repeated++; });
          await s.prepare();
          const log = {partial:0, result:0, speechstart:0, speechend:0};
          const guesses = [], selected = [], boundaries = [];
          s.on('speechstart', ({at}) => boundaries.push(['start', at]));
          s.on('speechend', ({at}) => boundaries.push(['end', at]));
          s.on('detecting', p => guesses.push(p));
          s.on('language', p => selected.push(p));
          for (const key of Object.keys(log)) s.on(key, () => log[key]++);
          const context = new AudioContext({sampleRate:48000});
          const source = context.createBufferSource();
          source.buffer = await context.decodeAudioData(await file.arrayBuffer());
          const dest = context.createMediaStreamDestination();
          source.connect(dest);
          await s.start(dest.stream);
          const busy = await s.transcribe(file).catch(e => e.code);
          const done = new Promise(resolve => source.onended = resolve);
          source.start();
          await done;
          await new Promise(resolve => setTimeout(resolve,200));
          const [a,b] = await Promise.all([s.stop(),s.stop()]);
          const track = dest.stream.getAudioTracks()[0];
          const preserved = track.readyState;
          track.stop();
          await context.close();
          s.dispose();
          return {text:a.text,language:a.language,score:a.languageConfidence,refinements,repeated,guesses,selected,boundaries,same:a===b,busy,preserved,log,progress,turns};
        });
        console.log('MediaStream',live);
        assertProgress(live.progress);
        assert(live.turns.some(e => e.confidence > 0.5 && e.confidence <= 1));
        assert.equal(live.preserved,'live');
        assert.equal(live.busy,'BUSY');
        assert.equal(live.language,'en');
        assert.equal(live.refinements,1);
        assert.equal(live.repeated,0);
        assert.deepEqual(live.guesses.map(g => g.nextCheckSeconds), [5, 10].slice(0, live.guesses.length));
        assert(live.guesses.every(g => g.confidence < 0.51));
        if (live.guesses.length < 2) assert(live.score >= Math.fround(0.51));
        assert.equal(live.selected.length, 1);
        assert.equal(live.selected[0].language, 'en');
        assert.equal(live.selected[0].confidence, live.score);
        assert.equal(live.selected[0].candidates[0].language, 'en');
        assert.equal(live.text.match(/welcome/ig)?.length, 1);
        assert(live.same && Object.values(live.log).every(n => n > 0));
        assert.equal(live.log.speechstart, live.log.result);
        assert.equal(live.log.speechend, live.log.result);
        assert.match(live.text,/talking/i);
        assert.match(live.text,/LocalSpeech/);
      } else {
        const mic = await page.evaluate(async () => {
          const s = new Speech({...options,language:'en',quality:'fast',vocabulary:['TinyASR']});
          let track;
          const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
          navigator.mediaDevices.getUserMedia = async constraints => {
            const stream = await original(constraints);
            track = stream.getAudioTracks()[0];
            return stream;
          };
          try {
            await s.start();
            await new Promise(resolve => setTimeout(resolve,4500));
            const transcript = await s.stop();
            return {text:transcript.text, track:track.readyState};
          } finally {
            s.dispose();
            navigator.mediaDevices.getUserMedia = original;
          }
        });
        console.log('Test microphone',mic);
        assert.equal(mic.track,'ended');
        assert.match(mic.text,/local speech|recording|device/i);
      }
      await vocabulary.fill('');
      await page.click('#sample');
      await page.waitForFunction(() => !document.querySelector('#sample').disabled);
      await vocabulary.fill(terms);
      assert.match(await page.locator('#transcript-text').innerText(),/local speech/i);
      const plain = await page.locator('#transcript-text').innerText();
      await page.check('#timestamps');
      assert(await page.locator('#transcript-text time').count() >= 3);
      assert.equal(await page.locator('#transcript-text time').first().innerText(), '00:00');
      await page.uncheck('#timestamps');
      assert.equal(await page.locator('#transcript-text').innerText(), plain);
      for (const format of ['srt','vtt']) {
        const event = page.waitForEvent('download');
        await page.click('#' + format);
        const download = await event;
        assert.equal(download.suggestedFilename(), 'transcript.' + format);
        assert.match(await readFile(await download.path(), 'utf8'), /local speech/i);
      }
      await page.click('#benchmark');
      await page.waitForFunction(() => !document.querySelector('#benchmark').disabled);
      console.log('Demo',await page.locator('#benchmark-result').innerText());
      for (const width of [320, 390, 1280]) {
        await page.setViewportSize({width,height:820});
        await page.click('#language');
        await page.locator('#choice-auto').waitFor();
        await page.fill('#search','русский');
        assert.equal(await page.locator('#choices [role=option]').count(), 1);
        assert.equal(await page.locator('#search').getAttribute('aria-activedescendant'), 'choice-ru');
        await page.fill('#search','no language matches');
        assert(await page.locator('#no-match').isVisible());
        await page.fill('#search','ru');
        await page.keyboard.press('Enter');
        assert.equal(await page.locator('#language-label').innerText(), 'Russian');
        assert(!(await page.locator('#threshold').isVisible()));
        await page.click('#language');
        await page.locator('#choice-auto').waitFor();
        await page.fill('#search','English');
        await page.click('#choice-en');
        assert.equal(await page.locator('#language-label').innerText(), 'English');
        await page.click('#language');
        await page.locator('#choice-auto').waitFor();
        await page.fill('#search','авто');
        await page.keyboard.press('Enter');
        assert.equal(await page.locator('#language-label').innerText(), 'Auto-detect');
        assert(await page.locator('#threshold').isVisible());
        await page.click('#threshold');
        await page.click('#threshold-presets button[value="51"]');
        assert.equal(await page.locator('#threshold-label').innerText(), '51%');

        await page.locator('#model-list li').nth(3).waitFor();
        assert(await page.evaluate(() => document.getElementById('storage').scrollWidth <= document.getElementById('storage').clientWidth));

        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      assert.deepEqual(models(), ['en-ru-uk.tzf.gz', ...detectors]);
      console.log('Language search and cached model list OK');
      const reloadDemo = async () => {
        await page.reload();
        await page.waitForFunction(() => !document.querySelector('#sample').disabled);
      };
      await page.check('#timestamps');
      await page.click('#threshold');
      await page.click('#threshold-presets button[value="75"]');
      await reloadDemo();
      assert(await page.locator('#second-pass').isChecked());
      await page.click('#more-options > summary');
      await page.uncheck('#second-pass');
      assert.equal(await vocabulary.inputValue(), terms);
      assert.equal(await page.locator('#language-label').innerText(), 'Auto-detect');
      assert.equal(await page.locator('#threshold-label').innerText(), '75%');
      assert.equal(await selectedPreset.getAttribute('value'), '75');
      assert(await page.locator('#timestamps').isChecked());
      assert(!await page.locator('#second-pass').isChecked());
      await page.click('#threshold');
      await page.locator('#threshold-range').press('ArrowRight');
      await page.keyboard.press('Escape');
      await page.click('#language');
      await page.fill('#search','ru');
      await page.keyboard.press('Enter');
      await reloadDemo();
      assert.equal(await page.locator('#language-label').innerText(), 'Russian');
      assert(await page.locator('#language').isEnabled());
      assert(!await page.locator('#browser-language').isChecked());
      if (isolated) {
        await page.check('#browser-language');
        await reloadDemo();
        assert(await page.locator('#browser-language').isChecked());
        assert(await page.locator('#language').isDisabled());
        await page.uncheck('#browser-language');
      } else {
        await page.click('#language');
        await page.click('#choice-auto');
      }
      assert.equal(await page.locator('#threshold-label').innerText(), '76%');
      console.log('Reload preserves language mode, threshold, timestamps and second pass');
      await page.evaluate(async () => {
        const store = await caches.open((await caches.keys()).find(key => key.startsWith('local-speech-')));
        await store.put('/elsewhere/tinylid.bin.gz', new Response('other directory'));
        await store.put('/models/other.txt', new Response('unrelated'));
      });
      const settingsBeforeDelete = await page.evaluate(() => JSON.stringify(localStorage));
      page.once('dialog', dialog => dialog.dismiss());
      await page.click('#clear-models');
      assert.equal(await page.locator('#model-list li').count(), 4);
      const removePack = page.getByRole('button', {name:'Delete English, Russian, Ukrainian'});
      page.once('dialog', dialog => dialog.accept());
      await removePack.click();
      await removePack.waitFor({state:'detached'});
      await page.waitForFunction(() => !document.querySelector('#clear-models').disabled);
      assert.equal(await page.locator('#model-list li').count(), 3);
      assert.equal(await page.evaluate(() => JSON.stringify(localStorage)), settingsBeforeDelete);
      await reloadDemo();
      await page.locator('#model-list li').nth(startupFiles.length - 1).waitFor();
      assert.equal(await removePack.isVisible(), isolated);
      page.once('dialog', dialog => dialog.accept());
      await page.click('#clear-models');
      await page.getByText('No models saved in this browser.').waitFor();
      assert(!await page.locator('#clear-models').isVisible());
      assert.equal(await page.evaluate(() => JSON.stringify(localStorage)), settingsBeforeDelete);
      assert.deepEqual(await page.evaluate(async () => {
        const {models} = await import('/dist/index.js');
        const saved = (await models.list()).filter(m => m.cached);
        return Promise.all([saved, (await caches.match('/elsewhere/tinylid.bin.gz')).text(),
          (await caches.match('/models/other.txt')).text()]);
      }), [[], 'other directory', 'unrelated']);
      const beforeReload = models().length;
      await reloadDemo();
      await page.locator('#model-list li').nth(startupFiles.length - 1).waitFor();
      assert.equal(models().length - beforeReload, startupFiles.length);
      assert.equal(page.workers().length, 0);
      const state = await page.evaluate(async () => {
        const {models} = await import('/dist/index.js');
        const batch = ['en','ru','uk','en-ru-uk','tinypar'];
        const missing = async () => (await models.list())
          .filter(m => !m.cached && (batch.includes(m.id) || m.languages.some(code => batch.includes(code))))
          .reduce((sum, m) => sum + m.size, 0);
        const size = await missing();
        const progress = [];
        await models.download(batch, {onProgress: p => progress.push(p)});
        const russian = (await models.list()).find(m => m.languages.includes('ru'));
        return {size, progress, ready:russian.cached, remaining:await missing()};
      });
      assert.equal(state.size, isolated ? 0 : 33400935);
      assert.equal(state.remaining, 0);
      assert(state.ready);
      assert.equal(state.progress.at(-1).percent, 100);
      const tinypar = manifest['tinypar.tpar.gz'];
      assert.equal(state.progress.at(-1).total, 33400935 + tinypar.size);
      assert.equal(state.progress.at(-1).cached, true);
      assert(state.progress.every((p,i) => !i || p.percent >= state.progress[i-1].percent));
      assert.equal(models().length - beforeReload, 4);
      assert.equal(page.workers().length, 0);
      assert.equal(await page.locator('#threshold-label').innerText(), '76%');
      assert(await page.locator('#timestamps').isChecked());
      assert(!await page.locator('#second-pass').isChecked());
      await page.click('#sample');
      await page.waitForFunction(() => !document.querySelector('#sample').disabled);
      assert.match(await page.locator('#transcript-text').innerText(), /LocalSpeech/);
      await page.locator('#model-list li').nth(3).waitFor();
      assert.equal(models().length - beforeReload, 4, 'Recognition reuses the downloaded files');
      console.log('Single and bulk deletion preserve settings and normal startup downloads');
      if (!isolated) {
        await context.route(server.url + '/custom-models/tinypar.tpar.gz',
          route => route.fulfill({path:'models/tinypar.tpar.gz'}));
        const checks = await page.evaluate(async ({size, sha256}) => {
          const {models} = await import('/dist/index.js');
          const options = {modelBaseUrl:'/custom-models/'};
          const store = await caches.open((await caches.keys()).find(key => key.startsWith('local-speech-')));
          const key = '/custom-models/tinypar.tpar.gz?sha256=' + sha256;
          await store.put(key, new Response(new Uint8Array(size)));
          await models.download('tinypar', options);
          const repaired = new Uint8Array(await (await store.match(key)).arrayBuffer())[0] === 0x1f;
          await models.remove(['en','uk','tinypar'], options);
          const shared = (await models.list(options)).find(m => m.languages.includes('ru')).cached;
          const put = Cache.prototype.put;
          try {
            Cache.prototype.put = async () => { throw new DOMException('Cache full', 'QuotaExceededError'); };
            const error = await models.download('tinypar', options).then(() => null, e => e.code);
            const saved = (await models.list(options)).find(m => m.id === 'tinypar').cached;
            return {repaired, shared, error, saved};
          } finally {
            Cache.prototype.put = put;
          }
        }, tinypar);
        assert.deepEqual(checks, {repaired:true, shared:false, error:'MODEL', saved:false});
        console.log('Corrupt cache recovery, shared removal and failed cache writes OK');

        const downloads = [];
        await context.route('https://huggingface.co/**', route => {
          downloads.push(route.request().url());
          return route.fulfill({path:'models/tinypar.tpar.gz', headers:{'Access-Control-Allow-Origin':'*'}});
        });
        const versions = await page.evaluate(async ({sha256}) => {
          const {models} = await import('/dist/index.js');
          await models.clear();
          await models.download('tinypar');
          const store = await caches.open('local-speech-models-v1');
          const key = (await store.keys()).find(r => r.url.startsWith('https://huggingface.co/')).url;
          const old = key.replace(sha256, '0'.repeat(64));
          await store.put(old, await store.match(key));
          await store.delete(key);
          const stale = (await models.list()).find(m => m.id === 'tinypar').cached;
          await models.download('tinypar');
          await models.download('tinypar');
          const both = !!(await store.match(key)) && !!(await store.match(old));
          await models.clear();
          return {key, stale, both, cleared:!(await store.match(old)) && !(await store.match(key))};
        }, tinypar);
        assert.match(revision, /^[a-f0-9]{40}$/);
        assert.deepEqual(downloads, Array(2).fill(upstream + 'tinypar.tpar.gz'));
        assert(!versions.key.includes(revision));
        assert(versions.key.endsWith('?sha256=' + tinypar.sha256));
        assert(!versions.stale && versions.both && versions.cleared);
        console.log('Pinned Hub downloads, per-file hashes and cleanup across revisions OK');
      }
      assert.deepEqual(errors,[]);
    } finally { await page.close(); server.close(); }
  }
} finally { await browser.close(); }

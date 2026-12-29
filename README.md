# Local Speech

**On-device speech recognition for the browser.** Transcribe files, stream live captions from a microphone or `MediaStream`, and export SRT or WebVTT subtitles.

Written in TypeScript with zero runtime npm dependencies. [TinyASR](https://github.com/dkaraush/tinyasr) runs on the CPU in a Web Worker. Audio and transcripts stay on the device.

[Try the demo](#try-the-demo) · [Install](#install) · [Live captions](#live-captions) · [Offline use](#offline-use) · [API](#api)

Given a browser `File` or `Blob`, you can generate subtitles in three lines.

```ts
import { Speech } from 'local-speech';

const transcript = await Speech.transcribe(file);
const subtitles = transcript.toVTT();
```

Here are the first two cues from the [sample recording](examples/sample.wav).

```vtt
WEBVTT

00:00:00.120 --> 00:00:01.480
Welcome to local speech.

00:00:02.200 --> 00:00:04.280
This recording stays on your device.
```

## Try the demo

Run these commands from the repository root with Node.js 24 and npm.

```sh
npm ci
npm run build
npm run demo
```

Open [the local demo](http://127.0.0.1:4173/examples/) and click **Try sample**. Once the transcript appears, disconnect the network and try the sample again in the same tab. Only **Record** asks for microphone access.

<img src="docs/demo.gif" width="360" alt="Offline microphone demo showing live captions, phrase timestamps and the final transcript">

The [demo](examples/demo.js) uses the SDK’s default Hugging Face downloads, including on localhost. No model files are required on the demo server. It preloads the browser’s language pack when supported, plus Silero VAD, TinyLID and TinyPar. For English, Russian or Ukrainian, that totals **38.1 MiB** on first use. The three languages share a single speech pack. Clear **Browser language** to try automatic detection or pick another language.

## Install

Build a local package from this checkout. `npm pack` runs the build automatically.

```sh
npm ci
npm pack
```

In your application, install the resulting archive. Adjust the path to match your checkout.

```sh
npm install ../local-speech/local-speech-0.1.0.tgz
```

For plain HTML, copy `dist/index.js` into your site and import it directly. The ES module includes the worker, audio worklet and WebAssembly builds. Model files download separately. Importing the module makes no network requests.

## Live captions

Serve this page alongside `index.js` over HTTPS or localhost. Click **Record**, speak, then click **Stop**.

```html
<button id="record">Record</button>
<pre id="captions"></pre>

<script type="module">
  import { Speech } from './index.js';

  const button = document.querySelector('#record');
  const captions = document.querySelector('#captions');
  const speech = new Speech({ language: 'en' });
  let committed = '';

  speech.on('partial', ({ text }) => {
    captions.textContent = committed + text;
  });
  speech.on('result', ({ text }) => {
    committed += text + '\n';
    captions.textContent = committed;
  });

  button.onclick = async () => {
    button.disabled = true;
    try {
      if (speech.state === 'listening') {
        const transcript = await speech.stop();
        captions.textContent = transcript.text;
      } else {
        committed = '';
        captions.textContent = '';
        await speech.start();
      }
    } catch (error) {
      captions.textContent = error.message;
    } finally {
      button.textContent = speech.state === 'listening' ? 'Stop' : 'Record';
      button.disabled = false;
    }
  };
</script>
```

Each `partial` replaces the current draft. Append each `result` once. The value returned by `stop()` covers the whole recording, so replace the display with its `text`.

- **Existing stream** — `await speech.start(stream)` reads the first live audio track. You keep ownership of the stream. With no argument, Local Speech acquires and releases the microphone.
- **Faster startup** — `await speech.prepare()` loads the required models and initializes the engine without requesting microphone access.
- **Cleanup** — reuse one instance for successive recordings or files. Call `speech.dispose()` when your component unmounts or you want to cancel pending work. A disposed instance cannot be reused.

## Files and timestamps

```ts
import { Speech } from 'local-speech';

const result = await Speech.transcribe(file, {
  language: 'en',
  vocabulary: ['LocalSpeech']
});

console.log(result.text);
console.log(result.words[0]); // { text: 'Welcome', start: 0.12, end: 0.40 }
const srt = result.toSRT();
const vtt = result.toVTT();
```

Word times are in seconds from the start of the input. Both subtitle methods return strings. You can edit entries in `result.words` before exporting.

`Speech.transcribe()` releases its resources automatically. For multiple files, reuse `await speech.transcribe(file)` on an instance.

### Detect a language

```ts
import { Speech } from 'local-speech';

const detection = await Speech.detectLanguage(file, {
  language: ['ru', 'en'],
  languageMode: 'accurate'
});
if (detection) console.log(detection.language, detection.confidence, detection.candidates);
```

Detection loads only Silero VAD and TinyLID. Silence returns `null`. Omit `language` to consider all supported languages. The same list works for live and file transcription. Each recording uses one language. For scripts sharing a single detector score, the first listed variant wins.

`candidates` contains language codes and confidence scores in descending order. Scores can sum to less than one because TinyLID reserves probability for other languages. In the demo, choose **More options → Limit detection** to set a shortlist, then **Detect language** to try a file without transcribing it.

### Large files and progress

```ts
import { Speech } from 'local-speech';

const speech = new Speech({ language: ['ru', 'en'], quality: 'high' });
speech.on('transcribing', ({ percent }) => console.log(Math.floor(percent)));
try {
  console.log((await speech.transcribe(file)).text);
} finally {
  speech.dispose();
}
```

Local Speech decodes uncompressed PCM and float WAV (including RF64) and common CBR/VBR MP3 files in windows. MP3 requires an initial scan to index frames. The worker requests up to five seconds of decoded audio at a time. Auto-detection buffers a short window to identify the language. The output text and word timings grow with the recording.

Small or unsupported MP3 layouts and other browser-supported formats use whole-file Web Audio decoding. Their size is limited by available memory. Progress tracks decoded speech in the file or second pass. Indexing and model downloads are separate.

### Custom vocabulary

Pass names or specialized terms to `new Speech({ vocabulary: ['TinyASR', 'Кузнецов'] })` or to `Speech.transcribe()` as shown above. TinyASR uses these hints when decoding live audio, files and the second pass. They can improve recognition without retraining the model. Exact wording and spelling are not guaranteed.

Use `context` for background text such as a meeting title or project description. Explicit vocabulary takes priority. `vocabularyWeight` adjusts the strength of both hints. Larger values can introduce unwanted words.

Click **Try sample** in the demo with **Vocabulary** empty, then enter `LocalSpeech` and run it again. The opening phrase can change from “Welcome to local speech.” to “Welcome to LocalSpeech.” Separate entries with commas or new lines. The demo remembers the field in local storage. Clear it to remove the hints for the next recording or file.

## Offline use

`Speech` downloads missing models on demand. Use `models.download()` to cache files in advance without starting the worker, initializing WebAssembly or opening the microphone.

```ts
import { models } from 'local-speech';

const files = ['silero-vad', 'tinylid', 'tinypar', 'en'];
await models.download(files, {
  onProgress: ({ percent }) => console.log(Math.round(percent))
});

const available = await models.list();
const saved = available.filter(model => model.cached);
console.log(saved.map(model => model.id));
```

| Model | Purpose | Compressed size |
| --- | --- | ---: |
| `silero-vad` | Detect speech | 1.85 MiB |
| `tinylid` | Identify the language in auto mode | 3.70 MiB |
| `tinypar` | Format long transcripts into paragraphs | 698 KiB |
| `en`, `ru` or `uk` | Recognize speech in any of these languages | 31.9 MiB |

For a fixed language, skip `tinylid`. If you set `paragraphs: false`, you can also skip `tinypar`. Include a speech pack for every language you expect to encounter offline. Downloading `'en'` alone fetches only the speech pack.

### Manage the cache

| Call | Returns or performs |
| --- | --- |
| `await models.list()` | All available packs with their current cache status |
| `await models.download('ru')` | Verify and cache the pack |
| `await models.remove('ru')` | Delete the shared English, Russian and Ukrainian pack |
| `await models.clear()` | Remove all cached versions of known packs in the selected directory |

`list()` returns one entry per file with `{ id, file, size, languages, cached }`. To check Russian support, use `available.find(m => m.languages.includes('ru'))`. If the pack is missing from the cache, its `size` is the download size in bytes.

`download()` and `remove()` accept a language code, pack ID, filename or an array of these. Download progress covers the whole batch. Pass `{ signal: controller.signal }` to cancel a download. Completed files stay cached.

Each release pins a [TinyASR snapshot on Hugging Face](https://huggingface.co/TelegramMessenger/TinyASR/tree/444b8ff30da9237f4b0e9532bf483d158dde40cb/models). Local Speech checks each compressed file against its SHA-256 hash on download and on cache reads. Upgrading the SDK reuses unchanged files. Each custom model directory has its own cache entries. `remove()` deletes all cached versions of the selected packs in that directory.

Explicit downloads require writable Cache Storage. If the browser blocks storage, `list()` reports `cached: false` for every pack and recognition can still fetch models directly. Browsers can evict cached files. For an offline page reload, your app also needs to cache its HTML and scripts.

## API

### Speech options

Pass these options to `new Speech(options)` or `Speech.transcribe(file, options)`.

| Option | Default | Behavior |
| --- | --- | --- |
| `language` | `'auto'` | Detect automatically, limit detection with `['ru', 'en']` or fix a single code such as `'ru'` |
| `languageMode` | `'fast'` | `'accurate'` pads short clips to TinyLID's 30-second training window, using more CPU |
| `quality` | `'balanced'` | Beam width for full-context passes. `'fast'` uses 1, `'balanced'` uses 4 and `'high'` uses 8. Live partials stay greedy |
| `lowCpu` | `false` | Enable TinyASR's low CPU mode for live sessions |
| `context` | `''` | Supply background text for recognition |
| `vocabularyWeight` | `1.5` | Positive score for vocabulary and context |
| `vocabulary` | `[]` | Favor words from a list of strings. Blank entries and exact duplicates are ignored |
| `languageThreshold` | `0.51` | Minimum score for an early live language decision, from 0 to 1 |
| `secondPass` | `false` | Reprocess live audio with full context on `stop()` |
| `paragraphs` | `true` | Let TinyPar insert line and paragraph breaks in long text |
| `threads` | `'auto'` | Use up to four CPU threads automatically or request 1–16 |
| `cache` | `true` | Read and write model files in Cache Storage when available |
| `modelBaseUrl` | Pinned Hugging Face snapshot | Directory containing the compressed model files |

You can override `secondPass` and `languageThreshold` for one recording with `speech.start(stream, options)`. Pass `undefined` for the microphone.

<details>
<summary>Language selection and confidence</summary>

The [catalog](src/catalog.ts) maps 94 language codes, including dialects and writing variants, to 37 speech packs. Import `languages` for the code-to-name mapping. To follow the browser locale, use `languageForLocale(navigator.language) ?? 'auto'`.

In live auto mode, TinyLID checks the first three seconds of audio. If confidence is low, it checks again at five and ten seconds. At ten seconds or on stop, it uses the best available prediction. Silence alone does not select a language. The browser locale can break a close tie. Once selected, the language stays fixed for that recording.

The recognizer processes the buffered audio after loading the chosen pack. Files use the available audio directly. `languageConfidence` measures language identification only. It is absent for a fixed language.

</details>

<details>
<summary>Second pass and temporary audio storage</summary>

The demo enables the second pass by default. In your app, set `secondPass: true` to opt in. The worker runs the file decoder over the recording after capture ends. The final text and timings come from `stop()`. You can keep displaying the live transcript while it runs. Files already use the full-context decoder.

The first 30 seconds fit in memory. Longer recordings use encrypted five-second blocks in the browser’s origin private file system (OPFS), about 3.84 MB per minute. The key stays in worker memory. Cleanup runs after processing, but abrupt shutdown can leave encrypted blocks behind. Without OPFS, up to two minutes can stay in memory. If storage or refinement fails, the SDK emits a warning and keeps the live text.

TinyPar considers breaks after about 300 characters. The final text includes newlines and the next word carries `breakBefore: 'line'` or `'paragraph'`.

</details>

### Events

`speech.on(event, handler)` returns an unsubscribe function. You can also use `speech.off(event, handler)`.

| Event | Payload |
| --- | --- |
| `partial`, `result` | `{ text, words, language, languageConfidence? }` |
| `speechstart` | `{ at }` in seconds from the start of the stream |
| `speechend` | `{ at, confidence? }` with an end-of-turn probability when the engine supplies one |
| `level` | `{ rms }` for a microphone or stream level meter |
| `detecting` | `{ language, confidence, candidates, nextCheckSeconds }` while waiting for more audio |
| `language` | `{ language, confidence?, candidates? }` once selected |
| `transcribing` | `{ percent, position, duration }` during file recognition and second pass. Times are in seconds |
| `progress` | `{ file, loaded, total, percent, cached }` for each model file |
| `refining` | The complete live segment before a second pass |
| `warning` | `{ feature, message }` when an optional step fails |
| `error` | A `SpeechError` with a `code` and `message` |

Read `speech.state` to track the session. Await `start()` before calling `stop()`. One instance processes one input at a time. Overlapping operations reject with `BUSY`. Catch rejected promises even if you listen for errors. See the [TypeScript definitions](src/types.ts) for states, error codes and payloads.

## Hosting and privacy

No account, API key or telemetry. Hugging Face and its download servers receive model requests and standard network metadata. To keep all requests on your own origin, run `npm run models -- en ru` from the repository. Serve the resulting `models/` directory as raw `.gz` files with `Content-Type: application/octet-stream` and no `Content-Encoding` header.

```ts
import { Speech, models } from 'local-speech';

const options = { modelBaseUrl: '/models/' };
await models.download(['silero-vad', 'tinypar', 'ru'], options);
const speech = new Speech({ ...options, language: 'ru' });
```

Pass the same options to the other model methods. When upgrading, rerun `npm run models` with the languages you serve to refresh any changed files.

Use a modern browser with WebAssembly SIMD, Web Audio, Web Crypto, Blob workers and `DecompressionStream`. Microphone capture requires permission and `AudioWorklet`. If you use a Content Security Policy, allow the model host and its download redirects, WebAssembly execution and Blob URLs for the worker and worklet.

Multiple threads require cross-origin isolation. A typical server configuration uses these response headers.

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Without isolation, the engine uses one thread. Check `speech.threads` after `prepare()` to see the actual count.

## Development

```sh
npm test
npm run models
npm run test:browser
```

The browser tests use Chrome with synthetic English and Russian recordings and a simulated microphone. They intercept Hugging Face requests with the verified files from `npm run models`. The demo itself does not need this command. Set `BROWSER_CHANNEL=msedge` to run the tests in Edge.

## License

Copyright 2026 yunikeil. Licensed under [Apache-2.0](LICENSE).

Local Speech includes the WebAssembly builds of [TinyASR](https://github.com/dkaraush/tinyasr/tree/c2e03f26442ab2e4b9e14c3919a85eede2f86d84) by dkaraush and contributors. We adapted its browser threading code. TinyASR and its [models](https://github.com/dkaraush/tinyasr/blob/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/README.md#license) use Apache-2.0.

<details>
<summary>Silero VAD (MIT)</summary>

The browser downloads [Silero VAD](https://github.com/snakers4/silero-vad) separately for voice activity detection.

```text
MIT License

Copyright (c) 2020-present Silero Team

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

</details>

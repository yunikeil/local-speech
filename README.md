# Local Speech

**Live speech recognition in the browser, in five lines of TypeScript.** Record speech, transcribe a file or export subtitles. Audio stays on the device. No account, API key, GPU or runtime npm dependencies.

```ts
import { Speech } from 'local-speech';

const speech = new Speech({ language: 'en' });
speech.on('partial', ({ text }) => console.log('Draft', text));
speech.on('result', ({ text }) => console.log('Final', text));
await speech.start(); // Call from a click or tap.
```

![Live captions from the sample recording with the network disabled](docs/demo.gif)

[Try the demo locally](#run-the-demo) · [Demo source](examples/) · [Performance](docs/benchmarks.md) · [Model sources](THIRD_PARTY.md)

## Run the demo

Use Node.js 24 for development. A browser application only needs the built ESM module.

```sh
npm ci
npm test
npm run demo
```

Open [localhost](http://127.0.0.1:4173/examples/) and click **Try sample**. Once the English transcript appears, disconnect the network and try the sample or record English speech again.

On page load, the demo uses `models.download()` to cache Silero VAD, TinyLID, TinyPar and the speech pack for the browser's language when supported. The first recognition starts the worker and WASM. Only **Record** requests microphone access. For Russian, English or Ukrainian the first download totals 38.1 MiB. Other languages have different pack sizes.

**Browser language** starts checked when the browser locale is supported. This locks the language picker and skips speech language detection. Clear the checkbox to switch to **Auto-detect** (TinyLID) and unlock manual selection. Unsupported browser locales start in automatic mode. The English sample and benchmark leave your selection unchanged.

In **Auto-detect**, click the percentage (51% by default) to set the minimum confidence for an early live decision. Use the slider or choose 51%, 75% or 85%. Lower values can start recognition sooner but can also select the wrong language. The next recording uses your setting.

The demo remembers your language mode, manual language, confidence threshold, **Second pass** and **Show timestamps** in `localStorage`. Audio and transcripts stay out of these preferences. If storage is blocked, the controls still work for the current page.

The microphone meter displays the incoming waveform, digital level in dB relative to full scale and elapsed time. It starts when audio arrives, even if the model is still loading. **Second pass** is checked in the demo. **Show timestamps** adds a start time to each phrase. Toggle it during or after transcription without running the recognizer again. Copy text and subtitle exports use the final transcript independently of this display setting.

The preload is specific to the demo. Importing the SDK makes no requests. To use the browser language in your own app, import `languageForLocale` and pass `languageForLocale(navigator.language) ?? 'auto'` as the `language` option.

Search by name, local spelling or language code in the language picker. For example, `Russian`, `русский` and `ru` all select the same language. The **Downloaded models** list updates automatically and shows each file’s compressed size and the total for this browser. Shared packs appear as one row.

Use the trash icon to delete one file or **Delete all** to clear the listed models. Deleting a shared pack affects every language in its row. Your settings and transcript stay intact. Reloading the page downloads any missing startup models as usual.

The demo server listens on loopback. It downloads missing model files from a pinned GitHub revision and verifies them. `npm run models -- en ru es` preloads those languages plus TinyLID, Silero VAD and TinyPar. Use `npm run models -- --all` for all packs, about 1.3 GB. To exercise the single-thread fallback use `npm run demo -- --single`.

## Install a local build

```sh
npm pack
# In your application
npm install /path/to/local-speech-0.1.0.tgz
```

For plain HTML or a CDN, serve `dist/index.js` at a URL you control. It contains the worker, worklet and WASM builds. No separate asset imports or bundler plugins are required.

```html
<input id="audio" type="file" accept="audio/*">
<pre id="output"></pre>
<script type="module">
  import { Speech } from './dist/index.js';
  document.querySelector('#audio').onchange = async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    const result = await Speech.transcribe(file, { language: 'auto' });
    document.querySelector('#output').textContent = result.text;
  };
</script>
```

## Microphone and MediaStream

```ts
const speech = new Speech({ language: 'ru', threads: 'auto' });
const unsubscribe = speech.on('progress', ({ file, percent, cached }) => {
  console.log(file, Math.round(percent), cached);
});
speech.on('error', ({ code, message }) => console.error(code, message));

await speech.prepare(); // Optional. Does not request microphone access.
await speech.start();   // Or await speech.start(existingMediaStream).

// In a later click handler
const transcript = await speech.stop();
console.log(transcript.text, transcript.words);
unsubscribe();
speech.dispose();
```

- Replace the draft on every `partial`. Append each `result` once. The transcript returned by `stop()` contains the whole recording, including the final phrase.
- `start(stream)` reads the first live audio track. The caller retains the stream. With no argument, Local Speech owns the microphone and releases it on stop, disposal or failure.
- Await `start()` before `stop()`. Use `dispose()` to cancel pending work immediately. It is safe to call twice. Create another instance to use speech again after disposal.
- A single instance handles one operation at a time. Reuse it for multiple recordings or files. Starting an overlapping operation rejects with `BUSY`.

## Second pass and paragraphs

```ts
const speech = new Speech({ language: 'ru', secondPass: true, paragraphs: true });
speech.on('refining', live => console.log('Live transcript', live.text));
speech.on('warning', ({ feature, message }) => console.warn(feature, message));
await speech.start();
// On Stop, replace the current text and timestamps with the final transcript.
const final = await speech.stop();
console.log(final.text, final.words);
speech.dispose();
```

The SDK defaults to streaming only. Set `secondPass: true` to reprocess a microphone or MediaStream recording after capture ends. A single call can override the default with `speech.start(stream, { secondPass: true })`. Pass `undefined` for the microphone. The worker keeps the selected language and uses TinyASR's full-context file decoder with beam width 4. The live text stays available during processing. No duplicate `result` events are emitted. Use the transcript returned by `stop()` as the final version. Accuracy can vary. Uploaded files already use this decoder once.

The optional pass stores mono 16 kHz Float32 audio locally. Up to 30 seconds stay in memory. For longer recordings the worker writes encrypted five-second blocks to the origin private file system (OPFS), about 3.84 MB per minute. The key stays in worker memory. Temporary files are removed after processing, with best-effort cleanup on disposal. An abrupt browser exit can leave encrypted blocks behind. Without OPFS the worker can retain up to two minutes in memory. If storage runs out or refinement fails, a `warning` event reports the fallback to live text. The model cache setting is independent of audio storage.

TinyPar (698 KiB compressed) must attach to the model before decoding, so `prepare()` loads it by default. It considers line and paragraph breaks once the transcript reaches about 300 characters. The final text contains newlines and the following word carries `breakBefore: 'line'` or `'paragraph'`. The word list contains spoken words with their original times. Set `paragraphs: false` to skip this download. If TinyPar is unavailable the recognizer continues with plain text.

## Files and captions

```ts
const speech = new Speech({ language: 'auto' });
try {
  const result = await speech.transcribe(file); // File or Blob
  console.log(result.language, result.words[0]); // { text, start, end }, seconds
  const srt = new Blob([result.toSRT()], { type: 'application/x-subrip' });
  const vtt = new Blob([result.toVTT()], { type: 'text/vtt' });
} finally {
  speech.dispose();
}
```

`Speech.transcribe(file, options)` is shorthand for one file and releases resources automatically. The standalone exports `toSRT(words)` and `toVTT(words)` accept edited timestamps. The browser decodes the complete file into memory before the worker processes chunks. Supported codecs and practical recording lengths depend on the browser and available memory. For long live sessions use a stream.

## Options and events

| Option | Default | Behavior |
| --- | --- | --- |
| `language` | `'auto'` | TinyLID chooses one language per input. Import `languages` for explicit codes and writing variants. |
| `threads` | `'auto'` | Select up to four CPU threads automatically, or request 1–16. Read `speech.threads` after preparation. |
| `modelBaseUrl` | Pinned TinyASR repository | Set a directory such as `'/models/'` to host the weights yourself. |
| `cache` | `true` | Use browser Cache Storage if available. Set to false to skip persistent reads and writes. |
| `languageThreshold` | `0.51` | Minimum confidence from 0 to 1 for early language selection in live auto mode. Override per recording with `speech.start(stream, { languageThreshold: 0.75 })`. |
| `secondPass` | `false` | Retain live audio locally for refinement on stop. |
| `paragraphs` | `true` | Format long transcripts with TinyPar. |

| Event | Payload |
| --- | --- |
| `partial`, `result` | `{ text, words, language, languageConfidence? }` draft or finalized segment |
| `speechstart`, `speechend` | `{ at }` live recognition boundaries, seconds from the beginning of the stream |
| `detecting` | `{ language, confidence, nextCheckSeconds }` tentative live guess and the next audio window length in seconds |
| `language` | `{ language, confidence? }` selected code. In automatic mode this fires before loading the selected speech pack. |
| `progress` | `{ file, loaded, total, percent, cached }` per model file in bytes, percent from 0 to 100 |
| `level` | `{ rms }` microphone or stream amplitude |
| `refining` | Complete streaming segment just before the optional second pass starts |
| `warning` | `{ feature, message }` optional formatting, refinement or cleanup problem |
| `error` | `SpeechError` emitted on processing failures. Catch rejected methods as well. |

`on` returns an unsubscribe function. `off(event, handler)` also removes a handler. `state` reports the current lifecycle stage. Inspect the exported TypeScript types for all states and error codes.

## Language, privacy and offline use

[TinyASR](https://github.com/dkaraush/tinyasr) provides streaming and full-context file recognition, punctuation, timed words, Silero VAD and end-of-turn detection. The upstream project lists 75 languages and script variants. The menu exposes additional regional and writing options. English, Russian and Ukrainian share one 31.9 MiB download. The VAD adds 1.85 MiB and automatic language identification adds 3.70 MiB.

With `auto`, `prepare()` loads the detector, VAD and optional paragraph formatter. For live audio, TinyLID checks a three-second window. If the leading score is below the threshold (51% by default), the library emits `detecting` and checks again at five seconds, then at ten seconds if needed. At ten seconds or on `stop()`, it uses the best available prediction even if the score is low. Silence alone does not select a language. Only the chosen pack loads, then the streaming recognizer processes the buffered audio once. Files use the available audio directly.

When the top two scores differ by at most five percentage points and the second scores at least 20%, the browser language can break the tie. For early decisions the chosen language must also meet the threshold. The selected language keeps its original score. The `confidence` event field and `transcript.languageConfidence` range from 0 to 1 and describe language identification only. They are undefined for a fixed language or when no speech was detected.

Select a language explicitly for faster initial captions, predictable offline use or very short phrases. No mid-session language switching is attempted.

## Model downloads

`Speech` fetches missing files automatically. For offline use, download specific files ahead of time without starting WASM or opening the microphone.

```ts
import { models } from 'local-speech';

const files = ['silero-vad', 'tinylid', 'tinypar', 'ru'];
const bytes = await models.downloadSize(files);

await models.download(files, {
  onProgress: ({ percent }) => console.log(Math.round(percent))
});
```

| Call | Result |
| --- | --- |
| `models.list()` | Available models, synchronously, with no network or cache access |
| `await models.cached()` | Models in this browser’s cache |
| `await models.has('ru')` | Whether the Russian speech pack is cached |
| `await models.download('ru')` | Verify and cache just that pack |
| `await models.downloadSize(['ru', 'en'])` | Compressed bytes missing from the cache, counting each pack once |
| `await models.remove('ru')` | Delete the shared English, Russian and Ukrainian pack |
| `await models.clear()` | Remove all SDK models for the current directory and revision |

Both lists contain `{ id, file, size, languages }`. Pass a language code, pack ID (such as `en-ru-uk`) or listed filename. The three support models have empty language lists. For a fixed language, include `silero-vad` and that language. Add `tinypar` for paragraphs (enabled by default) and `tinylid` for auto-detection. Each possible offline language needs its speech pack.

`download`, `downloadSize` and `remove` accept one name or an array. Batch downloads process unique files in order. Progress reports the current `file` and `cached` flag plus overall `loaded`, `total` and `percent`, counting cached files as complete. Pass an `AbortSignal` as `signal` to cancel. Completed files stay cached.

For self-hosted models, pass the same `{ modelBaseUrl: '/models/' }` to `Speech` and as the last argument to each async model method. For example, `await models.cached({ modelBaseUrl: '/models/' })`. Explicit downloads require writable Cache Storage. If storage is unavailable, recognition can still load models directly. Deleting a cached file leaves existing in-memory recognizers running. Call `speech.dispose()` to release them.

## Hosting and browser requirements

Importing the library makes no requests. The default configuration retrieves model files from GitHub over HTTPS. The host can see the requested pack and ordinary network metadata. Audio and transcripts never go to that host. For deployments without third-party requests, copy the downloaded `models/` directory to your own origin and set `modelBaseUrl`. Serve the original `.gz` bytes as `application/octet-stream` without `Content-Encoding: gzip`. File integrity is checked against the pinned Git blob IDs. A browser can evict cached files. An offline page reload also requires your application to cache its own HTML and scripts.

Use HTTPS or localhost with WebAssembly SIMD, Web Audio, Web Crypto, Blob workers, and DecompressionStream. Microphone access requires permission and AudioWorklet. Multiple threads require cross-origin isolation, typically `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. On other pages recognition uses one thread. The SDK registers no service worker and changes no HTTP headers. Restrictive CSPs must allow the worker/worklet Blob URLs, WASM execution and model origin.

## Development

```sh
npm test
npm run models
npm run test:browser
```

The browser suite uses installed Chrome by default. Set `BROWSER_CHANNEL=msedge` to test installed Edge. It uses synthetic WAV fixtures and a browser test microphone. No physical input is recorded. See [measurements and test limits](docs/benchmarks.md).

The internal [Engine interface](src/engine.ts) accepts mono 16 kHz audio and emits timed segments. Additional engines can implement that interface inside the worker. TinyASR is the only engine shipped.

[Apache-2.0](LICENSE) · [Third-party notices](THIRD_PARTY.md)

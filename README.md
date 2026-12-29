# Local Speech

Offline speech recognition for the browser. Transcribe files, stream live captions and export subtitles in TypeScript or JavaScript.

Audio stays on the device. The browser downloads and caches models from Hugging Face on first use. No API keys or runtime npm dependencies.

[Live demo](https://yunikeil.github.io/local-speech/) · [API reference](https://github.com/yunikeil/local-speech/blob/main/docs/api.md) · [HTML examples](https://github.com/yunikeil/local-speech/blob/main/docs/api.md#plain-html)

## Install

```sh
npm install @localruntime/speech
```

## Transcribe a file

Pass a `File` or `Blob`. Local Speech detects the language automatically.

```ts
import { Speech } from '@localruntime/speech';

const result = await Speech.transcribe(file);

console.log(result.text);
console.log(result.words); // Word timestamps in seconds
```

Call `result.toSRT()` or `result.toVTT()` to generate subtitles.

## Live captions

Serve the page over HTTPS or localhost. Call `start()` from a click handler to request microphone access.

```ts
import { Speech } from '@localruntime/speech';

const speech = new Speech({ language: 'en' });

speech.on('partial', ({ text }) => console.log('Draft', text));
speech.on('result', ({ text }) => console.log('Final', text));

await speech.start();
```

Use `await speech.start(stream)` for an existing `MediaStream`. `await speech.stop()` returns the full transcript. Call `speech.dispose()` when you're done.

## Local demo

<a href="https://yunikeil.github.io/local-speech/"><img src="https://raw.githubusercontent.com/yunikeil/local-speech/main/docs/demo.gif" width="100%" alt="Try the live demo with language detection, custom vocabulary, a second pass and timestamped captions"></a>

Run these commands from the repository root with Node.js 24.

```sh
npm ci
npm run build
npm run demo
```

Open [the demo](http://127.0.0.1:4173/examples/) and click **Try sample** to test without a microphone.

## License

[Apache-2.0](LICENSE)

Powered by [TinyASR](https://github.com/dkaraush/tinyasr) and [Silero VAD](https://github.com/snakers4/silero-vad).

# Local Speech

Offline speech recognition for the browser. Stream live captions or transcribe files with custom vocabulary and word-level timestamps.

[Live demo](https://yunikeil.github.io/local-speech/) · [API reference](https://github.com/yunikeil/local-speech/blob/main/docs/api.md) · [HTML examples](https://github.com/yunikeil/local-speech/blob/main/docs/api.md#plain-html)

<a href="https://yunikeil.github.io/local-speech/"><img src="https://raw.githubusercontent.com/yunikeil/local-speech/main/docs/demo.gif" width="100%" alt="Try the live demo with language detection, custom vocabulary, a second pass and timestamped captions"></a>

## Install

```sh
npm install @localruntime/speech
```

Works with TypeScript and JavaScript. No API keys or runtime npm dependencies.

The browser downloads and caches models from Hugging Face on first use. Audio stays on your device.

## Transcribe a file

Pass a `File` or `Blob`. Local Speech detects the language automatically. Use `vocabulary` to help it recognize names and technical terms.

```ts
import { Speech } from '@localruntime/speech';

const result = await Speech.transcribe(file, {
  vocabulary: ['TinyASR', 'WebAssembly']
});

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

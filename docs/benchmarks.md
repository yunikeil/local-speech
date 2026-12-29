# Browser benchmark

The demo's **Run benchmark** button measures one timed call to `transcribe()` on [the 8.27-second English WAV](../examples/sample.wav) after one warm-up pass. Elapsed time includes browser decoding, automatic language detection when selected, inference, and returning the result. Initial downloads and preparation are excluded. The displayed multiplier is audio duration divided by elapsed time.

## Observed locally

Windows, AMD Ryzen 5 3600, headless Chrome 159.0.8154.113, automatic language detection, CPU only. These are individual runs of the included demo on 29 December 2026.

| Mode | Wall time | Audio speed |
| --- | ---: | ---: |
| Single-thread fallback | 1.63 s | 5.1× |
| Four threads | 0.744 s | 11.1× |

Run `npm run demo -- --single` and `npm run demo` separately to compare on your hardware. Check the actual thread count shown by the demo. To reproduce the integration workload, run `npm run test:browser`. That suite also prints an independent three-thread run.

The fixtures are synthetic speech in English and Russian. They verify the pipeline, subtitles, live updates and caching. They cannot establish accuracy for spontaneous speech, noisy environments, mobile devices, or other languages. No cross-engine performance ranking is implied.

# Third-party materials

## TinyASR

The WebAssembly files in `wasm/` are unmodified builds of [TinyASR](https://github.com/dkaraush/tinyasr/tree/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/web) at revision `c2e03f26442ab2e4b9e14c3919a85eede2f86d84`. The worker pool in `wasm/threads.js` adapts its web demo to a module with a shared detector and recognition instance. The language catalog follows that revision. Compressed models and their SHA-256 hashes come from the official [TelegramMessenger/TinyASR snapshot](https://huggingface.co/TelegramMessenger/TinyASR/tree/444b8ff30da9237f4b0e9532bf483d158dde40cb/models) on Hugging Face. The engine and the TinyASR models use [Apache-2.0](LICENSE). The models are fetched separately from the npm package. The upstream [README](https://github.com/dkaraush/tinyasr/blob/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/README.md#license) includes training data attribution and credits kotib.ai for collaboration on the Uzbek model.

## Test recordings

The two short recordings use original example sentences synthesized locally with Windows voices. The English demo uses Zira. The Russian test uses Irina. Neither audio file is included in the npm package.

## Silero VAD

The engine downloads the [Silero voice activity model](https://github.com/snakers4/silero-vad) from the pinned TinyASR tree.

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

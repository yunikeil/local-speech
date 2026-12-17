import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';

const source = await readFile(new URL('../src/worklet.ts', import.meta.url), 'utf8');
const script = transformSync(source, { loader: 'ts', target: 'es2022', format: 'iife' }).code;
const audioSource = await readFile(new URL('../src/audio.ts', import.meta.url), 'utf8');
const audioScript = transformSync(audioSource, { loader: 'ts', target: 'es2022', format: 'cjs' }).code;

function render(sampleRate, channels) {
  const messages = [];
  let Processor;
  class AudioWorkletProcessor {
    port = {
      postMessage(message, transfer = []) {
        messages.push(structuredClone(message, { transfer }));
      },
    };
  }
  runInNewContext(script, {
    sampleRate,
    AudioWorkletProcessor,
    registerProcessor(_name, definition) {
      Processor = definition;
    },
  });
  const processor = new Processor();
  for (let frame = 0; frame < channels[0].length; frame += 128) {
    processor.process([channels.map(channel => channel.subarray(frame, frame + 128))]);
  }
  processor.port.onmessage({ data: { type: 'stop' } });
  const messageCount = messages.length;
  assert.equal(processor.process([channels]), false);
  assert.equal(messages.length, messageCount);
  assert.deepEqual(messages.pop(), { type: 'stopped' });
  return messages.map(message => message.samples);
}

test('capture averages channels and emits the final partial chunk before acknowledging stop', () => {
  const frames = 44_287;
  const chunks = render(44_100, [new Float32Array(frames).fill(0.75), new Float32Array(frames).fill(-0.25)]);
  const expectedFrames = Math.ceil(frames * 16_000 / 44_100);
  assert.ok(chunks.slice(0, -1).every(chunk => chunk.length === 640));
  assert.equal(chunks.at(-1).length, expectedFrames % 640);
  assert.equal(chunks.reduce((count, chunk) => count + chunk.length, 0), expectedFrames);
  assert.ok(Math.abs(chunks[1][10] - 0.25) < 1e-6);
});

test('capture preserves the speech band and attenuates frequencies above the output Nyquist limit', () => {
  function amplitude(frequency) {
    const rate = 48_000;
    const tone = Float32Array.from({ length: rate / 4 }, (_, n) => Math.sin(2 * Math.PI * frequency * n / rate));
    const samples = render(rate, [tone])[2];
    return Math.sqrt(samples.reduce((sum, sample) => sum + sample ** 2, 0) / samples.length);
  }
  assert.ok(Math.abs(amplitude(1_000) - Math.SQRT1_2) < 0.01);
  assert.ok(amplitude(12_000) < 0.001);
});

test('capture starts permission and activation immediately and releases a late grant after abort', async () => {
  let resumed = false;
  let closed = false;
  let stopped = false;
  let grantPermission;
  class AudioContext extends EventTarget {
    audioWorklet = { addModule: async () => {} };

    async resume() {
      resumed = true;
    }

    async close() {
      closed = true;
    }
  }

  const module = { exports: {} };
  runInNewContext(audioScript, {
    module,
    require: () => '',
    AudioContext,
    AudioWorkletNode: class {},
    Blob,
    URL,
    navigator: {
      mediaDevices: {
        getUserMedia: () => new Promise(resolve => { grantPermission = resolve; }),
      },
    },
  });
  const controller = new AbortController();
  const capture = module.exports.capture(undefined, assert.fail, assert.fail, controller.signal);
  assert.ok(resumed);
  assert.equal(typeof grantPermission, 'function');
  controller.abort();
  await assert.rejects(capture, { name: 'AbortError' });
  assert.ok(closed);
  grantPermission({ getTracks: () => [{ stop: () => { stopped = true; } }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(stopped);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { ReplayBuffer, removeReplay } from '../src/replay.ts';

const RATE = 16_000;
const block = 5 * RATE;

function storage(t) {
  const records = new Map();
  const handle = {
    write(bytes, {at}) { records.set(at, bytes.slice()); return bytes.length; },
    read(bytes, {at}) { bytes.set(records.get(at)); return bytes.length; },
    close: t.mock.fn()
  };
  const root = {
    getFileHandle: t.mock.fn(async () => ({createSyncAccessHandle: async () => handle})),
    removeEntry: t.mock.fn(async () => records.clear())
  };
  const previous = Object.getOwnPropertyDescriptor(navigator, 'storage');
  Object.defineProperty(navigator, 'storage', {configurable:true, value:{getDirectory:async () => root}});
  t.after(() => previous ? Object.defineProperty(navigator, 'storage', previous) : delete navigator.storage);
  return {handle, records, root};
}

test('short replay stays in memory and owns copies of audio frames', async t => {
  const {root} = storage(t);
  const replay = new ReplayBuffer(crypto.randomUUID());
  const input = new Float32Array(30 * RATE).fill(0.125);
  await replay.append(input);
  input.fill(0);
  const chunks = await Array.fromAsync(replay.chunks());
  assert.equal(chunks.length, 6);
  assert(chunks.every(chunk => chunk.length === block && chunk.every(n => n === 0.125)));
  await replay.clear();
  assert.deepEqual(await Array.fromAsync(replay.chunks()), []);
  assert.equal(root.getFileHandle.mock.callCount(), 0);
});

test('long replay preserves all samples in order with encrypted disk blocks and a partial tail', async t => {
  const {root, records, handle} = storage(t);
  const id = crypto.randomUUID();
  const replay = new ReplayBuffer(id);
  const input = Float32Array.from({length: 8 * block + 123}, (_, i) => (i % 997) / 997);
  for (let i = 0; i < input.length; i += 3671) await replay.append(input.subarray(i, i + 3671));
  assert.equal(records.size, 8);
  assert.equal(replay.samples, input.length);
  assert.notDeepEqual(records.get(0).subarray(0, 64), new Uint8Array(input.buffer, 0, 64));
  let i = 0;
  for await (const samples of replay.chunks()) {
    assert(samples.length <= block);
    assert.deepEqual(samples, input.subarray(i, i + samples.length));
    i += samples.length;
  }
  assert.equal(i, input.length);
  await replay.clear();
  assert.equal(replay.samples, 0);
  await replay.clear();
  assert.equal(handle.close.mock.callCount(), 1);
  assert.equal(root.removeEntry.mock.calls[0].arguments[0], 'local-speech-replay-' + id);
  assert.equal(records.size, 0);
});

test('an incomplete disk write releases the file and discards the partial replay', async t => {
  const {handle, records} = storage(t);
  const replay = new ReplayBuffer(crypto.randomUUID());
  handle.write = () => 0;
  await assert.rejects(replay.append(new Float32Array(31 * RATE)), /write/);
  assert.equal(handle.close.mock.callCount(), 1);
  assert.equal(records.size, 0);
  assert.deepEqual(await Array.fromAsync(replay.chunks()), []);
});

test('missing OPFS allows two minutes of replay and refuses unbounded growth', async () => {
  const replay = new ReplayBuffer(crypto.randomUUID());
  await replay.append(new Float32Array(120 * RATE));
  assert.equal((await Array.fromAsync(replay.chunks())).length, 24);
  await assert.rejects(replay.append(new Float32Array(1)), /unavailable/);
  assert.deepEqual(await Array.fromAsync(replay.chunks()), []);
  await removeReplay('missing');
});

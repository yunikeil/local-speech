import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {transformSync} from 'esbuild';
import {readWave} from '../src/wav.ts';

const source = await readFile(new URL('../src/audio.ts', import.meta.url), 'utf8');
const script = transformSync(source, {loader:'ts', format:'cjs'}).code;

function decoder(decodeAudioData) {
  const module = {exports:{}};
  runInNewContext(script, {
    module, require: () => ({readWave}),
    OfflineAudioContext: class { decodeAudioData = decodeAudioData; }
  });
  return module.exports.decodeChunks;
}

function stereo(rate, frames) {
  const bytes = Buffer.alloc(54 + frames * 4);
  bytes.write('RIFF');
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEJUNK', 8);
  bytes.writeUInt32LE(1, 16); // Odd metadata with a pad byte.
  bytes.write('fmt ', 22);
  bytes.writeUInt32LE(16, 26);
  bytes.writeUInt16LE(1, 30);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt32LE(rate, 34);
  bytes.writeUInt32LE(rate * 4, 38);
  bytes.writeUInt16LE(4, 42);
  bytes.writeUInt16LE(16, 44);
  bytes.write('data', 46);
  bytes.writeUInt32LE(frames * 4, 50);
  for (let i = 0; i < frames; i++) bytes.writeUInt16LE(i % 65536, 54 + i * 4);
  return bytes;
}

test('WAV windows are bounded, independently transferable and continuous across resampling boundaries', async () => {
  const file = new Blob([stereo(48000, 48000 * 12)]);
  file.arrayBuffer = () => assert.fail('Read the whole file');
  let calls = 0;
  const decode = decoder(async buffer => {
    calls++;
    const bytes = Buffer.from(buffer);
    assert.equal(bytes.readUInt32LE(4), bytes.length - 8);
    assert.equal(bytes.readUInt32LE(40), bytes.length - 44);
    assert(bytes.length <= 44 + 48000 * 7 * 4);
    const length = (bytes.length - 44) / 12;
    return {length, numberOfChannels:2, getChannelData(channel) {
      return Float32Array.from({length}, (_, i) => bytes.readUInt16LE(44 + i * 12 + channel * 2) / 65536);
    }};
  });
  let position = 0;
  for await (const {pcm,total} of decode(file, new AbortController().signal)) {
    assert.equal(total, 192000);
    assert.equal(pcm.length, Math.min(80000, total - position));
    const block = structuredClone(pcm, {transfer:[pcm.buffer]});
    for (const sample of block) assert.equal(sample, ((position++ * 3) % 65536) / 131072);
  }
  assert.equal(position, 192000);
  assert.equal(calls, 3);
});

test('RF64 seeks past 4 GiB using ds64 and produces ordinary RIFF windows', async () => {
  const size = 2 ** 32 + 12000;
  const riff = stereo(16000, 0);
  riff.write('RF64');
  riff.writeUInt32LE(0xffffffff, 4);
  riff.writeUInt32LE(0xffffffff, 50);
  const ds64 = Buffer.alloc(36);
  ds64.write('ds64');
  ds64.writeUInt32LE(28, 4);
  ds64.writeBigUInt64LE(BigInt(size + 82), 8);
  ds64.writeBigUInt64LE(BigInt(size), 16);
  const header = new Blob([riff.subarray(0,12), ds64, riff.subarray(12)]);
  const virtual = {
    size: header.size + size,
    slice(start, end) {
      if (start < header.size) return header.slice(start, end);
      assert.equal(start, this.size - 400);
      assert.equal(end, this.size);
      return new Blob([new Uint8Array(400)]);
    }
  };
  const wave = await readWave(virtual, new AbortController().signal);
  assert.equal(wave.frames, size / 4);
  const tail = Buffer.from(await wave.slice(wave.frames - 100, wave.frames).arrayBuffer());
  assert.equal(tail.toString('ascii', 0, 4), 'RIFF');
  assert.equal(tail.readUInt32LE(40), 400);
});

test('empty, truncated and unaligned WAV data fail before decoding', async () => {
  const decode = decoder(assert.fail);
  const broken = stereo(16000, 12);
  broken.writeUInt32LE(47, 50);
  for (const input of [stereo(16000, 0), stereo(16000, 12).subarray(0, -1), broken]) {
    await assert.rejects(decode(new Blob([input]), new AbortController().signal).next(), /WAV/);
  }
});

test('cancelling after a window stops subsequent reads, including for browser-decoded files', async () => {
  for (const input of [stereo(16000, 160000), Buffer.from('another audio format')]) {
    const controller = new AbortController();
    let calls = 0;
    const decode = decoder(async () => {
      calls++;
      return {numberOfChannels:1, getChannelData: () => new Float32Array(160000)};
    });
    const chunks = decode(new Blob([input]), controller.signal);
    const {value} = await chunks.next();
    assert.equal(value.total, 160000);
    assert.equal(value.pcm.buffer.byteLength, 80000 * 4);
    controller.abort();
    await assert.rejects(chunks.next(), {name:'AbortError'});
    assert.equal(calls, 1);
  }
});

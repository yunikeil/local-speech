import assert from 'node:assert/strict';
import test from 'node:test';
import {readMp3} from '../src/mp3.ts';

// Synthetic Layer III frame headers with numbered payloads for seek tests.
function frames(count, variable = false) {
  return Array.from({length:count}, (_, index) => {
    const high = variable && index % 3;
    const pad = index & 1;
    const frame = Buffer.alloc(Math.floor(144000 * (high ? 192 : 128) / 44100) + pad);
    frame.set([255, 251, (high ? 0xb0 : 0x90) + pad * 2, 0]);
    frame.writeUInt32BE(index, 4);
    return frame;
  });
}

for (const variable of [false,true]) {
  test((variable ? 'VBR' : 'CBR') + ' MP3 seek windows preserve every sample and skip ID3 tags', async () => {
    const id3 = Buffer.alloc(140);
    id3.set([73,68,51,4,0,0,0,0,1,2]);
    const tag = Buffer.alloc(128);
    tag.write('TAG');
    const file = new Blob([id3, ...frames(1100, variable), tag]);
    const slice = file.slice.bind(file);
    file.slice = (a,b) => {
      assert(b - a <= 262144);
      return slice(a,b);
    };
    const mp3 = await readMp3(file, new AbortController().signal);
    assert.equal(mp3.total, Math.floor(1100 * 1152 * 16000 / 44100));
    let position = 0;
    for (const window of mp3.windows()) {
      const start = new DataView(await window.file.slice(4,8).arrayBuffer()).getUint32(0);
      assert.equal(start * 1152 * 16000 / 44100 + window.skip, position);
      assert(window.length > 0 && window.length <= 80000);
      if (position) assert(window.skip >= 16000);
      position += window.length;
    }
    assert.equal(position, mp3.total);
  });
}

test('MP3 strips the Xing frame and applies encoder delay and padding only once', async () => {
  const data = frames(500);
  data[0].write('Xing', 36);
  data[0].write('LAME', 44);
  data[0].set([0x24,0x06,0x36], 65);
  const mp3 = await readMp3(new Blob(data), new AbortController().signal);
  assert.equal(mp3.total, Math.floor((499 * 1152 - 576 - 1590) * 16000 / 44100));
  assert.equal(mp3.windows().next().value.skip, Math.round((576 + 529) * 16000 / 44100));
});

test('unsupported and broken frame sequences fall back before decoding, abort cancels the scan', async () => {
  const file = new Blob(frames(500));
  const signal = new AbortController().signal;
  assert.equal(await readMp3(file.slice(0, -1), signal), undefined);
  assert.equal(await readMp3(new Blob(['other format']), signal), undefined);
  await assert.rejects(readMp3(file, AbortSignal.abort()), {name:'AbortError'});
});

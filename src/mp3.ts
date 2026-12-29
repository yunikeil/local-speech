const mpeg1 = [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320];
const mpeg2 = [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160];

// Index sparse seek points, never compressed audio. Validate the entire frame
// chain before yielding, so unrecognized containers can use normal Web Audio.
export async function readMp3(file: Blob, signal: AbortSignal) {
  async function read(from: number, size: number) {
    signal.throwIfAborted();
    const bytes = await file.slice(from, from + size).arrayBuffer();
    signal.throwIfAborted();
    return new Uint8Array(bytes);
  }
  const head = await read(0, 10);
  let pos = 0;
  if (String.fromCharCode(...head.subarray(0,3)) === 'ID3') {
    if (head.subarray(6).some(b => b > 127)) return;
    pos = 10 + head.subarray(6).reduce((size,b) => size * 128 + b, 0);
    if (head[3] === 4 && (head[5] & 16)) pos += 10;
  } else if (head[0] !== 255) return;

  let base = pos, data = await read(pos, 262144);
  const version = (data[1] >> 3) & 3;
  const index = (data[2] >> 2) & 3;
  if (version === 1 || index === 3) return;
  const rate = [44100,48000,32000][index] / (version === 3 ? 1 : version === 2 ? 2 : 4);
  const samples = version === 3 ? 1152 : 576;
  // 49 frames at 44.1 kHz and its submultiples give an integral number of
  // output samples. Align every restart to that same resampling phase.
  const step = index === 0 ? 49 : Math.ceil(rate / samples);
  const span = step * samples * 16000 / rate;
  const offsets: number[] = [];
  let frames = 0, delay = 0, padding = 0;
  while (pos < file.size) {
    if (pos + 4 > base + data.length) {
      base = pos;
      data = await read(pos, 262144);
    }
    const i = pos - base;
    if (file.size - pos === 128 && String.fromCharCode(...data.subarray(i,i+3)) === 'TAG') break;
    const a = data[i+1], b = data[i+2];
    if (data[i] !== 255 || (a & 0xfe) !== (0xe2 | version << 3) || ((b >> 2) & 3) !== index) return;
    const kbps = (version === 3 ? mpeg1 : mpeg2)[b >> 4];
    if (!kbps) return;
    const length = Math.floor(samples * 125 * kbps / rate) + ((b >> 1) & 1);
    if (pos + length > file.size) return;
    if (!frames && !i) {
      // Discard the Xing/Info metadata frame and apply gapless trimming just
      // once, rather than asking each decode window to trim independently.
      const mono = data[3] >> 6 === 3;
      const x = 4 + (version === 3 ? mono ? 17 : 32 : mono ? 9 : 17);
      const tag = String.fromCharCode(...data.subarray(x,x+4));
      if (tag === 'Xing' || tag === 'Info') {
        const flags = data[x+7];
        const p = x + 8 + [4,4,100,4].reduce((n,k,j) => n + (flags & (1<<j) ? k : 0), 0);
        if (p + 24 <= length && /^(LAME|Lavc|Lavf)/.test(String.fromCharCode(...data.subarray(p,p+4)))) {
          delay = (data[p+21] << 4) + (data[p+22] >> 4) + 529;
          padding = Math.max(0, ((data[p+22] & 15) << 8) + data[p+23] - 529);
        }
        pos += length;
        continue;
      }
    }
    if (frames % step === 0) offsets.push(pos);
    frames++;
    pos += length;
  }
  if (frames < 3 * step) return;
  offsets.push(pos);
  const trim = Math.round(delay * 16000 / rate);
  const total = Math.floor((frames * samples - delay - padding) * 16000 / rate);
  const stride = Math.floor(80000 / span);
  function* windows() {
    // Prime the MP3 bit reservoir and synthesis filters with a preceding
    // group. Keep a following group for the native resampler's lookahead.
    for (let i = 0; i * span < total + trim; i += stride) {
      const first = Math.max(0, i - 1);
      const last = Math.min(offsets.length - 1, i + stride + 1);
      const start = Math.max(trim, i * span);
      const length = Math.min(total + trim, (i + stride) * span) - start;
      yield {file:file.slice(offsets[first], offsets[last]), skip:start - first * span, length};
    }
  }
  return {total, windows};
}

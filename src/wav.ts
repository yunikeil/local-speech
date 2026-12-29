function uint32(value: number) {
  const field = new DataView(new ArrayBuffer(4));
  field.setUint32(0, value, true);
  return field;
}

// RIFF chunks are word-aligned. Skip metadata by offset, even when it is larger
// than the audio itself.
export async function readWave(file: Blob, signal: AbortSignal) {
  async function read(offset: number, length: number) {
    signal.throwIfAborted();
    const bytes = await file.slice(offset, offset + length).arrayBuffer();
    signal.throwIfAborted();
    return new DataView(bytes);
  }
  const tag = (view: DataView, offset = 0) =>
    String.fromCharCode(...new Uint8Array(view.buffer, offset, 4));
  if (file.size < 12) return;
  const riff = await read(0, 12);
  const large = tag(riff) === 'RF64';
  if ((!large && tag(riff) !== 'RIFF') || tag(riff, 8) !== 'WAVE') return;

  let format: DataView<ArrayBuffer> | undefined;
  let dataSize: number | undefined;
  let offset = 12;
  while (offset + 8 <= file.size) {
    const chunk = await read(offset, 8);
    let size = chunk.getUint32(4, true);
    offset += 8;
    // RF64 uses an explicit 64-bit length. Writers streaming ordinary RIFF
    // to a pipe can leave a placeholder for audio running to end-of-file.
    if (tag(chunk) === 'data' && size === 0xffffffff) {
      if (large && dataSize === undefined) throw new Error('Missing RF64 length');
      size = dataSize ?? file.size - offset;
    }
    if (size > file.size - offset) throw new Error('Truncated WAV chunk');
    if (large && tag(chunk) === 'ds64' && size >= 28) {
      dataSize = Number((await read(offset, 16)).getBigUint64(8, true));
    }
    if (tag(chunk) === 'fmt ') {
      if (size < 16) throw new Error('Invalid WAV format');
      if (size > 40) return;
      format = await read(offset, size);
    }
    if (tag(chunk) === 'data') {
      if (!format || !size) throw new Error('Missing WAV format or audio data');
      const codec = format.getUint16(0, true);
      const type = codec === 0xfffe && format.byteLength === 40 ? format.getUint32(24, true) : codec;
      if (type !== 1 && type !== 3) return; // Delegate compressed WAVE to the browser.
      const channels = format.getUint16(2, true);
      const rate = format.getUint32(4, true);
      const stride = format.getUint16(12, true);
      const bits = format.getUint16(14, true);
      if (!channels || channels > 32 || !rate || rate > 384000 || !stride ||
          stride !== channels * Math.ceil(bits / 8) || bits > 64 || size % stride)
        throw new Error('Invalid WAV sample layout');

      // Re-create a minimal WAV header so Web Audio handles all PCM widths,
      // channel layouts and sample-rate conversion just like a whole-file decode.
      const fmt = new Blob(['WAVEfmt ', uint32(format.byteLength), format,
        new Uint8Array(format.byteLength & 1), 'data']);
      const frames = size / stride;
      function slice(start: number, end: number) {
        const length = (end - start) * stride;
        const pad = new Uint8Array(length & 1);
        const audio = file.slice(offset + start * stride, offset + end * stride);
        const riffSize = fmt.size + 4 + length + pad.length;
        return new Blob(['RIFF', uint32(riffSize), fmt, uint32(length), audio, pad], {type:'audio/wav'});
      }
      return {rate, frames, slice};
    }
    offset += size + (size & 1);
  }
  throw new Error('Missing WAV audio data');
}

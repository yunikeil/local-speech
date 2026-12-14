declare const sampleRate: number;
declare abstract class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;

const outputRate = 16_000;
const chunkSize = 640;
const phases = 128;

class SpeechCaptureProcessor extends AudioWorkletProcessor {
  private readonly ratio = sampleRate / outputRate;
  private readonly radius = Math.ceil(24 * Math.max(1, this.ratio));
  private readonly history = new Float32Array(this.radius * 2 + 1);
  private readonly filters = this.ratio === 1 ? undefined : this.makeFilters();
  private inputFrames = 0;
  private outputFrames = 0;
  private chunk = new Float32Array(chunkSize);
  private chunkLength = 0;
  private stopped = false;

  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent<{ type: string }>) => {
      if (event.data.type === 'stop' && !this.stopped) {
        this.stopped = true;
        this.drain(true);
        this.sendChunk();
        this.port.postMessage({ type: 'stopped' });
      }
    };
  }

  process(inputs: Float32Array[][]): boolean {
    if (this.stopped) return false;
    const channels = inputs[0];
    if (!channels?.length) return true;

    for (let frame = 0; frame < channels[0].length; frame++) {
      let sum = 0;
      for (const channel of channels) sum += channel[frame];
      const sample = sum / channels.length;
      if (this.filters) {
        this.history[this.inputFrames % this.history.length] = sample;
        this.inputFrames++;
        this.drain(false);
      } else {
        this.append(sample);
      }
    }
    return true;
  }

  private makeFilters(): Float32Array[] {
    // Quantized fractional-delay low-pass filters keep energy above the new
    // Nyquist frequency from folding into the speech band when downsampling.
    const cutoff = 0.9 * Math.min(1, 1 / this.ratio);
    const taps = this.radius * 2;
    return Array.from({ length: phases }, (_, phase) => {
      const weights = new Float32Array(taps);
      let total = 0;
      for (let tap = 0; tap < taps; tap++) {
        const distance = tap - this.radius + 1 - phase / phases;
        const angle = Math.PI * distance / this.radius;
        const window = 0.42 + 0.5 * Math.cos(angle) + 0.08 * Math.cos(2 * angle);
        const sinc = distance === 0 ? cutoff : Math.sin(Math.PI * cutoff * distance) / (Math.PI * distance);
        const weight = window * sinc;
        weights[tap] = weight;
        total += weight;
      }
      for (let tap = 0; tap < taps; tap++) weights[tap] /= total;
      return weights;
    });
  }

  private drain(flush: boolean): void {
    if (!this.filters) return;
    const end = flush ? Math.ceil(this.inputFrames * outputRate / sampleRate) : Infinity;
    while (this.outputFrames < end) {
      const position = this.outputFrames * sampleRate / outputRate;
      const center = Math.floor(position);
      if (!flush && center + this.radius >= this.inputFrames) return;

      const weights = this.filters[Math.floor((position - center) * phases)];
      const first = center - this.radius + 1;
      const start = Math.max(0, -first);
      const stop = Math.min(weights.length, this.inputFrames - first);
      let sample = 0;
      for (let tap = start; tap < stop; tap++) {
        sample += this.history[(first + tap) % this.history.length] * weights[tap];
      }
      this.append(sample);
      this.outputFrames++;
    }
  }

  private append(sample: number): void {
    this.chunk[this.chunkLength++] = sample;
    if (this.chunkLength === chunkSize) this.sendChunk();
  }

  private sendChunk(): void {
    if (!this.chunkLength) return;
    const samples = this.chunkLength === chunkSize ? this.chunk : this.chunk.slice(0, this.chunkLength);
    this.port.postMessage({ type: 'chunk', samples }, [samples.buffer]);
    this.chunk = new Float32Array(chunkSize);
    this.chunkLength = 0;
  }
}

registerProcessor('local-speech-capture', SpeechCaptureProcessor);

export {};

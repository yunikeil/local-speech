import workletSource from './worklet.ts?inline';

const sampleRate = 16_000;
const drainTimeoutMs = 3_000;

type WorkletMessage = { type: 'chunk'; samples: Float32Array } | { type: 'stopped' };

function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  let onAbort: () => void;
  const canceled = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
  return Promise.race([operation, canceled]).finally(() => signal.removeEventListener('abort', onAbort));
}

export async function decodeAudio(file: Blob, signal: AbortSignal): Promise<Float32Array> {
  signal.throwIfAborted();
  if (typeof OfflineAudioContext === 'undefined') {
    throw new DOMException('Audio decoding requires OfflineAudioContext.', 'NotSupportedError');
  }

  const bytes = await abortable(file.arrayBuffer(), signal);
  signal.throwIfAborted();
  const context = new OfflineAudioContext(1, 1, sampleRate);
  const audio = await abortable(context.decodeAudioData(bytes), signal);
  signal.throwIfAborted();
  if (audio.numberOfChannels === 1) return audio.getChannelData(0);

  const mono = new Float32Array(audio.length);
  const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
  for (let frame = 0; frame < mono.length; frame++) {
    let sum = 0;
    for (const channel of channels) sum += channel[frame];
    mono[frame] = sum / channels.length;
  }
  return mono;
}

async function loadWorklet(context: AudioContext): Promise<void> {
  const url = URL.createObjectURL(new Blob([workletSource], { type: 'text/javascript' }));
  try {
    await context.audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function stopTracks(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

export async function capture(
  stream: MediaStream | undefined,
  onChunk: (samples: Float32Array) => void,
  onError: (error: Error) => void,
  signal: AbortSignal,
): Promise<{ stop(): Promise<void> }> {
  signal.throwIfAborted();
  if (typeof AudioContext === 'undefined' || typeof AudioWorkletNode === 'undefined') {
    throw new DOMException('Microphone capture requires AudioWorklet in a secure context.', 'NotSupportedError');
  }
  if (!stream && !globalThis.navigator?.mediaDevices?.getUserMedia) {
    throw new DOMException('Microphone access requires getUserMedia in a secure context.', 'NotSupportedError');
  }

  const context = new AudioContext();
  let ownedStream: MediaStream | undefined;
  let inputTrack: MediaStreamTrack | undefined;
  let source: MediaStreamAudioSourceNode | undefined;
  let node: AudioWorkletNode | undefined;
  let closed = false;
  let release: Promise<void> | undefined;
  let stopping: Promise<void> | undefined;
  let drain: { resolve: () => void; reject: (reason: unknown) => void } | undefined;

  function cleanup(): Promise<void> {
    if (release) return release;
    closed = true;
    signal.removeEventListener('abort', onAbort);
    context.removeEventListener('statechange', onContextState);
    inputTrack?.removeEventListener('ended', onTrackEnded);
    source?.disconnect();
    if (node) {
      node.port.onmessage = null;
      node.port.close();
      node.onprocessorerror = null;
      node.disconnect();
    }
    if (ownedStream) stopTracks(ownedStream);
    release = context.state === 'closed' ? Promise.resolve() : context.close().catch(() => undefined);
    return release;
  }

  function fail(error: Error): void {
    if (closed) return;
    const pending = drain;
    void cleanup();
    if (pending) pending.reject(error);
    else onError(error);
  }

  function onAbort(): void {
    drain?.reject(signal.reason);
    void cleanup();
  }

  function onContextState(): void {
    if (context.state === 'closed') {
      fail(new DOMException('The microphone audio context closed.', 'NotReadableError'));
    }
  }

  function onTrackEnded(): void {
    if (!stopping) fail(new DOMException('The microphone track ended.', 'NotReadableError'));
  }

  async function getStream(): Promise<MediaStream> {
    if (stream) return stream;
    const microphone = await navigator.mediaDevices.getUserMedia({ audio: true });
    // Permission prompts cannot be canceled. Release a stream granted after cleanup.
    if (closed) stopTracks(microphone);
    else ownedStream = microphone;
    return microphone;
  }

  async function stopAndDrain(processor: AudioWorkletNode): Promise<void> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        drain = { resolve, reject };
        timeout = setTimeout(() => reject(new DOMException('The microphone worklet did not finish.', 'TimeoutError')), drainTimeoutMs);
        processor.port.postMessage({ type: 'stop' });
      });
    } finally {
      clearTimeout(timeout);
      drain = undefined;
      await cleanup();
    }
  }

  signal.addEventListener('abort', onAbort, { once: true });
  try {
    // Both resume and permission request start in the caller's activation task.
    const [activeStream] = await abortable(Promise.all([getStream(), context.resume(), loadWorklet(context)]), signal);
    signal.throwIfAborted();
    inputTrack = activeStream.getAudioTracks().find(track => track.readyState === 'live');
    if (!inputTrack) {
      throw new DOMException('The stream has no live audio track.', 'NotFoundError');
    }

    source = context.createMediaStreamSource(new MediaStream([inputTrack]));
    const processor = new AudioWorkletNode(context, 'local-speech-capture', { outputChannelCount: [1] });
    node = processor;
    node.port.onmessage = (event: MessageEvent<WorkletMessage>) => {
      if (closed) return;
      const message = event.data;
      if (message.type === 'stopped') {
        drain?.resolve();
      } else if (inputTrack?.readyState === 'ended' && !stopping) {
        onTrackEnded();
      } else {
        try {
          onChunk(message.samples);
        } catch (error) {
          fail(error instanceof Error ? error : new Error(String(error)));
        }
      }
    };
    node.onprocessorerror = () => fail(new DOMException('Microphone audio processing failed.', 'NotReadableError'));
    inputTrack.addEventListener('ended', onTrackEnded);
    context.addEventListener('statechange', onContextState);
    source.connect(node);
    // Keep the worklet in the render graph. Its output channels are silent.
    node.connect(context.destination);

    return {
      stop() {
        stopping ??= closed ? cleanup() : stopAndDrain(processor);
        return stopping;
      },
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

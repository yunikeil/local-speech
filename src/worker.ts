import type { Engine, Request } from './engine.js';
import { TinyASR } from './tinyasr.js';
import { SpeechError } from './types.js';

let engine: Engine;
let queue = Promise.resolve();
let failed = false;

async function* readChunks(port: MessagePort) {
  for (;;) {
    const pcm = await new Promise<Float32Array | null>(resolve => {
      port.onmessage = event => resolve(event.data);
    });
    if (!pcm) return;
    yield pcm;
    port.postMessage('next');
  }
}

async function execute(request: Request) {
  switch (request.op) {
    case 'prepare':
      engine = new TinyASR(request.options, (event, data) => postMessage({event, data}));
      return engine.prepare();
    case 'start': return engine.start(request.replayId, request.languageThreshold);
    case 'push': return engine.push(request.pcm);
    case 'finish': return engine.finish();
    case 'file':
      try { return await engine.file(readChunks(request.port), request.total, request.detectOnly); }
      finally { request.port.close(); }
  }
}

// Serialize frames across asynchronous model fetches and the final drain.
self.onmessage = ({data}: MessageEvent<Request & {id: number}>) => {
  queue = queue.then(async () => {
    if (failed) return;
    try {
      const value = await execute(data);
      if (data.id) postMessage({id: data.id, value});
    } catch (error) {
      failed = true;
      postMessage({code: error instanceof SpeechError ? error.code : 'ENGINE', message: (error as Error).message});
    }
  });
};

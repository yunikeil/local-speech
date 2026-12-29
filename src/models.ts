import manifest from './manifest.json';
import { catalog, revision, upstream } from './catalog.js';
import { SpeechError, type Progress } from './types.js';

const cacheName = 'local-speech-' + revision;

export function modelDirectory(base?: string | URL): string {
  try {
    const url = new URL(base || upstream, globalThis.document?.baseURI);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error();
    if (!url.pathname.endsWith('/')) url.pathname += '/';
    return url.href;
  } catch { throw new SpeechError('OPTIONS', 'Expected an HTTP(S) model directory'); }
}

/** List the compressed files stored for this model directory without reading their bodies. */
export async function listCachedModels(modelBaseUrl?: string | URL) {
  const base = modelDirectory(modelBaseUrl);
  if (!globalThis.caches) throw new SpeechError('UNSUPPORTED', 'Cache storage unavailable');
  if (!await caches.has(cacheName)) return [];
  const store = await caches.open(cacheName);
  const urls = new Set((await store.keys()).map(request => request.url));
  return Object.entries(manifest)
    .filter(([file]) => urls.has(new URL(file, base).href))
    .map(([file, {size}]) => ({
      file, size, languages: Object.keys(catalog).filter(code => catalog[code][0] === file)
    }));
}

async function withModelLock<T>(url: string, operation: () => Promise<T>): Promise<T> {
  return globalThis.navigator?.locks
    ? navigator.locks.request(cacheName + ':' + url, operation)
    : operation();
}

/** Delete one pack or all known models for this directory and revision. */
export async function deleteCachedModels(modelBaseUrl?: string | URL, file?: string): Promise<void> {
  const base = modelDirectory(modelBaseUrl);
  if (file !== undefined && (typeof file !== 'string' || !Object.hasOwn(manifest, file)))
    throw new SpeechError('OPTIONS', 'Unknown model file');
  if (!globalThis.caches) throw new SpeechError('UNSUPPORTED', 'Cache storage unavailable');
  if (!await caches.has(cacheName)) return;
  const store = await caches.open(cacheName);
  const files = file === undefined ? Object.keys(manifest) : [file];
  await Promise.all(files.map(name => {
    const url = new URL(name, base).href;
    return withModelLock(url, () => store.delete(url));
  }));
}

export async function inflate(data: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

async function unpack(data: Uint8Array<ArrayBuffer>, file: string): Promise<ArrayBuffer> {
  const info = manifest[file as keyof typeof manifest];
  if (data.length !== info.size) throw new Error('Expected the original gzip file. Check Content-Encoding.');
  // Match the Git blob ID from the pinned TinyASR tree, also on cache hits.
  const header = new TextEncoder().encode('blob ' + data.length + '\0');
  const bytes = new Uint8Array(header.length + data.length);
  bytes.set(header);
  bytes.set(data, header.length);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', bytes));
  if (Array.from(digest, v => v.toString(16).padStart(2, '0')).join('') !== info.sha)
    throw new Error('Unexpected model revision or corrupt download');
  return inflate(data);
}

export class Models {
  constructor(private base: string, private cache: boolean, private progress: (p: Progress) => void) {}

  async read(file: string): Promise<ArrayBuffer> {
    const url = new URL(file, this.base).href;
    // Concurrent workers may need the same file before the first cache write finishes.
    if (this.cache) return withModelLock(url, () => this.readFile(file, url));
    return this.readFile(file, url);
  }

  private async readFile(file: string, url: string): Promise<ArrayBuffer> {
    const total = manifest[file as keyof typeof manifest].size;
    const report = (loaded: number, cached = false) =>
      this.progress({file, loaded, total, cached, percent: Math.min(100, loaded / total * 100)});
    let store: Cache | undefined;
    if (this.cache) {
      try {
        store = await caches.open(cacheName);
        const hit = await store.match(url);
        if (hit) {
          const model = await unpack(new Uint8Array(await hit.arrayBuffer()), file);
          report(total, true);
          return model;
        }
      } catch { await store?.delete(url).catch(() => false); }
    }
    try {
      report(0);
      const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: this.cache ? 'default' : 'no-store' });
      if (!response.ok || !response.body) throw new Error('HTTP ' + response.status);
      const reader = response.body.getReader();
      const bytes = new Uint8Array(total);
      let offset = 0, last = 0;
      for (;;) {
        const {done, value} = await reader.read();
        if (done) break;
        if (offset + value.length > total) {
          await reader.cancel();
          throw new Error('Oversized model. Serve .gz as raw bytes');
        }
        bytes.set(value, offset);
        offset += value.length;
        if (performance.now() - last >= 80) { report(offset); last = performance.now(); }
      }
      const result = await unpack(bytes.subarray(0, offset), file);
      if (store) await store.put(url, new Response(bytes)).catch(() => undefined);
      report(total);
      return result;
    } catch (error) {
      throw new SpeechError('MODEL', file + ': ' + (error as Error).message, error);
    }
  }
}

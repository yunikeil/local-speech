import manifest from './manifest.json';
import { catalog, repository, resolveLanguage, upstream } from './catalog.js';
import { SpeechError, type Progress } from './types.js';

const cacheName = 'local-speech-models-v1';

// Only the download URL includes the Hub commit. Custom directories stay isolated.
function cacheKey(file: string, base: string): string {
  const url = new URL(file, base === upstream ? repository + 'models/' : base);
  url.searchParams.set('sha256', manifest[file as keyof typeof manifest].sha256);
  return url.href;
}

export function modelDirectory(base?: string | URL): string {
  try {
    const url = new URL(base || upstream, globalThis.document?.baseURI);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error();
    if (!url.pathname.endsWith('/')) url.pathname += '/';
    return url.href;
  } catch { throw new SpeechError('OPTIONS', 'Expected an HTTP(S) model directory'); }
}

export interface ModelInfo {
  /** Stable pack ID or support model name, for example 'en-ru-uk' or 'tinylid'. */
  id: string;
  file: string;
  /** Compressed bytes. */
  size: number;
  /** Language codes sharing this file. Empty for support models. */
  languages: string[];
  /** Present in the selected directory's cache at the time of list(). */
  cached: boolean;
}

export interface ModelOptions {
  modelBaseUrl?: string | URL;
}

export interface DownloadOptions extends ModelOptions {
  /** Overall progress in compressed bytes. Cached files count as complete. */
  onProgress?: (progress: Progress) => void;
  signal?: AbortSignal;
}

type Selection = string | readonly string[];
type Pack = Omit<ModelInfo, 'cached'>;

export const supportFiles = {
  'silero-vad': 'silero_vad.onnx.gz',
  tinylid: 'tinylid.bin.gz',
  tinypar: 'tinypar.tpar.gz'
} as const;

// Only expose packs used by the recognizer. Several codes can share one file.
function packs(): Pack[] {
  const files = new Map<string, Pack>();
  for (const [id, file] of Object.entries(supportFiles)) {
    files.set(file, {id, file, size: manifest[file].size, languages: []});
  }
  for (const [code, [file]] of Object.entries(catalog)) {
    if (!files.has(file)) {
      const id = file.replace(/\.tzf\.gz$/, '');
      const {size} = manifest[file as keyof typeof manifest];
      files.set(file, {id, file, size, languages: []});
    }
    files.get(file)!.languages.push(code);
  }
  return [...files.values()];
}

function select(names: Selection): Pack[] {
  const available = packs();
  const selected = new Set<Pack>();
  for (const name of Array.isArray(names) ? names : [names]) {
    const code = typeof name === 'string' ? resolveLanguage(name) : undefined;
    const model = available.find(m => m.id === name || m.file === name || (code && m.languages.includes(code)));
    if (!model) throw new SpeechError('OPTIONS', 'Unknown model. Use a language code or an ID from models.list().');
    selected.add(model);
  }
  return [...selected];
}

async function openCache(): Promise<Cache> {
  try {
    return await caches.open(cacheName);
  } catch (error) {
    throw new SpeechError('UNSUPPORTED', 'Cache storage unavailable', error);
  }
}

async function list({modelBaseUrl}: ModelOptions = {}): Promise<ModelInfo[]> {
  const base = modelDirectory(modelBaseUrl);
  // The catalog stays usable even when the browser blocks storage.
  const keys = await openCache().then(store => store.keys()).catch(() => []);
  const urls = new Set(keys.map(request => request.url));
  return packs().map(pack => ({...pack, cached: urls.has(cacheKey(pack.file, base))}));
}

async function download(names: Selection, {modelBaseUrl, onProgress, signal}: DownloadOptions = {}): Promise<void> {
  const selected = select(names);
  const base = modelDirectory(modelBaseUrl);
  const total = selected.reduce((sum, m) => sum + m.size, 0);
  let completed = 0;
  // Limit peak memory to one pack when downloading a long list.
  for (const model of selected) {
    await readBytes(model.file, base, 'required', progress => {
      const loaded = completed + progress.loaded;
      onProgress?.({...progress, loaded, total, percent: loaded / total * 100});
    }, signal);
    completed += model.size;
  }
}

async function removeFiles(files: Pack[], {modelBaseUrl}: ModelOptions = {}): Promise<void> {
  const base = modelDirectory(modelBaseUrl);
  const store = await openCache();
  await Promise.all(files.map(({file}) => {
    const key = cacheKey(file, base);
    return withModelLock(key, () => store.delete(key, {ignoreSearch:true}));
  }));
}

/** Manage compressed models without starting a recognizer or loading WASM. */
export const models = {
  /** All available packs. If storage is unavailable, every cached flag is false. */
  list,
  /** Verify and cache just the selected files, without initializing WASM. */
  download,
  /** Removing a language also removes the pack for all languages sharing its file. */
  async remove(names: Selection, options?: ModelOptions) {
    await removeFiles(select(names), options);
  },
  /** Delete all cached versions of the known files from the selected directory. */
  async clear(options?: ModelOptions) {
    await removeFiles(packs(), options);
  }
};

async function withModelLock<T>(key: string, operation: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  // Deletion covers all hashes, so coordinate writers by file.
  const lock = cacheName + ':' + key.split('?')[0];
  return globalThis.navigator?.locks
    ? navigator.locks.request(lock, {signal}, operation)
    : operation();
}

export async function inflate(data: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

async function verify(data: Uint8Array<ArrayBuffer>, file: string): Promise<void> {
  const info = manifest[file as keyof typeof manifest];
  if (data.length !== info.size) throw new Error('Expected the original gzip file. Check Content-Encoding.');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  if (Array.from(digest, v => v.toString(16).padStart(2, '0')).join('') !== info.sha256)
    throw new Error('Unexpected model revision or corrupt download');
}

type Report = (progress: Progress) => void;

export class ModelLoader {
  constructor(private base: string, private cache: boolean, private progress: Report) {}

  async read(file: string): Promise<ArrayBuffer> {
    const bytes = await readBytes(file, this.base, this.cache ? 'optional' : 'off', this.progress);
    return inflate(bytes);
  }
}

// Explicit downloads must persist. Recognition can still run when storage is blocked.
async function readBytes(file: string, base: string, cache: 'required' | 'optional' | 'off',
                         progress: Report, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  const key = cacheKey(file, base);
  const total = manifest[file as keyof typeof manifest].size;
  const report = (loaded: number, cached = false) =>
    progress({file, loaded, total, cached, percent: loaded / total * 100});

  async function read() {
    let store: Cache | undefined;
    if (cache !== 'off') {
      store = cache === 'required' ? await openCache() : await openCache().catch(() => undefined);
      const hit = await store?.match(key).catch(() => undefined);
      if (hit) {
        const bytes = new Uint8Array(await hit.arrayBuffer());
        const valid = await verify(bytes, file).then(() => true, () => false);
        if (valid) {
          report(total, true);
          return bytes;
        }
        await store?.delete(key).catch(() => false);
      }
    }

    report(0);
    const response = await fetch(new URL(file, base), {
      credentials: 'omit', referrerPolicy: 'no-referrer', cache: cache === 'off' ? 'no-store' : 'default', signal
    });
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
      if (offset < total && performance.now() - last >= 80) {
        report(offset);
        last = performance.now();
      }
    }
    await verify(bytes.subarray(0, offset), file);
    signal?.throwIfAborted();
    if (store) {
      const write = store.put(key, new Response(bytes));
      if (cache === 'required') await write;
      else await write.catch(() => undefined);
    }
    report(total);
    return bytes;
  }

  try {
    return await (cache === 'off' ? read() : withModelLock(key, read, signal));
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof SpeechError) throw error;
    throw new SpeechError('MODEL', file + ': ' + (error as Error).message, error);
  }
}

import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { catalog, resolveLanguage, upstream } from '../src/catalog.ts';
import manifest from '../src/manifest.json' with { type: 'json' };
import { pathToFileURL } from 'node:url';

export async function download(file) {
  if (!Object.hasOwn(manifest, file)) throw new Error('Unknown file');
  const target = new URL('../models/' + file, import.meta.url);
  const hash = data => createHash('sha1').update('blob ' + data.length + '\0').update(data).digest('hex');
  const local = await readFile(target).catch(() => undefined);
  if (local && hash(local) === manifest[file].sha) return local;
  const response = await fetch(upstream + file);
  if (!response.ok) throw new Error(file + ' HTTP ' + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (hash(bytes) !== manifest[file].sha) throw new Error('Unexpected Git blob ID for ' + file);
  await mkdir(new URL('.', target), {recursive:true});
  await writeFile(target, bytes);
  return bytes;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const files = new Set(['silero_vad.onnx.gz', 'tinylid.bin.gz', 'tinypar.tpar.gz']);
  for (const code of args.includes('--all') ? Object.keys(catalog) : args.length ? args : ['en']) {
    const key = resolveLanguage(code);
    if (!key) throw new Error('Unknown language ' + code);
    files.add(catalog[key][0]);
  }
  for (const file of files) {
    const data = await download(file);
    console.log(file, data.length, 'bytes verified');
  }
}

import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { catalog, resolveLanguage, upstream } from '../src/catalog.ts';
import manifest from '../src/manifest.json' with { type: 'json' };
import { pathToFileURL } from 'node:url';

export async function download(file) {
  if (!Object.hasOwn(manifest, file)) throw new Error('Unknown file');
  const target = new URL('../models/' + file, import.meta.url);
  const {size, sha256} = manifest[file];
  const valid = data => data.length === size && createHash('sha256').update(data).digest('hex') === sha256;
  const local = await readFile(target).catch(() => undefined);
  if (local && valid(local)) return local;
  const response = await fetch(upstream + file);
  if (!response.ok) throw new Error(file + ' HTTP ' + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!valid(bytes)) throw new Error('Unexpected size or SHA-256 for ' + file);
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

import { readFile, writeFile } from 'node:fs/promises';
import { catalog } from '../src/catalog.ts';
import manifest from '../src/manifest.json' with { type: 'json' };

const mib = (bytes, digits = 1) => (bytes / 2 ** 20).toFixed(digits);
const rows = Object.entries(catalog).sort(([, a], [, b]) => a[1].localeCompare(b[1], 'en'));
const packs = new Set(rows.map(([, [file]]) => file));
const vad = manifest['silero_vad.onnx.gz'].size;
const lid = manifest['tinylid.bin.gz'].size;
const par = manifest['tinypar.tpar.gz'].size;
const english = manifest[catalog.en[0]].size;

const document = `# Speech languages and model sizes

[Quick start](../README.md) · [Language detection](api.md#languages) · [Offline use](api.md#offline-use)

Choose a code from the table for \`new Speech({ language: 'ru' })\`. The ${rows.length} codes include dialects and writing systems. They share ${packs.size} speech packs. Codes with the same pack ID need only one download.

## First download

Sizes are compressed model files in MiB (1,048,576 bytes). Add the speech pack to the support files you use.

| Support model | When it loads | MiB |
| --- | --- | ---: |
| Silero VAD | Speech detection | ${mib(vad, 2)} |
| TinyLID | Automatic language detection | ${mib(lid, 2)} |
| TinyPar | Paragraph formatting, enabled by default | ${mib(par, 2)} |

With default settings, English, Russian and Ukrainian share a **${mib(english + vad + lid + par)} MiB** first download. Set a fixed language to skip TinyLID or set \`paragraphs: false\` to skip TinyPar. Fixed English with paragraphs enabled needs **${mib(english + vad + par)} MiB**.

## Language codes

Automatic detection chooses one language per recording. Variants can share a detection score. To request a specific writing system, set its code explicitly, for example \`zh-Hant\` for Traditional Chinese.

| Language | Code | Pack ID | Pack MiB |
| --- | --- | --- | ---: |
${rows.map(([code, [file, name]]) =>
  `| ${name} | \`${code}\` | \`${file.replace(/\.tzf\.gz$/, '')}\` | ${mib(manifest[file].size)} |`
).join('\n')}

Use [models.list()](api.md#manage-the-cache) for exact byte sizes and the current cache status.

<!-- Generated from src/catalog.ts and src/manifest.json by npm run docs:languages. -->
`;

const path = new URL('../docs/languages.md', import.meta.url);
if (process.argv.includes('--check')) {
  if ((await readFile(path, 'utf8')).replaceAll('\r\n', '\n') !== document) {
    throw new Error('Language table is outdated. Run npm run docs:languages and commit docs/languages.md.');
  }
} else {
  await writeFile(path, document);
}

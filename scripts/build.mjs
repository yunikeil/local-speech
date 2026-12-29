import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import path from 'node:path';

const options = { bundle: true, minify: true, target: 'es2022', charset: 'utf8' };
const wasm = {
  name: 'wasm',
  setup(b) {
    b.onLoad({filter: /\.wasm$/}, async ({path}) => ({
      contents: gzipSync(await readFile(path), {level: 9}).toString('base64'), loader: 'text'
    }));
  }
};
// Ship one ESM file so a downstream bundler never needs to relocate a worker or WASM asset.
await build({
  ...options, entryPoints: ['src/index.ts'], format: 'esm', outfile: 'dist/index.js',
  banner: {js: '/*! Local Speech | Apache-2.0 | Includes TinyASR under Apache-2.0. See NOTICE. */'},
  plugins: [{
    name: 'inline-workers',
    setup(b) {
      b.onResolve({filter: /\?inline$/}, args => ({
        path: path.resolve(args.resolveDir, args.path.slice(0,-7)), namespace: 'inline'
      }));
      b.onLoad({filter: /.*/, namespace: 'inline'}, async ({path}) => {
        const result = await build({...options, entryPoints:[path], format:'iife', write:false, plugins:[wasm]});
        return {contents:result.outputFiles[0].text, loader:'text'};
      });
    }
  }]
});

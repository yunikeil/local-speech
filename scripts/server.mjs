import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { download } from './models.mjs';

const mime = {woff2:'font/woff2', txt:'text/plain', js:'text/javascript', css:'text/css', html:'text/html', wav:'audio/wav', gz:'application/octet-stream'};
export async function serve({port = 0, isolated = true} = {}) {
  const server = createServer(async (req,res) => {
    if (isolated) {
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
      res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    }
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    let path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/' || path === '/examples') {
      res.writeHead(302,{Location:'/examples/'}).end();
      return;
    }
    if (path === '/examples/') path += 'index.html';
    if (req.method !== 'GET' || !/^\/(examples\/[\w.-]+\.(?:html|css|js|wav|woff2|txt)|dist\/index\.js|models\/[\w.-]+\.gz)$/.test(path)) {
      res.writeHead(404).end();
      return;
    }
    try {
      const data = path.startsWith('/models/') ? await download(path.slice(8)) :
        await readFile(new URL('..' + path, import.meta.url));
      res.writeHead(200, {'Content-Type':mime[path.split('.').at(-1)], 'Content-Length':data.length, 'Cache-Control':'no-store'}).end(data);
    } catch (error) {
      if (error.code === 'ENOENT') return res.writeHead(404).end();
      console.error(error.message);
      res.writeHead(502).end('Could not serve ' + path);
    }
  });
  await new Promise((resolve,reject) => server.once('error',reject).listen(port,'127.0.0.1',resolve));
  return {url:'http://127.0.0.1:' + server.address().port, close:() => server.close()};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {url} = await serve({port:Number(process.env.PORT ?? 4173), isolated:!process.argv.includes('--single')});
  console.log('Local Speech demo at ' + url + '/examples/');
}

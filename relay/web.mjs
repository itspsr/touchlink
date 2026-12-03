import { createReadStream, existsSync } from 'node:fs';
import { resolve } from 'node:path';

export function webRoutes(root) {
  const types = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8',
    css: 'text/css; charset=utf-8', png: 'image/png' };
  return (req, res) => {
    if (!root || req.method !== 'GET') return false;
    if (req.url === '/' || req.url === '/cloud') {
      res.writeHead(302, { Location: '/cloud/' }).end();
      return true;
    }
    const file = req.url === '/cloud/' ? 'index.html' : req.url.match(/^\/cloud\/([\w-]+\.(?:js|css|html)|icons\/\d+\.png)$/)?.[1];
    if (!file || !existsSync(resolve(root, file))) return false;
    res.writeHead(200, { 'Content-Type': types[file.split('.').at(-1)], 'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' });
    createReadStream(resolve(root, file)).pipe(res);
    return true;
  };
}

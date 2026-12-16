import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { spawn } from 'node:child_process';

const root = fileURLToPath(new URL('.', import.meta.url));
const host = '127.0.0.1';
const port = Number(process.env.PORT || 4173);
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const publicFiles = new Set(['index.html', 'styles.css', 'themes.css', 'themes.js', 'motion.css', 'redesign.css', 'motion.js', 'model.js', 'app.js']);
const server = http.createServer(async (request, response) => {
  try {
    if (!['GET', 'HEAD'].includes(request.method)) { response.writeHead(405, { Allow: 'GET, HEAD' }); response.end(); return; }
    const pathname = decodeURIComponent(new URL(request.url, `http://${host}:${port}`).pathname);
    const name = pathname === '/' ? 'index.html' : pathname.slice(1);
    if (!publicFiles.has(name)) { response.writeHead(404); response.end('Not found'); return; }
    const file = path.join(root, name);
    const details = await stat(file);
    const data = request.method === 'HEAD' ? null : await readFile(file);
    response.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Content-Length': details.size, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'self'; frame-src 'none'; form-action 'none'" });
    response.end(data);
  } catch { response.writeHead(400); response.end('Bad request'); }
});
server.on('error', error => { console.error(`Preview server: ${error.message}`); process.exitCode = 1; });
server.listen(port, host, () => {
  const url = `http://${host}:${port}`;
  console.log(`Doubao Desk UI prototype: ${url}`);
  console.log('Local mock data only. No Doubao connection. Press Ctrl+C to stop.');
  if (process.argv.includes('--open')) {
    const child = process.platform === 'win32' ? spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' }) : process.platform === 'darwin' ? spawn('open', [url], { detached: true, stdio: 'ignore' }) : spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
    child.on('error', error => console.error(`Open ${url} in your browser. ${error.message}`));
    child.unref();
  }
});

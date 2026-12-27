// Dev server: serves web/ with core/ at /core/ (same layout as dist/), on every network
// interface so a phone on the same Wi-Fi can open it, and reloads open pages by itself
// when a file changes (live reload).
//
//   npm run serve                      http://localhost:8080 and http://<LAN IP>:8080
//   PORT=32907 npm run serve           another port
//   npm run serve -- --dist            serve the built dist/ instead
//   npm run serve -- --https           HTTPS (phones only allow the camera over HTTPS or on
//                                      localhost). Needs a certificate, e.g. with mkcert:
//                                        mkcert -install && mkcert 192.168.1.9 localhost
//                                      then CERT=192.168.1.9+1.pem KEY=192.168.1.9+1-key.pem
import { createServer as createHttp } from 'node:http';
import { createServer as createHttps } from 'node:https';
import { readFile, stat } from 'node:fs/promises';
import { watch, readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dir = process.argv.includes('--dist') ? join(root, 'dist') : null;
const useHttps = process.argv.includes('--https');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.task': 'application/octet-stream' };

function resolve(url) {
  const p = normalize(decodeURIComponent(new URL(url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  if (dir) return join(dir, p);
  if (p.startsWith('/core/')) return join(root, p);
  return join(root, 'web', p);
}

// ---- live reload: pages keep an EventSource open; any change to the files bumps the
// version and every page reloads. A phone that slept reconnects, sees a newer version
// and reloads too. The app can hold the reload while it is recording (window.__paidaoBusy).
let version = Date.now().toString(36);
const clients = new Set();
let bumpTimer = null;
function bump() {
  clearTimeout(bumpTimer);
  bumpTimer = setTimeout(() => {
    version = Date.now().toString(36);
    for (const res of clients) res.write(`data: ${version}\n\n`);
  }, 120);
}
for (const d of dir ? [dir] : [join(root, 'web'), join(root, 'core')]) {
  try { watch(d, { recursive: true }, bump); } catch { watch(d, bump); }
}
const RELOAD = `<script>(() => {
  let seen = null, want = false;
  const go = () => { if (window.__paidaoBusy?.()) { want = true; return; } location.reload(); };
  setInterval(() => { if (want) go(); }, 1000);
  const es = new EventSource('/__live');
  es.onmessage = (e) => { if (seen === null) seen = e.data; else if (e.data !== seen) go(); };
})();</script>`;

async function handle(req, res) {
  if (req.url === '/__live') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.write(`retry: 1000\ndata: ${version}\n\n`);
    clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    req.on('close', () => { clients.delete(res); clearInterval(ping); });
    return;
  }
  let file = resolve(req.url);
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    let body = await readFile(file);
    if (extname(file) === '.html') body = body.toString().replace('</body>', `${RELOAD}</body>`);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(404); res.end('not found');
  }
}

const port = +(process.env.PORT || 8080);
let server, scheme = 'http';
if (useHttps) {
  const cert = process.env.CERT, key = process.env.KEY;
  if (!cert || !key) {
    console.error('--https 需要证书：先用 mkcert 生成（见本文件开头的说明），再用 CERT=… KEY=… 指定。');
    process.exit(1);
  }
  server = createHttps({ cert: readFileSync(cert), key: readFileSync(key) }, handle);
  scheme = 'https';
} else server = createHttp(handle);

server.listen(port, '0.0.0.0', () => {
  console.log(`拍到 dev server（改了文件，打开的页面会自动刷新）`);
  console.log(`  本机: ${scheme}://localhost:${port}`);
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) console.log(`  手机: ${scheme}://${a.address}:${port}`);
  }
  if (!useHttps) console.log('  注意：手机浏览器只允许 https 或 localhost 使用相机；用局域网地址拍照请加 --https（见文件开头）。');
});

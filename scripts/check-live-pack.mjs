// Downloads every file of the live pack the way the Android app does and compares it with pack-manifest.json.
//   node scripts/check-live-pack.mjs [https://pd.joshlabs.app/]
// The request headers matter: Cloudflare adds its analytics script to HTML only when a request accepts text/html.
// The app does, curl and fetch do not, and one changed byte makes the app refuse the whole update (2026-12-22).
import { createHash } from 'node:crypto';

const base = process.argv[2] || 'https://pd.joshlabs.app/';
const headers = { Accept: 'text/html, image/gif, image/jpeg, *; q=.2, */*; q=.2', 'User-Agent': 'Dalvik/2.1.0 (Linux; U; Android 16)', 'Cache-Control': 'no-cache' };
const get = async (path) => {
  for (let left = 2; ; left--) {
    try {
      const r = await fetch(base + path, { headers, signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return Buffer.from(await r.arrayBuffer());
    } catch (e) { if (!left) throw e; await new Promise((ok) => setTimeout(ok, 1500)); }
  }
};

const { bundleId, files } = JSON.parse(await get(`pack-manifest.json?t=${Date.now()}`));
const queue = [...files], bad = [];
await Promise.all(Array.from({ length: 8 }, async () => {
  for (let f = queue.pop(); f; f = queue.pop()) {
    const got = await get(`${f.path}?v=${f.sha256.slice(0, 8)}`).catch((e) => e);
    if (got instanceof Error) bad.push(`${f.path}: ${got.message}`);
    else if (createHash('sha256').update(got).digest('hex') !== f.sha256) bad.push(`${f.path}: ${got.length} bytes, expected ${f.size}`);
  }
}));
if (bad.length) { console.error(`the Android app would refuse bundle ${bundleId}:\n  ${bad.join('\n  ')}`); process.exit(1); }
console.log(`all ${files.length} files of bundle ${bundleId} arrive unchanged in the Android app`);

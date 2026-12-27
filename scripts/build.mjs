// Build dist/: the web app, the core, and (when present) MediaPipe + models for offline use.
//   node scripts/build.mjs
// CI installs @mediapipe/tasks-vision and downloads the two models into vendor-cache/ first;
// without them the app loads both from their public CDNs at runtime.
// Also writes the hot-update list (pack-manifest.json) the Android app's PackStore reads, and
// android/latest.json (from the repo, written by scripts/publish-android.sh) for its AppUpdater.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cp, rm, mkdir, readFile, writeFile, access, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, relative, sep } from 'node:path';
import { VERSION } from '../core/index.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
const exists = (p) => access(p).then(() => true, () => false);

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
await cp(join(root, 'web'), dist, { recursive: true });
await cp(join(root, 'core'), join(dist, 'core'), { recursive: true });

const mp = join(root, 'node_modules/@mediapipe/tasks-vision');
let vendored = false;
if (await exists(join(mp, 'vision_bundle.mjs'))) {
  await mkdir(join(dist, 'vendor/mediapipe'), { recursive: true });
  await cp(join(mp, 'vision_bundle.mjs'), join(dist, 'vendor/mediapipe/vision_bundle.mjs'));
  await cp(join(mp, 'wasm'), join(dist, 'vendor/mediapipe/wasm'), { recursive: true });
  vendored = true;
}
let models = 0;
for (const m of ['pose_landmarker_lite.task', 'face_landmarker.task', 'gesture_recognizer.task']) {
  const src = join(root, 'vendor-cache/models', m);
  if (await exists(src)) {
    await mkdir(join(dist, 'vendor/models'), { recursive: true });
    await cp(src, join(dist, 'vendor/models', m));
    models++;
  }
}
// Cache headers for Cloudflare static assets.
// no-transform: Cloudflare otherwise adds its analytics script to the HTML, and the app refuses a file that changed on the way (scripts/check-live-pack.mjs)
await writeFile(join(dist, '_headers'), `/android/*\n  Cache-Control: no-cache, no-transform\n  Access-Control-Allow-Origin: *\n/pack-manifest.json\n  Cache-Control: no-cache, no-transform\n  Access-Control-Allow-Origin: *\n/vendor/*\n  Cache-Control: public, max-age=31536000, immutable, no-transform\n/*\n  Cache-Control: no-cache, no-transform\n  Permissions-Policy: camera=(self), microphone=(self)\n`);
const listFiles = async (dir) => (await readdir(dir, { recursive: true, withFileTypes: true }))
  .filter((d) => d.isFile())
  .map((d) => relative(dir, join(d.parentPath ?? d.path, d.name)).split(sep).join('/'))
  .sort();
// Build id: lets an open app notice a newer deploy (web/app.js checkUpdate) and lets
// browsers fetch fresh copies of every module after a deploy. It comes from the files'
// contents, so rebuilding unchanged code gives the same id (and phones download nothing).
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const src = createHash('sha256');
for (const f of (await listFiles(dist)).filter((f) => !f.startsWith('vendor/') && f !== '_headers')) src.update(`${f}:${sha(await readFile(join(dist, f)))}\n`);
const BUILD = `${VERSION}-${src.digest('hex').slice(0, 10)}`;
const html = (await readFile(join(dist, 'index.html'), 'utf8'))
  .replaceAll('app.js"', `app.js?v=${BUILD}"`)
  .replaceAll('styles.css"', `styles.css?v=${BUILD}"`)
  .replace('<meta charset="utf-8">', `<meta charset="utf-8">\n  <meta name="build" content="${BUILD}">`);
await writeFile(join(dist, 'index.html'), html);
// the service worker's cache name follows the build, so old copies are dropped
const appFiles = (await listFiles(dist))
  .filter((f) => !f.startsWith('vendor/') && !['sw.js', '_headers', 'version.json'].includes(f))
  .map((f) => (f === 'app.js' ? `app.js?v=${BUILD}` : f === 'styles.css' ? `styles.css?v=${BUILD}` : f));
const sw = (await readFile(join(dist, 'sw.js'), 'utf8'))
  .replace("const CACHE = 'paidao-v1';", `const CACHE = 'paidao-${BUILD}';`)
  .replace('const PRECACHE = [];', `const PRECACHE = ${JSON.stringify(appFiles)};`);
await writeFile(join(dist, 'sw.js'), sw);
// commit: which git commit this build came from; scripts/release-guard.mjs reads it from the live site so a stale checkout cannot deploy over a newer release
let commit = '';
try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* not a git checkout */ }
await writeFile(join(dist, 'version.json'), JSON.stringify({ version: VERSION, build: BUILD, ...(commit ? { commit } : {}) }) + '\n');

// Hot-update list for the Android app (android/app/.../PackStore.kt), same format as the
// other JoshLabs apps: the APK carries a copy of these files and fetches the changed ones.
// MediaPipe and the models are not in it (the app loads them from vendor/ or the CDN).
const packFiles = [];
const bundle = createHash('sha256');
for (const f of (await listFiles(dist)).filter((f) => !f.startsWith('vendor/') && !f.startsWith('android/') && !['_headers', '_redirects', 'sw.js', 'version.json', 'pack-manifest.json'].includes(f))) {
  const buf = await readFile(join(dist, f));
  const h = sha(buf);
  packFiles.push({ path: f, sha256: h, size: buf.length });
  bundle.update(`${f}:${h}:${buf.length}\n`);
}
const pack = { schemaVersion: 1, hostProtocol: 1, version: BUILD, bundleId: bundle.digest('hex').slice(0, 16), builtAt: Date.now(), files: packFiles };
await writeFile(join(dist, 'pack-manifest.json'), JSON.stringify(pack, null, 2) + '\n');

// The Android app's own updates: android/latest.json (scripts/publish-android.sh) is served
// at /android/latest.json, and /paidao.apk always leads to the newest APK.
let apk = '';
try {
  const latest = JSON.parse(await readFile(join(root, 'android/latest.json'), 'utf8'));
  await mkdir(join(dist, 'android'), { recursive: true });
  await writeFile(join(dist, 'android/latest.json'), JSON.stringify(latest) + '\n');
  if (latest.downloadUrl) {
    await writeFile(join(dist, '_redirects'), `/paidao.apk ${latest.downloadUrl} 302\n`);
    apk = `, APK ${latest.versionName}`;
  }
} catch { /* no Android release yet */ }
console.log(`dist/ built (${BUILD}); pack ${pack.bundleId} (${packFiles.length} files)${apk}; MediaPipe ${vendored ? 'bundled' : 'from CDN'}; models bundled: ${models}/3`);

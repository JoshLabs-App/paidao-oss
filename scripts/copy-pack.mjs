// The web bundle for inside an app: exactly the files in dist/pack-manifest.json, plus the manifest.
//   node scripts/copy-pack.mjs <folder>      (emptied first; used by build-android.sh and build-ios.sh)
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist', import.meta.url)), to = process.argv[2];
if (!to) throw new Error('which folder?');
const m = JSON.parse(readFileSync(join(dist, 'pack-manifest.json'), 'utf8'));
rmSync(to, { recursive: true, force: true });
for (const f of [...m.files.map((x) => x.path), 'pack-manifest.json']) {
  mkdirSync(dirname(join(to, f)), { recursive: true });
  cpSync(join(dist, f), join(to, f));
}
console.error(`web bundle ${m.bundleId}: ${m.files.length} files`);

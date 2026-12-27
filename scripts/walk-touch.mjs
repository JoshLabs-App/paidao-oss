// Walks the camera screen for mis-touches in a headless Chrome with real touches: how large and how far apart
// the things to press are, and that a finger near the shutter or sliding along the filters never changes the mode.
//   npm run walk:touch [-- --shots <dir>] [-- --url <url>] [-- --list]      Exit code 1 on a failure.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { join } from 'node:path';
const lib = await import(pathToFileURL(join(homedir(), 'bin/flow-test-lib.mjs')).href);
const { chromium } = await import(pathToFileURL(lib.findPlaywright()).href);
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const out = arg('--shots'), list = process.argv.includes('--list');
if (out) mkdirSync(out, { recursive: true });
let base = arg('--url'), server = null;
if (!base) {
  const port = 36200 + Math.floor(Math.random() * 90);
  server = spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url))], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  base = `http://localhost:${port}/`;
  await new Promise((ok) => setTimeout(ok, 800));
}
const fails = [];
const check = (ok, what) => { console.log(ok ? '  ok  ' : '  FAIL', what); if (!ok) fails.push(what); };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
try {
  for (const [w, h] of [[390, 844], [360, 640], [844, 390]]) {
    console.log(`${w} × ${h}`);
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, permissions: ['camera', 'microphone'] });
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(base);
    await page.waitForFunction(() => document.getElementById('video')?.videoWidth > 0 && document.querySelector('#filters button'), null, { timeout: 15000 });
    await page.waitForTimeout(900);
    const cdp = await ctx.newCDPSession(page);
    const touch = (type, ...p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p.map(([x, y], id) => ({ x, y, id })) });
    const tap = async (x, y) => { await touch('touchStart', [x, y]); await touch('touchEnd'); };
    const mode = () => page.evaluate(() => document.querySelector('#modes .on').dataset.mode);
    const boxes = () => page.evaluate(() => [...document.querySelectorAll('#camera button')].filter((b) => b.checkVisibility() && b.offsetWidth).map((b) => {
      const r = b.getBoundingClientRect();
      return { id: b.id || b.dataset.mode || b.textContent.trim().slice(0, 12), in: b.parentElement.id || b.parentElement.className, x: r.left, y: r.top, w: r.width, h: r.height };
    }));
    const all = await boxes();
    if (list) for (const b of all) console.log(`    ${b.in} / ${b.id}: ${b.w.toFixed(0)} × ${b.h.toFixed(0)} at ${b.x.toFixed(0)}, ${b.y.toFixed(0)}`);
    if (out) await page.screenshot({ path: join(out, `camera-${w}.png`) });
    const by = Object.fromEntries(all.map((b) => [b.id, b])), modes = all.filter((b) => b.in === 'modes'), sh = by.shutter;
    const strip = await page.locator('#filters').boundingBox(), tile = all.find((b) => b.in === 'filters' && b.x > strip.x && b.x + b.w < strip.x + strip.width);
    const mid = (b) => [b.x + b.w / 2, b.y + b.h / 2];
    check(modes.length === 5 && modes.every((b) => b.w >= 44 && b.h >= 36 && b.x >= 0 && b.x + b.w <= w), 'the five modes: a finger wide, all on screen');
    check(modes.every((b) => sh.y - (b.y + b.h) >= 14 && b.y - (tile.y + tile.h) >= 8), 'the modes keep away from the shutter and from the filters');
    check(sh.y + sh.h <= h && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the shutter is on screen, nothing is wider than it');
    for (const m of ['video', 'star', 'photo']) {
      const now = (await boxes()).find((b) => b.id === m); await tap(...mid(now)); await page.waitForTimeout(700);
      check(await mode() === m, `a clear tap: ${m}`);
    }
    const star = by.star, [sx, sy] = mid(star);
    await tap(sh.x + sh.w / 2, star.y + star.h + 5); await page.waitForTimeout(300);
    check(await mode() === 'photo', 'a touch between the modes and the shutter: the mode stays');
    await touch('touchStart', [sx - 16, sy]); for (const d of [-8, 0, 8, 16]) await touch('touchMove', [sx + d, sy]); await touch('touchEnd'); await page.waitForTimeout(300);
    check(await mode() === 'photo', 'a finger sliding over the modes: the mode stays');
    await page.waitForTimeout(400);
    await tap(...mid(sh)); await page.waitForTimeout(120); await tap(sx, sy); await page.waitForTimeout(300);
    check(await mode() === 'photo', 'a slip right after the shutter: the mode stays');
    await page.waitForTimeout(700);
    const [fx, fy] = mid(tile);
    await touch('touchStart', [fx + 60, fy]); for (const d of [40, 20, 0, -30]) await touch('touchMove', [fx + d, fy]); await touch('touchEnd');
    await tap(sx, sy); await page.waitForTimeout(300);
    check(await mode() === 'photo', 'a slip right after sliding the filters: the mode stays');
    await page.waitForTimeout(700); await tap(sx, sy); await page.waitForTimeout(500);
    check(await mode() === 'star', 'a moment later a clear tap works again');
    check(!errors.length, `no errors ${errors.join(' ')}`);
    await ctx.close();
  }
} finally { await browser.close(); server?.kill(); }
console.log(fails.length ? `${fails.length} failed` : 'all passed');
process.exit(fails.length ? 1 : 0);

// Walks looking through photos in a headless Chrome with real touches: swipe to the next and the one
// before, pinch, double tap, move while zoomed in, past the ends, a video in between, an edit kept
// when turning. Exit code 1 on a failure.
//   npm run walk:album [-- --shots <dir>] [-- --url <url>]
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { join } from 'node:path';
const lib = await import(pathToFileURL(join(homedir(), 'bin/flow-test-lib.mjs')).href);
const { chromium } = await import(pathToFileURL(lib.findPlaywright()).href);
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const out = arg('--shots');
if (out) mkdirSync(out, { recursive: true });
let base = arg('--url'), server = null;
if (!base) {
  const port = 35200 + Math.floor(Math.random() * 90);
  server = spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url))], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  base = `http://localhost:${port}/`;
  await new Promise((ok) => setTimeout(ok, 800));
}
const fails = [];
const check = (ok, what) => { console.log(ok ? '  ok  ' : '  FAIL', what); if (!ok) fails.push(what); };
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(base);
  // newest first: 1 red, 2 green, 3 a video, 4 blue (wide)
  await page.evaluate(async () => {
    const { addItem } = await import('./album.js'), { canvasBlob, thumbOf } = await import('./files.js');
    const make = async (colour, created, type, w = 1080, h = 1440) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d'); g.fillStyle = colour; g.fillRect(0, 0, w, h); g.fillStyle = '#eee'; g.fillRect(w / 2 - 60, h / 2 - 60, 120, 120);
      const blob = await canvasBlob(c), thumb = await thumbOf(c, w, h);
      let clip = null;
      if (type === 'video') {
        const rec = new MediaRecorder(c.captureStream(25), { mimeType: 'video/webm' }), parts = [];
        rec.ondataavailable = (e) => parts.push(e.data); rec.start();
        for (let i = 0; i < 40; i++) { g.fillRect(i * 20, 100, 20, 20); await new Promise((ok) => setTimeout(ok, 40)); }
        await new Promise((ok) => { rec.onstop = ok; rec.stop(); }); clip = new Blob(parts, { type: 'video/webm' });
      }
      await addItem(type === 'video' ? { type, created, blob: clip, thumb, mime: 'video/webm', name: 'v.webm', seconds: 3 }
        : { type, created, raw: blob, blob, thumb, preset: 'natural', mime: 'image/jpeg', name: `${colour}.jpg` });
    };
    const t = Date.now();
    await make('#c03030', t, 'photo'); await make('#30a040', t - 1e4, 'photo'); await make('#888', t - 2e4, 'video'); await make('#3040c0', t - 3e4, 'photo', 1600, 900);
  });
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  const drag = async (x0, y0, x1, y1, { n = 8, ms = 16, hold = false } = {}) => {
    await touch('touchStart', [[x0, y0]]);
    for (let i = 1; i <= n; i++) { await touch('touchMove', [[x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n]]); await page.waitForTimeout(ms); }
    if (!hold) await touch('touchEnd', []);
  };
  const tap = async (x, y) => { await touch('touchStart', [[x, y]]); await touch('touchEnd', []); };
  const wait = (ms = 900) => page.waitForTimeout(ms);
  const status = () => page.textContent('.ed-status');
  const colour = () => page.evaluate(() => { const c = document.querySelector('.ed-canvas'), t = document.createElement('canvas'); t.width = t.height = 1; t.getContext('2d').drawImage(c, 40, 40, 1, 1, 0, 0, 1, 1); const [r, g, b] = t.getContext('2d').getImageData(0, 0, 1, 1).data; return r > g && r > b ? 'red' : g > b ? 'green' : 'blue'; });
  const box = () => page.evaluate(() => { const r = document.querySelector('.ed-canvas').getBoundingClientRect(); return { x: r.x, w: r.width }; });
  const shot = async (name) => { if (out) await page.screenshot({ path: join(out, `${name}.png`) }); };

  await page.reload(); await wait(1500);
  await page.evaluate(() => document.getElementById('open-album').click());
  await page.waitForSelector('.aitem'); await page.tap('.aitem');
  await page.waitForFunction(() => document.querySelector('.ed-status')?.textContent === '1 / 4', null, { timeout: 8000 }).catch(() => {}); // (longer when the computer has other work)
  await wait(300);
  check(await status() === '1 / 4' && await colour() === 'red', 'the newest photo opens: 1 / 4');
  const home = await box();
  await drag(200, 400, 330, 400); await wait();
  check(await status() === '1 / 4' && (await box()).x === home.x, 'before the first one: slides back');
  await drag(300, 400, 260, 400, { ms: 60 }); await wait();
  check(await status() === '1 / 4' && (await box()).x === home.x, 'a short slow drag slides back');
  await drag(330, 400, 180, 400, { hold: true }); await shot('dragging'); await touch('touchEnd', []); await wait();
  check(await status() === '2 / 4' && await colour() === 'green' && (await box()).x === home.x, 'swipe left: the next photo, in the middle');
  check(await page.evaluate(() => [...document.querySelectorAll('#edit .pager-side')].every((s) => { const r = s.getBoundingClientRect(); return s.hidden || r.right <= 0 || r.left >= innerWidth; })), 'nothing is left lying over it');
  await drag(60, 400, 260, 400); await wait();
  check(await status() === '1 / 4' && await colour() === 'red', 'swipe right: back to the one before');

  await touch('touchStart', [[170, 400], [220, 400]]);
  for (let i = 1; i <= 8; i++) { await touch('touchMove', [[170 - 8 * i, 400], [220 + 8 * i, 400]]); await page.waitForTimeout(16); }
  const big = await box();
  check(big.w > home.w * 2.5, 'pinch makes it larger');
  await shot('zoomed');
  await touch('touchEnd', [[106, 400]]);
  await touch('touchMove', [[107, 400]]); await wait(100);
  check(Math.abs((await box()).x - big.x) < 4, 'one finger lifted: the picture does not jump');
  await touch('touchEnd', []);
  await drag(250, 400, 200, 400); await wait();
  check(await status() === '1 / 4' && (await box()).x < big.x - 30, 'one finger moves the zoomed picture, no turning');
  await touch('touchStart', [[80, 400], [310, 400]]);
  for (let i = 1; i <= 8; i++) { await touch('touchMove', [[80 + 13 * i, 400], [310 - 13 * i, 400]]); await page.waitForTimeout(16); }
  await touch('touchEnd', []); await wait();
  check(Math.abs((await box()).w - home.w) < 1, 'pinch back: whole picture again');
  await tap(200, 400); await page.waitForTimeout(80); await tap(200, 400); await wait(500);
  check((await box()).w > home.w * 1.9, 'double tap: larger');
  await tap(200, 400); await page.waitForTimeout(80); await tap(200, 400); await wait(500);
  check(Math.abs((await box()).w - home.w) < 1, 'double tap again: whole');

  await page.tap('[data-tool=crop]'); await wait(400);
  await drag(330, 300, 130, 300); await wait();
  check(await page.evaluate(() => document.querySelector('[data-tool=crop]').classList.contains('on')), 'with 裁剪 open a drag does not turn');
  await page.tap('[aria-label="水平翻转"]'); await page.tap('[data-tool=crop]'); await wait(300);
  await drag(330, 400, 130, 400); await wait(1500);
  check(await status() === '2 / 4', 'turning away from an edited photo');
  check(await page.evaluate(async () => { const it = (await (await import('./album.js')).listItems())[0]; return it.edited && !it.stale; }), 'its edit and finished JPEG are saved');

  await drag(330, 400, 130, 400); await wait();
  check(await page.isVisible('#result') && (await page.textContent('#r-info')).endsWith('3 / 4'), 'then the video, in its own screen');
  const vid = () => page.evaluate(() => { const v = document.getElementById('r-video'), r = v.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, controls: v.controls, paused: v.paused, t: v.currentTime }; });
  const small = await vid();
  await touch('touchStart', [[170, 300], [220, 300]]);
  for (let i = 1; i <= 8; i++) { await touch('touchMove', [[170 - 8 * i, 300], [220 + 8 * i, 300]]); await page.waitForTimeout(16); }
  await touch('touchEnd', []); await wait(300);
  const large = await vid();
  check(large.w > small.w * 2.5 && !large.controls && !large.paused, 'video: pinch makes it larger, it plays on, its controls make way');
  await shot('video-zoomed');
  await drag(250, 300, 200, 340); await wait(400);
  check((await vid()).x < large.x - 30 && (await page.textContent('#r-info')).endsWith('3 / 4'), 'video: one finger moves it, no turning');
  await tap(200, 300); await wait(500); check((await vid()).paused, 'video: a tap pauses');
  await tap(200, 300); await wait(500); check(!(await vid()).paused, 'video: a tap plays again');
  await tap(200, 300); await page.waitForTimeout(80); await tap(200, 300); await wait(500);
  check(Math.abs((await vid()).w - small.w) < 1 && (await vid()).controls && !(await vid()).paused, 'video: double tap: whole again, controls back');
  await tap(200, 300); await page.waitForTimeout(80); await tap(200, 300); await wait(500);
  check((await vid()).w > small.w * 1.9 && !(await vid()).paused, 'video: double tap: larger, still playing');
  await touch('touchStart', [[60, 300], [330, 300]]);
  for (let i = 1; i <= 8; i++) { await touch('touchMove', [[60 + 15 * i, 300], [330 - 15 * i, 300]]); await page.waitForTimeout(16); }
  await touch('touchEnd', []); await wait(300);
  check(Math.abs((await vid()).w - small.w) < 1 && (await vid()).controls, 'video: pinch back: whole');
  const low = await page.evaluate(() => document.querySelector('.r-media').getBoundingClientRect().bottom - 30);
  await drag(330, low, 130, low); await wait(); check((await page.textContent('#r-info')).endsWith('3 / 4'), 'video: a drag on its controls does not turn');
  await drag(330, 400, 130, 400); await wait();
  check(await page.isVisible('#edit') && await status() === '4 / 4' && await colour() === 'blue', 'and on to the photo after it');
  await drag(330, 400, 130, 400); await wait();
  check(await status() === '4 / 4', 'after the last one: slides back');
  await drag(60, 400, 260, 400); await wait(); await drag(60, 400, 260, 400); await wait();
  check(await status() === '2 / 4' && await colour() === 'green', 'back over the video');
  for (let i = 0; i < 2; i++) { await drag(60, 400, 260, 400, { n: 3 }); await page.waitForTimeout(60); }
  await wait(); check(await status() === '1 / 4', 'two swipes in a hurry do no harm');
  await drag(330, 400, 130, 400, { n: 3 }); await page.evaluate(() => window.__paidaoBack()); await wait(1200);
  await page.evaluate(() => document.getElementById('album').classList.contains('active') || window.__paidaoBack()); await wait();
  check(await page.isVisible('#album'), '返回 in the middle of turning: the album');
  console.log('删除');
  const names = () => page.evaluate(async () => (await (await import('./album.js')).listItems()).map((x) => x.name).join());
  const all = await names();
  await page.tap('.aitem'); await wait();
  await page.tap('[data-act=trash]'); await wait();
  check(await status() === '1 / 3' && await colour() === 'green', 'one tap deletes, the next photo comes');
  await shot('deleted');
  await page.tap('#toast button'); await wait();
  check(await names() === all && await status() === '1 / 4' && await colour() === 'red', '撤销 brings it back on screen');
  await drag(330, 400, 130, 400); await wait();
  await page.tap('[data-act=trash]'); await wait();
  check(await page.isVisible('#result') && (await page.textContent('#r-info')).endsWith('2 / 3'), 'the next one is the video');
  await page.tap('#r-delete'); await wait();
  check(await status() === '2 / 2' && await colour() === 'blue', 'the video deleted too, on to the photo after it');
  await page.tap('[data-act=trash]'); await wait();
  check(await status() === '' && await colour() === 'red', 'the last one deleted: the one before comes');
  await page.tap('[data-act=trash]'); await wait();
  check(await page.isVisible('#album') && await names() === '', 'nothing left: the album');
  await page.tap('#toast button'); await wait();
  check(await names() === all && await page.locator('.aitem').count() === 4, '撤销 brings back all four');
  await page.setViewportSize({ width: 1280, height: 800 }); await page.tap('.aitem'); await wait();
  await page.keyboard.press('ArrowRight'); await wait(); check(await status() === '2 / 4', 'arrow keys turn too');
  check(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, '1280: no sideways overflow');
  check(!errors.length, `no page errors ${errors.join(' | ')}`);
} finally { await browser.close(); server?.kill(); }
console.log(fails.length ? `${fails.length} failed` : 'all passed');
process.exit(fails.length ? 1 : 0);

#!/usr/bin/env node
// 用途：无头浏览器走一遍「移除」：点一下去掉污点、拖一条去掉污点、拖「大小」滑块、删除、撤销；
// 并核对拖滑块时没有每一步都把整张照片重新传给显卡（那样手机上一卡一卡），只传变了的那一小块，画面和整张重传的一样。
// Walks 移除 in a headless browser, on a drawn test photo (scripts/editor-probe.mjs).
//   node scripts/walk-heal.mjs [--url <site>] [--shots <dir>]
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { makeBuilding, pixelAt, patchAt } from './editor-probe.mjs';
const lib = await import(pathToFileURL(join(homedir(), 'bin/flow-test-lib.mjs')).href);
const { chromium } = await import(pathToFileURL(lib.findPlaywright()).href);
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const out = arg('--shots');
if (out) mkdirSync(out, { recursive: true });
let base = arg('--url'), server = null;
if (!base) {
  const port = 35400 + Math.floor(Math.random() * 90);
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
  // how often a whole picture (1000 pixels wide or more) is sent to the graphics card
  await page.addInitScript(() => {
    window.__whole = 0;
    for (const C of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) { if (!C) continue; const tex = C.prototype.texImage2D; C.prototype.texImage2D = function (...a) { if (a[a.length - 1]?.width >= 1000) window.__whole++; return tex.apply(this, a); }; }
  });
  for (let r = await page.goto(base); r?.status() === 429; r = await page.goto(base)) { console.log('  note the site asks to slow down (429), waiting'); await page.waitForTimeout(11000); }
  await page.waitForTimeout(1500);
  const made = await page.evaluate(makeBuilding, { name: 'heal' });
  await page.waitForFunction(() => { const a = document.getElementById('album'); if (!a.classList.contains('active')) document.getElementById('open-album').click(); return a.classList.contains('active'); }, null, { polling: 500, timeout: 30000 });
  await page.waitForSelector(`.aitem[data-id="${made.id}"]`); await page.waitForTimeout(300);
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  const drag = async (x0, y0, x1, y1, { n = 12, ms = 30 } = {}) => {
    await touch('touchStart', [[x0, y0]]);
    for (let i = 1; i <= n; i++) { await touch('touchMove', [[x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n]]); await page.waitForTimeout(ms); }
    await touch('touchEnd', []);
  };
  const wait = (ms = 600) => page.waitForTimeout(ms);
  // (the probes take two arguments, page.evaluate hands over one: they go over as text)
  const px = (fx, fy) => page.evaluate(({ f, x, y }) => (new Function(`return (${f})`)())(x, y), { f: String(pixelAt), x: fx, y: fy });
  const around = (fx, fy) => page.evaluate(({ f, x, y }) => (new Function(`return (${f})`)())(x, y), { f: String(patchAt), x: fx, y: fy });
  const isSky = (p) => p.b - p.r > 40 && p.b > 150;
  const onPhoto = async (fx, fy) => { const c = await page.locator('.ed-canvas').boundingBox(); return [c.x + c.width * fx, c.y + c.height * fy]; };
  const spots = () => page.evaluate(() => document.querySelectorAll('svg.ed-overlay circle.spot, svg.ed-overlay polyline.spot').length);
  const whole = () => page.evaluate(() => window.__whole);
  const differ = (a, b) => a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i])), 0);

  console.log('移除');
  await page.tap(`.aitem[data-id="${made.id}"]`); await wait(1500);
  await page.tap('.ed-tools [data-tool=heal]'); await wait(400);
  const right = [0.73, 0.07], left = [0.27, 0.07];
  check(!isSky(await px(...right)) && !isSky(await px(...left)), 'the two marks in the sky are there');
  { const [x, y] = await onPhoto(...right); await touch('touchStart', [[x, y]]); await touch('touchEnd', []); }
  await wait(900);
  check(isSky(await px(...right)), `a tap on the right mark removes it (${JSON.stringify(await px(...right))})`);

  console.log('拖「大小」');
  const sent0 = await whole();
  const tr = await page.locator('.ed-heal .ed-slider[data-key="size"] .ed-track').boundingBox();
  await drag(tr.x + tr.width / 2, tr.y + tr.height / 2, tr.x + tr.width / 2 + 60, tr.y + tr.height / 2);
  const sent = await whole() - sent0, patched = await around(...right);
  await wait(700); // the whole picture follows when the finger rests
  const settled = await around(...right), size = await page.getAttribute('.ed-heal .ed-slider[data-key="size"] .ed-track', 'aria-valuenow');
  check(Number(size) > 20 && sent <= 1, `twelve steps of the slider (大小 ${size}) send the whole picture to the graphics card ${sent} times, not twelve`);
  check(await whole() - sent0 >= 1 && differ(patched, settled) <= 2 && isSky(await px(...right)), `what the pieces showed is what the whole picture shows afterwards (largest difference ${differ(patched, settled)} of 255)`);

  console.log('照片上有锐化时拖「大小」');
  // 锐化 is worked out on the whole picture: while the finger moves the picture waits, the slider and the circle do not
  await page.tap('.ed-tools [data-tool=edit]'); await wait(300);
  await page.tap('#edit .ed-tabs [data-tab=detail]'); await wait(300);
  { const b = await page.locator('#edit .ed-slider[data-key="Sharpness"] .ed-track').boundingBox(); await drag(b.x + 6, b.y + b.height / 2, b.x + b.width * 0.5, b.y + b.height / 2, { n: 4 }); }
  await wait(500);
  const sharp = Number(await page.getAttribute('#edit .ed-slider[data-key="Sharpness"] .ed-track', 'aria-valuenow'));
  await page.tap('.ed-tools [data-tool=heal]'); await wait(400);
  { const [x, y] = await onPhoto(0.5, 0.05); await touch('touchStart', [[x, y]]); await touch('touchEnd', []); }
  await wait(900);
  const t2 = await page.locator('.ed-heal .ed-slider[data-key="size"] .ed-track').boundingBox(), w0 = await whole();
  await touch('touchStart', [[t2.x + t2.width / 2, t2.y + t2.height / 2]]);
  let rests = 0, last = Date.now(); // a busy computer brings the steps so late that the finger counts as resting (160 ms, REST in web/editor-view.js)
  for (let i = 1; i <= 12; i++) {
    await touch('touchMove', [[t2.x + t2.width / 2 + 5 * i, t2.y + t2.height / 2]]); await page.waitForTimeout(30);
    if (Date.now() - last > 140) rests++;
    last = Date.now();
  }
  const during = await whole() - w0;
  await touch('touchEnd', []); await wait(700);
  check(sharp > 0 && during <= 1 + rests, `with 锐化 ${sharp} on, twelve steps of the slider work the whole picture out ${during} times while the finger moves, not twelve${rests ? ` (${rests} steps came late)` : ''}`);
  check(await whole() - w0 > during, `and once the finger lifts the picture follows (${await whole() - w0 - during} more)`);

  console.log('拖一条，删除，撤销');
  { const a = await onPhoto(0.21, 0.07), b = await onPhoto(0.33, 0.07); await drag(...a, ...b, { n: 8 }); }
  await wait(900);
  check(isSky(await px(...left)) && await spots() >= 2, `a finger dragged across the left mark removes it (${JSON.stringify(await px(...left))})`);
  await page.locator('.ed-heal .ed-text', { hasText: '删除' }).first().tap(); await wait(700);
  check(!isSky(await px(...left)) && isSky(await px(...right)), 'gone is the stroke 删除 took away: the left mark is back, the right one stays removed');
  await page.tap('[data-act=undo]'); await wait(700);
  check(isSky(await px(...left)), '撤销 brings the stroke back');
  if (out) await page.screenshot({ path: join(out, 'heal.png') });
  await page.evaluate(() => window.__paidaoBack()); await wait(300); await page.evaluate(() => window.__paidaoBack()); await wait(1200);
  await page.tap(`.aitem[data-id="${made.id}"]`); await wait(1500);
  check(isSky(await px(...left)) && isSky(await px(...right)), 'saved and opened again, both marks are still removed');
  check(!errors.length, `no page errors ${errors.join(' | ')}`);
} finally { await browser.close(); server?.kill(); }
console.log(fails.length ? `${fails.length} failed` : 'all passed');
process.exit(fails.length ? 1 : 0);

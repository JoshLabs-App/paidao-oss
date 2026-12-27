// Walks 人像 in a headless Chrome with the real face model: puts a photo in the album, opens it,
// finds the faces, taps 一键自然, moves the sliders (瘦脸 and 大眼 too), undoes, compares, saves, opens it again. Checks that
// the live picture and the saved photo agree. Without --photo it uses two of the example photos side
// by side, and also checks that one person can be retouched without the other. Needs the internet for the model. Exit code 1 on a failure.
//   npm run walk:portrait [-- --shots <dir>] [-- --url <url>] [-- --photo <file>]
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
  const port = 35900 + Math.floor(Math.random() * 90);
  server = spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url))], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  base = `http://localhost:${port}/`;
  await new Promise((ok) => setTimeout(ok, 800));
}
const fails = [];
const check = (ok, what) => { console.log(ok ? '  ok  ' : '  FAIL', what); if (!ok) fails.push(what); };
const own = arg('--photo'), photos = (own ? [own] : ['selfie-chin', 'selfie-tilt'].map((n) => new URL(`../web/samples/${n}.jpg`, import.meta.url))).map((f) => readFileSync(f).toString('base64'));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage(), errors = [];
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(String(e)));
  const openPhoto = async () => {
    await page.goto(base); await page.waitForSelector('#open-album', { state: 'attached' }); // over a slow line the button is there before the app is: press until the album opens
    await page.waitForFunction(() => { const a = document.getElementById('album'); if (!a.classList.contains('active')) document.getElementById('open-album').click(); return a.classList.contains('active'); }, null, { polling: 500, timeout: 30000 });
    await page.click('.aitem'); await page.waitForSelector('#edit.active .ed-canvas'); await page.waitForTimeout(500);
  };
  const live = () => page.evaluate(async () => { await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))); const c = document.querySelector('.ed-canvas'), d = document.createElement('canvas'); d.width = c.width; d.height = c.height; d.getContext('2d').drawImage(c, 0, 0); return d.toDataURL('image/png'); });
  const diff = (a, b) => page.evaluate(async (urls) => {
    const [A, B] = await Promise.all(urls.map(async (u) => { const i = new Image(); i.src = u; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0); return g.getImageData(0, 0, i.width, i.height); }));
    if (A.width !== B.width || A.height !== B.height) return { max: 999, share: 1, mean: 999 };
    let max = 0, n = 0, sum = 0;
    for (let i = 0; i < A.data.length; i++) { const d = Math.abs(A.data[i] - B.data[i]); if (d > max) max = d; if (d > 2) n++; sum += d; }
    return { max, share: n / A.data.length, mean: sum / A.data.length };
  }, [a, b]);
  const value = (key) => page.textContent(`.ed-portrait [data-key="${key}"] .ed-slider-val`);

  await page.goto(base); await page.waitForTimeout(600);
  await page.evaluate(async (data) => {
    const { itemFromFile } = await import('./import.js'), { addItem } = await import('./album.js');
    const files = data.map((d) => new File([Uint8Array.from(atob(d), (c) => c.charCodeAt(0))], 'p', { type: d.startsWith('iVBOR') ? 'image/png' : 'image/jpeg' }));
    if (files.length < 2) return addItem(await itemFromFile(files[0]));
    const [a, b] = await Promise.all(files.map((f) => createImageBitmap(f))), c = document.createElement('canvas'), h = 1200, w = Math.round(a.width / a.height * h);
    c.width = w * 2; c.height = h; const g = c.getContext('2d'); g.drawImage(a, 0, 0, w, h); g.drawImage(b, w, 0, w, h);
    await addItem(await itemFromFile(new File([await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.95))], 'p', { type: 'image/jpeg' })));
  }, photos);
  await openPhoto();
  const before = await live(), t0 = Date.now();
  await page.click('[data-tool="portrait"]');
  await page.waitForSelector('[data-act="natural"]', { timeout: 40000 });
  await page.waitForFunction(() => !document.querySelector('.ed-status').textContent.includes('人脸'), null, { timeout: 40000 });
  console.log(`  找人脸用了 ${Date.now() - t0} 毫秒（含下载模型），一共 ${await page.evaluate(() => Math.max(1, document.querySelectorAll('.ed-people button').length - 1))} 张脸`);
  await page.click('[data-act="natural"]');
  const natural = await live(), d1 = await diff(before, natural);
  check(d1.max > 4 && d1.share < 0.6, `一键自然 changes the face only (max ${d1.max}, ${(d1.share * 100).toFixed(1)}% of the picture)`);
  if (out) await page.screenshot({ path: join(out, 'screen.png') });
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing is wider than the screen');
  const t = await page.locator('.ed-portrait [data-key="smooth"] .ed-track').boundingBox(), was = await value('smooth');
  await page.mouse.move(t.x + t.width * 0.45, t.y + 14); await page.mouse.down(); await page.mouse.move(t.x + t.width * 0.95, t.y + 14, { steps: 6 }); await page.mouse.up();
  const moved = await value('smooth'), strong = await live();
  check(was !== moved, `匀肤 ${was} → ${moved}`);
  await page.click('[data-act="undo"]');
  check(await value('smooth') === was && (await diff(natural, await live())).max <= 1, '撤销 brings the picture back');
  const pull = async (key, to) => {
    const tr = page.locator(`.ed-portrait [data-key="${key}"] .ed-track`); await tr.scrollIntoViewIfNeeded();
    const b = await tr.boundingBox(), t1 = Date.now(); await page.mouse.move(b.x + 2, b.y + 14); await page.mouse.down(); await page.mouse.move(b.x + b.width * to, b.y + 14, { steps: 8 }); await page.mouse.up();
    const u = await live(); return { u, ms: Date.now() - t1 };
  };
  const slim = await pull('slim', 1), d4 = await diff(natural, slim.u);
  check(d4.max > 12 && d4.share < 0.6, `瘦脸 ${await value('slim')} moves the outline (max ${d4.max}, ${(d4.share * 100).toFixed(1)}%, 8 steps in ${slim.ms} ms)`);
  await page.click('[data-act="undo"]');
  check((await diff(natural, await live())).max <= 1, '撤销 puts the outline back');
  const big = await pull('big', 1), d5 = await diff(natural, big.u);
  check(d5.max > 12 && d5.share < 0.1 && d5.share < d4.share, `大眼 ${await value('big')} moves the eyes only (max ${d5.max}, ${(d5.share * 100).toFixed(1)}%)`);
  await page.click('[data-act="undo"]');
  const box = await page.locator('.ed-stage').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.waitForTimeout(600);
  const held = await live(); await page.mouse.up();
  const d3 = await diff(before, held);
  check(d3.max <= 2, `press and hold shows 修改前 (max ${d3.max})`); // the unedited picture goes round the colour table: a level of rounding
  check((await diff(natural, await live())).max === 0, 'letting go shows the retouched picture again');
  if (!own) {
    const people = page.locator('.ed-people button');
    check(await people.count() === 3, `two people are found (${await people.count() - 1})`);
    await page.click('.ed-portrait .ed-text'); // 全部清除
    await people.nth(2).click();
    await page.click('[data-act="natural"]');
    const half = await page.evaluate(async (urls) => {
      const [A, B] = await Promise.all(urls.map(async (u) => { const i = new Image(); i.src = u; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0); return g.getImageData(0, 0, i.width, i.height); }));
      const m = [0, 0]; for (let i = 0; i < A.data.length; i++) { const x = (i >> 2) % A.width; m[x * 2 < A.width ? 0 : 1] = Math.max(m[x * 2 < A.width ? 0 : 1], Math.abs(A.data[i] - B.data[i])); }
      return m;
    }, [before, await live()]);
    check(half[0] === 0 && half[1] > 4, `only the second person is retouched (left ${half[0]}, right ${half[1]})`);
    if (out) await page.screenshot({ path: join(out, 'people.png') });
    await page.setViewportSize({ width: 1280, height: 800 }); await page.waitForTimeout(300);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing is wider than a computer screen');
    if (out) await page.screenshot({ path: join(out, 'wide.png') });
    await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300);
    await page.click('[data-act="undo"]'); await page.click('[data-act="undo"]');
  }
  await pull('slim', 0.7); const shaped = (await pull('big', 0.7)).u;
  if (out) await page.screenshot({ path: join(out, 'shape.png') });
  await page.click('[data-act="back"]');
  await page.waitForFunction(() => !document.getElementById('edit').classList.contains('active'));
  const saved = await page.evaluate(async () => { const [i] = await (await import('./album.js')).listItems(); return { faces: i.edit?.portrait?.length || 0, edited: i.edited, url: await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(i.blob); }) }; });
  check(saved.faces > 0 && saved.edited, `saved with the photo (${saved.faces} faces)`);
  const d2 = await diff(shaped, saved.url);
  check(d2.mean < 1.6, `the saved photo looks like the live one (mean difference ${d2.mean.toFixed(2)}, JPEG included)`);
  await openPhoto();
  check((await diff(shaped, await live())).max <= 1, 'opened again: the same picture');
  if (out) for (const [n, u] of Object.entries({ before, natural, strong, slim: slim.u, big: big.u, shaped })) writeFileSync(join(out, `${n}.png`), Buffer.from(u.split(',')[1], 'base64'));
  check(!errors.length, `no errors on the page ${errors.join(' | ')}`);
} finally { await browser.close(); server?.kill(); }
console.log(fails.length ? `${fails.length} 项没过` : '人像走查全部通过');
process.exit(fails.length ? 1 : 0);

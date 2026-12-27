// Walks 文字, 边框 and 拼图 in a headless Chrome: writes on a photo, drags, turns and rewrites the
// words, puts borders round it, checks the saved photo against the screen and that it opens the same
// again; then picks photos in the album, lays them out, swaps, drags, saves. Exit code 1 on a failure.
//   npm run walk:layout [-- --shots <dir>] [-- --url <url>]
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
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
  const port = 36000 + Math.floor(Math.random() * 90);
  server = spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url))], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  base = `http://localhost:${port}/`;
  await new Promise((ok) => setTimeout(ok, 800));
}
const fails = [];
const check = (ok, what) => { console.log(ok ? '  ok  ' : '  FAIL', what); if (!ok) fails.push(what); };
const photos = ['selfie-chin', 'walk', 'pair-back', 'cheer', 'hair'].map((n) => readFileSync(new URL(`../web/samples/${n}.jpg`, import.meta.url)).toString('base64'));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })).newPage(), errors = [], refused = {};
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => { errors.push(String(e)); console.log('  page error:', e.stack || e); });
  page.on('response', (r) => { if (r.status() >= 400) refused[r.status()] = (refused[r.status()] || 0) + 1; });
  const shot = async (name) => { if (out) await page.screenshot({ path: join(out, `${name}.png`) }); };
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const album = async () => {
    for (let r = await page.goto(base); r?.status() === 429; r = await page.goto(base)) { console.log('  note the site asks to slow down (429), waiting'); await page.waitForTimeout(11000); }
    await page.waitForSelector('#open-album', { state: 'attached' });
    await page.waitForFunction(() => { const a = document.getElementById('album'); if (!a.classList.contains('active')) document.getElementById('open-album').click(); return a.classList.contains('active'); }, null, { polling: 500, timeout: 30000 });
    await page.waitForSelector('.aitem');
  };
  const openFirst = async () => { await album(); await page.click('.aitem'); await page.waitForSelector('#edit.active .ed-canvas'); await page.waitForTimeout(600); };
  const settle = () => page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
  const newest = () => page.evaluate(async () => { const [i] = await (await import('./album.js')).listItems(), b = await createImageBitmap(i.blob); return { texts: i.edit?.texts || [], frame: i.edit?.frame || null, w: b.width, h: b.height, name: i.name, raw: !!i.raw }; });
  /** The layers on screen as one picture, kept in the page; and how far the newest saved photo is from it. */
  const keepLive = async () => { await settle(); await page.evaluate(() => {
    const [b, c, w] = [document.querySelectorAll('.ed-layer')[0], document.querySelector('.ed-canvas'), document.querySelectorAll('.ed-layer')[1]], o = document.createElement('canvas'), g = o.getContext('2d'), outer = b.hidden ? c : b, px = (e) => ['left', 'top', 'width', 'height'].map((k) => parseFloat(e.style[k])), [ol, ot, ow, oh] = px(outer);
    o.width = 1000; o.height = Math.round(1000 * oh / ow); const k = 1000 / ow; g.imageSmoothingQuality = 'high';
    for (const e of [b, c, w]) if (!e.hidden) { const [l, t, ww, hh] = px(e); g.drawImage(e, (l - ol) * k, (t - ot) * k, ww * k, hh * k); }
    window.live = o;
  }); };
  const offBy = () => page.evaluate(async () => {
    const [i] = await (await import('./album.js')).listItems(), b = await createImageBitmap(i.blob), o = window.live, c = document.createElement('canvas'); c.width = o.width; c.height = o.height;
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(b, 0, 0, c.width, c.height);
    const p = g.getImageData(0, 0, c.width, c.height).data, q = o.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0, far = 0; for (let k = 0; k < p.length; k++) { const d = Math.abs(p[k] - q[k]); s += d; if (d > 60) far++; } return { mean: s / p.length, far: far / p.length };
  });
  const box = () => page.evaluate(() => { const p = document.querySelector('.ed-overlay .edge[points]')?.getAttribute('points').split(' ').map((q) => q.split(',').map(Number)), h = document.querySelector('.ed-overlay circle.handle'), s = document.querySelector('.ed-stage').getBoundingClientRect(); return p && { x: s.x + (p[0][0] + p[2][0]) / 2, y: s.y + (p[0][1] + p[2][1]) / 2, w: Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]), hx: s.x + Number(h.getAttribute('cx')), hy: s.y + Number(h.getAttribute('cy')) }; });
  const drag = async (x0, y0, x1, y1) => { await page.mouse.move(x0, y0); await page.mouse.down(); await page.mouse.move((x0 + x1) / 2, (y0 + y1) / 2, { steps: 4 }); await page.mouse.move(x1, y1, { steps: 4 }); await page.mouse.up(); await settle(); };
  const chip = (text, root = '.ed-type') => page.click(`${root} .ed-chips button:text-is("${text}")`);

  await page.goto(base); await page.waitForTimeout(600);
  await page.evaluate(async (data) => {
    const { itemFromFile } = await import('./import.js'), { addItem } = await import('./album.js');
    for (let i = 0; i < data.length; i++) await addItem(await itemFromFile(new File([Uint8Array.from(atob(data[i]), (c) => c.charCodeAt(0))], `p${i}.jpg`, { type: 'image/jpeg' }), Date.now() - i * 1000));
  }, photos);

  // ---------- 文字 ----------
  await openFirst();
  check(await fits() && await page.locator('.ed-tools button').evaluateAll((all) => all.length === 9 && all.every((b) => b.scrollWidth <= b.clientWidth && b.clientWidth >= 36)), 'nine tools fit and can be hit');
  await page.click('[data-tool="text"]'); await page.click('[data-act="add-text"]');
  await page.fill('.ed-words', '今天天气真好\n出来走走'); await shot('words'); await page.click('.ed-sheet .btn.solid'); await settle();
  const a = await box();
  check(!!a && a.w > 60, 'the words are on the photo, chosen');
  await drag(a.x, a.y, a.x + 40, a.y + 120);
  const b = await box();
  check(Math.abs(b.x - a.x - 40) < 8 && Math.abs(b.y - a.y - 120) < 2, `dragged with the finger (${Math.round(b.x - a.x)}, ${Math.round(b.y - a.y)})`);
  await drag(b.hx, b.hy, b.hx + 40, b.hy + 10);
  const c = await box();
  check(c.w > b.w * 1.1 && Math.hypot(c.hx - b.hx - 40, c.hy - b.hy - 10) < 14, `the corner makes them larger (${Math.round(b.w)} → ${Math.round(c.w)})`);
  await page.click('[data-act="undo"]'); await settle();
  check(Math.abs((await box()).w - b.w) < 0.5, '撤销 puts the size back');
  await page.mouse.click(b.x, b.y); await page.waitForSelector('.ed-words');
  check(await page.inputValue('.ed-words') === '今天天气真好\n出来走走', 'a tap on the chosen words opens them');
  await page.fill('.ed-words', '周末去散步\n慢慢走'); await page.click('.ed-sheet .btn.solid');
  await chip('阴影'); await chip('粗体'); await page.click('.ed-ink[aria-label="米金"]');
  await page.click('[data-act="add-day"]'); await chip('竖排'); await chip('底色'); await settle();
  const d = await box(); await drag(d.x, d.y, 80, d.y - 60);
  check(await fits(), 'nothing is wider than the screen');
  await shot('text');
  const st = await page.locator('.ed-stage').boundingBox();
  await page.mouse.click(st.x + st.width / 2, st.y + 14); await settle(); // the tap lands beside every text
  check(!(await box()), 'a tap beside the words lets go of them');
  await page.mouse.move(st.x + st.width / 2, st.y + 40); await page.mouse.down(); await page.waitForTimeout(600);
  const hid = await page.evaluate(() => document.querySelectorAll('.ed-layer')[1].hidden); await page.mouse.up();
  check(hid, 'press and hold shows the photo without words');

  // ---------- 边框 ----------
  await page.click('[data-tool="frame"]');
  for (const [id, colour] of [['even', 'white'], ['square', 'photo'], ['tall', 'cream'], ['instant', 'white']]) {
    await page.click(`[data-frame="${id}"]`); await page.click(`[data-colour="${colour}"]`); await settle(); await page.waitForTimeout(80);
    const r = await page.evaluate(() => { const s = document.querySelector('.ed-stage').getBoundingClientRect(), [b, p] = [document.querySelector('.ed-layer'), document.querySelector('.ed-canvas')].map((e) => e.getBoundingClientRect()); return { in: b.left >= s.left - 1 && b.right <= s.right + 1 && b.top >= s.top - 1 && b.bottom <= s.bottom + 1 && p.left > b.left && p.right < b.right && p.top > b.top && p.bottom < b.bottom, ratio: b.width / b.height }; });
    check(r.in && (id !== 'square' || Math.abs(r.ratio - 1) < 0.01) && (id !== 'tall' || Math.abs(r.ratio - 0.75) < 0.01), `边框 ${id}: the photo sits inside it, all on screen`);
    await shot(`frame-${id}`);
  }
  await page.click('.ed-type .ed-toggle:text-is("写日期")'); await settle(); await shot('instant-day');
  await keepLive();
  await page.click('[data-tool="crop"]'); await page.waitForTimeout(300);
  check(await page.evaluate(() => [...document.querySelectorAll('.ed-layer')].every((e) => e.hidden)), '裁剪 shows the bare photo');
  await page.click('[data-tool="crop"]'); await page.waitForTimeout(300);
  await page.click('[data-act="back"]'); await page.waitForFunction(() => !document.getElementById('edit').classList.contains('active'));
  const saved = await newest(), off = await offBy();
  check(saved.texts.length === 2 && saved.frame?.type === 'instant' && saved.h > saved.w, `saved with its words and border (${saved.w} × ${saved.h})`);
  check(off.mean < 3 && off.far < 0.002, `the saved photo looks like the screen (mean ${off.mean.toFixed(2)}, far off ${(off.far * 100).toFixed(2)}%)`);
  await openFirst(); await keepLive();
  check((await offBy()).mean < 3, 'opened again: the same picture');
  await page.click('[data-act="back"]'); await page.waitForFunction(() => document.getElementById('album').classList.contains('active'));

  // ---------- 拼图 ----------
  await page.click('#a-collage');
  check(await page.locator('.pickbar .btn.solid').isDisabled(), '拼图 wants two photos');
  for (const i of [3, 1, 0, 2]) await page.locator('.aitem').nth(i).click();
  await page.locator('.aitem').nth(4).click(); await page.locator('.aitem').nth(4).click(); // one taken off again
  check(await page.textContent('.pickbar span') === '已选 4 张' && await page.locator('.aitem').nth(3).locator('.pbadge').textContent() === '1' && await fits(), 'four photos picked, numbered in the order they were tapped');
  await shot('pick');
  await page.click('.pickbar .btn.solid'); await page.waitForFunction(() => document.querySelector('#collage .ed-status').textContent.includes('4 张'));
  await settle();
  const pixels = () => page.evaluate(async () => { await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))); const c = document.querySelector('#collage canvas'); return [c.width, c.height, ...[[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]].map(([x, y]) => { const d = c.getContext('2d').getImageData(c.width * (x - 0.1), c.height * (y - 0.1), c.width * 0.2, c.height * 0.2).data, m = [0, 0, 0]; for (let k = 0; k < d.length; k++) if (k % 4 < 3) m[k % 4] += d[k]; return m.map((v) => Math.round(v / d.length * 4)).join(); })]; });
  const near = (a, b) => a.split(',').every((v, i) => Math.abs(v - b.split(',')[i]) <= 6); // the middles of two cells are a few pixels apart
  const sheet = await page.locator('#collage canvas').boundingBox(), p0 = await pixels();
  await page.mouse.click(sheet.x + sheet.width * 0.25, sheet.y + sheet.height * 0.25); await settle(); await shot('collage-chosen');
  await page.mouse.click(sheet.x + sheet.width * 0.75, sheet.y + sheet.height * 0.75);
  const p1 = await pixels();
  check(new Set(p0.slice(2)).size === 4 && near(p1[2], p0[5]) && near(p1[5], p0[2]) && p1[3] === p0[3], `two taps swap two photos (${p0.slice(2).join(' / ')} → ${p1.slice(2).join(' / ')})`);
  await page.mouse.move(sheet.x + sheet.width * 0.25, sheet.y + sheet.height * 0.25); await page.mouse.wheel(0, -100); await page.mouse.wheel(0, -100); await page.mouse.wheel(0, -100);
  await drag(sheet.x + sheet.width * 0.25, sheet.y + sheet.height * 0.25, sheet.x + sheet.width * 0.25 + 60, sheet.y + sheet.height * 0.25 + 40);
  const p2 = await pixels();
  check(p2[2] !== p1[2] && p2[3] === p1[3] && p2[4] === p1[4], 'a drag moves one photo in its cell');
  const n = await page.locator('.cl-layouts button').count(), seen = new Set();
  for (let i = 0; i < n; i++) { await page.locator('.cl-layouts button').nth(i).click(); seen.add((await pixels()).join()); await shot(`collage-${i}`); }
  check(n >= 5 && seen.size === n && await fits(), `${n} layouts, all different`);
  await page.locator('.cl-layouts button').nth(1).click(); await chip('1:1', '#collage');
  check((await pixels()).slice(0, 2).every((v, _, all) => v === all[0]), '1:1 is square');
  const before = await page.evaluate(async () => (await (await import('./album.js')).listItems()).length);
  await page.click('#collage .btn.solid'); await page.waitForSelector('#edit.active .ed-canvas'); await page.waitForTimeout(600);
  const made = await newest(), after = await page.evaluate(async () => (await (await import('./album.js')).listItems()).length);
  check(after === before + 1 && made.w === made.h && made.w >= 3000 && made.raw, `kept as a new photo and opened (${made.w} × ${made.h})`);
  await shot('collage-saved');
  await page.setViewportSize({ width: 1280, height: 800 }); await page.waitForTimeout(300);
  await page.click('[data-tool="frame"]'); await page.click('[data-frame="even"]'); await settle();
  check(await fits(), 'nothing is wider than a computer screen'); await shot('wide');
  await page.click('[data-act="back"]'); await page.waitForFunction(() => document.getElementById('album').classList.contains('active'));
  await page.click('#a-collage'); await page.locator('.aitem').nth(0).click(); await page.locator('.aitem').nth(1).click(); await page.click('.pickbar .btn.solid');
  await page.waitForFunction(() => document.querySelector('#collage .ed-status').textContent.includes('2 张')); await settle();
  check(await fits() && await page.evaluate(() => { const r = document.querySelector('#collage .mk-actions').getBoundingClientRect(); return r.bottom <= innerHeight + 1; }), '拼图 on a computer screen'); await shot('collage-wide');
  check(await page.evaluate(() => window.__paidaoBack()) && await page.evaluate(() => document.getElementById('album').classList.contains('active')), 'back leads to the album, nothing kept');
  if (Object.keys(refused).length) console.log('  note refused requests:', JSON.stringify(refused));
  check(!errors.length, `no errors on the page ${errors.join(' | ')}`);
} finally { await browser.close(); server?.kill(); }
console.log(fails.length ? `${fails.length} 项没过` : '文字、边框、拼图走查全部通过');
process.exit(fails.length ? 1 : 0);

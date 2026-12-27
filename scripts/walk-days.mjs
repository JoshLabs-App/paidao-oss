// Walks the album the way a phone's own is looked through: a finger moves it up and down, a date over each day's
// photos stays at the top, and back from a photo it is where it was. Exit code 1 on a failure.
//   npm run walk:days [-- --shots <dir>] [-- --url <url>]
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
  const port = 35300 + Math.floor(Math.random() * 90);
  server = spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url))], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  base = `http://localhost:${port}/`;
  await new Promise((ok) => setTimeout(ok, 800));
}
const fails = [];
const check = (ok, what) => { console.log(ok ? '  ok  ' : '  FAIL', what); if (!ok) fails.push(what); };
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const [w, h] of [[390, 844], [1280, 800]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: true, isMobile: w < 500 });
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(base);
    // 72 photos on 6 days: 今天, 昨天, …, and one day of last year
    await page.evaluate(async () => {
      const { addItem } = await import('./album.js'), { canvasBlob, thumbOf } = await import('./files.js');
      const n = new Date(), day = (k) => new Date(n.getFullYear(), n.getMonth(), n.getDate() - k).getTime();
      for (let i = 0; i < 72; i++) {
        const d = Math.floor(i / 12), c = document.createElement('canvas'); c.width = 300; c.height = i % 3 ? 400 : 225;
        const g = c.getContext('2d'); g.fillStyle = `hsl(${i * 37} 45% ${40 + i % 5 * 8}%)`; g.fillRect(0, 0, 300, 400); g.fillStyle = '#eee'; g.beginPath(); g.arc(150, c.height / 2, 50, 0, 7); g.fill();
        const blob = await canvasBlob(c);
        await addItem({ type: 'photo', created: day(d === 5 ? 400 : d) + (d ? 6e7 : 1000) - i * 10, raw: blob, blob, thumb: await thumbOf(c, 300, c.height), preset: 'natural', mime: 'image/jpeg', name: `${i}.jpg`, imported: true });
      }
    });
    await page.reload(); await page.waitForTimeout(1200);
    await page.evaluate(() => document.getElementById('open-album').click());
    await page.waitForSelector('#a-grid .aitem'); await page.waitForTimeout(500);
    const shot = async (name) => { if (out) await page.screenshot({ path: join(out, `${name}-${w}.png`) }); };
    const days = await page.locator('#a-grid .photo-day').allTextContents();
    check(days.length === 6 && days[0] === '今天' && days[1] === '昨天' && /^(\d+年)?\d+月\d+日 星期.$/.test(days[2]) && /^\d+年/.test(days[5]), `${w}: a date over each day: ${days.join(' | ')}`);
    const look = await page.evaluate(() => { const r = [...document.querySelectorAll('#a-grid .aitem')].slice(0, 12).map((b) => b.getBoundingClientRect()); return { cols: r.filter((x) => x.top === r[0].top).length, first: r[0].top, square: Math.abs(r[0].width - r[0].height) < 1, wide: document.documentElement.scrollWidth - innerWidth }; });
    check(look.cols >= 3 && look.square && look.wide <= 0, `${w}: ${look.cols} squares in a row, nothing sticks out`);
    check(look.first < h * 0.72, `${w}: photos are seen at once (from ${Math.round(look.first)} px)`);
    await shot('top');
    const y = () => page.evaluate(() => scrollY);
    const top = () => page.evaluate(() => { const hs = [...document.querySelectorAll('#a-grid .photo-day')].filter((e) => e.getBoundingClientRect().top <= 1); return hs.length ? [hs.at(-1).textContent, document.elementFromPoint(30, 20).textContent] : []; });
    if (w < 500) {
      const cdp = await ctx.newCDPSession(page);
      for (let k = 0; k < 3; k++) await cdp.send('Input.synthesizeScrollGesture', { x: 200, y: 600, yDistance: -420, speed: 1600, gestureSourceType: 'touch' });
      check(await y() > 900 && await page.locator('#album.active').count() === 1, `a finger moves it (${Math.round(await y())} px), and opens nothing`);
    } else { await page.mouse.move(600, 500); await page.mouse.wheel(0, 700); await page.waitForTimeout(300); }
    const at = await top();
    check(at.length === 2 && at[0] === at[1], `${w}: the date stays at the top: ${at.join(' / ')}`);
    await shot('middle');
    const was = await y(), id = await page.evaluate(() => [...document.querySelectorAll('#a-grid .aitem')].find((b) => b.getBoundingClientRect().top > 250).dataset.id);
    await page.click(`#a-grid [data-id="${id}"]`); await page.waitForSelector('#edit.active'); await page.waitForTimeout(700);
    await page.click('#edit [data-act=back]'); await page.waitForSelector('#album.active'); await page.waitForTimeout(700);
    check(Math.abs(await y() - was) < 3, `${w}: back from a photo it is where it was (${Math.round(was)} → ${Math.round(await y())})`);
    await page.evaluate(() => scrollTo(0, 0)); await page.click('.album-more summary'); await page.waitForTimeout(200);
    check(await page.locator('.album-more').evaluate((e) => e.open && e.querySelectorAll('.switch:not([hidden])').length >= 2), `${w}: 保存设置 opens`);
    check(!errors.length, `${w}: no errors ${errors.join(' ')}`);
    await ctx.close();
  }
} finally { await browser.close(); server?.kill(); }
console.log(fails.length ? `${fails.length} failed` : 'all passed');
process.exit(fails.length ? 1 : 0);

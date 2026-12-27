// For the walks that measure colours (walk-lut, walk-tune, walk-shoot): the app in a headless Chrome
// whose camera is made up and shows the test chart of e2e-fixtures.mjs, eight colour patches along the
// top, so that every colour in the viewfinder, a photo, a video or the editor can be compared with what
// it has to be.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chart, png } from './e2e-fixtures.mjs';
import { likeAHand } from './walk-hand.mjs';
const lib = await import(pathToFileURL(join(homedir(), 'bin/flow-test-lib.mjs')).href);
const { chromium } = await import(pathToFileURL(lib.findPlaywright()).href);

/** The colours of the patches, left to right. */
export const PATCH = [[200, 40, 40], [40, 170, 60], [40, 70, 200], [220, 200, 50], [40, 190, 200], [190, 60, 190], [224, 172, 140], [128, 128, 128]];
export const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };

/** Counts what was checked and says at the end whether all of it held. */
export function checks() {
  const fails = [];
  return {
    check: (ok, what) => { console.log(ok ? '  ok  ' : '  FAIL', what); if (!ok) fails.push(what); },
    crashed: (e) => { console.error(e); fails.push(String(e)); },
    end() { console.log(fails.length ? `\n${fails.length} 项没过` : '\n全部通过'); process.exit(fails.length ? 1 : 0); },
  };
}

/** Largest difference between two lists of patches (null = not in the picture). */
export const off = (a, b) => { let m = 0, n = 0; a?.forEach((p, i) => { if (!p || !b?.[i]) return; n++; p.forEach((v, c) => { m = Math.max(m, Math.abs(v - b[i][c])); }); }); return n >= 4 ? m : Infinity; };
/** What a colour function (0..1 in, 0..1 out) makes of the patches. */
export const through = (patches, fn) => patches.map((p) => { if (!p) return null; const o = [0, 0, 0]; fn(p[0] / 255, p[1] / 255, p[2] / 255, o); return o.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255)); });

/**
 * Start the app. --url <address> takes a running one instead of the dev server, --shots <dir> keeps screenshots.
 * @param {{port:number, prefs?:object, size?:{width:number, height:number}, camera?:{w:number, h:number}, init?:Function, initArg?:any}} o
 *   port: the first of a hundred that belong to this walk alone (walks run side by side, and one that ends takes its server with it);
 *   prefs: what the app remembers from "last time"; init: more to run in the page before the app
 */
export async function openApp({ port, prefs = {}, size = { width: 390, height: 844 }, camera = { w: 960, h: 720 }, init = null, initArg = null }) {
  const out = arg('--shots');
  if (out) mkdirSync(out, { recursive: true });
  let base = arg('--url'), server = null;
  if (!base) {
    port += Math.floor(Math.random() * 90);
    server = spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url))], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
    base = `http://localhost:${port}/`;
    await new Promise((ok) => setTimeout(ok, 800));
  }
  // (a system without a UTF-8 language setting turns Chinese file names into "download")
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'], env: { ...process.env, LC_ALL: process.env.LC_ALL || 'C.UTF-8' } });
  const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: 2, hasTouch: true, acceptDownloads: true });
  await ctx.addInitScript(([url, w, h, saved]) => {
    // front and back camera are the same picture: the chart
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'), i = new Image(); let n = 0;
    i.src = url;
    const paint = () => { if (i.complete) { g.filter = window.__light || 'none'; g.drawImage(i, 0, 0, w, h); g.filter = 'none'; } g.fillStyle = n++ % 2 ? '#000' : '#fff'; g.fillRect(0, 0, 2, 2); };
    setInterval(paint, 40);
    window.__camera = c;
    navigator.mediaDevices.getUserMedia = async (want) => { if (!want.video) throw new DOMException('no', 'NotAllowedError'); return c.captureStream(25); };
    if (!localStorage.getItem('paidao.prefs')) localStorage.setItem('paidao.prefs', JSON.stringify(saved));
  }, [`data:image/png;base64,${png(960, 720, chart(960, 720)).toString('base64')}`, camera.w, camera.h, { ratio: '4:3', filter: 'natural', autoDownload: false, ...prefs }]);
  if (init) await ctx.addInitScript(init, initArg);
  const page = likeAHand(await ctx.newPage()), errors = [];
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => { errors.push(String(e)); console.log('  page error:', e.stack || e); });
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });

  const settle = (ms = 500) => page.waitForTimeout(ms);
  const load = async () => { await page.goto(base); await page.waitForFunction(() => document.querySelectorAll('#filters button').length > 10 && document.getElementById('video').videoWidth > 0); await settle(900); };
  /** The patches as a picture shows them: 'live' (viewfinder), 'photo' / 'raw' (newest, or `which` further back), 'editor', 'tile' (a filter's small picture), 'video'. */
  const read = (what, which) => page.evaluate(async ([w, a]) => {
    let src, W, H, x0 = 0, x1 = 1;
    if (w === 'live') { src = document.getElementById('view'); W = src.width; H = src.height; }
    if (w === 'editor') { src = document.querySelector('.ed-canvas'); W = src.width; H = src.height; }
    if (w === 'photo' || w === 'raw') { const { listItems } = await import('./album.js'), it = (await listItems()).filter((x) => x.type === 'photo')[a || 0]; src = await createImageBitmap(w === 'raw' ? it.raw : it.blob); W = src.width; H = src.height; }
    if (w === 'tile') { src = document.querySelector(`#filters [data-preset="${a}"] canvas`); if (!src) return null; W = src.width; H = src.height; }
    if (w === 'video') {
      const { listItems } = await import('./album.js'), it = (await listItems()).find((x) => x.type === 'video'), el = document.createElement('video');
      el.muted = true; el.src = URL.createObjectURL(it.blob);
      await new Promise((ok) => { el.onloadeddata = ok; setTimeout(ok, 4000); });
      el.currentTime = 0.6; await new Promise((ok) => { el.onseeked = ok; setTimeout(ok, 3000); });
      src = el; W = el.videoWidth; H = el.videoHeight;
    }
    // how much of the chart (4:3) is in the picture: the middle, cut to the picture's shape
    const shape = W / H, wide = Math.min(1, shape / (4 / 3)), tall = Math.min(1, (4 / 3) / shape);
    x0 = (1 - wide) / 2; x1 = 1 - x0;
    const y0 = (1 - tall) / 2, t = document.createElement('canvas'); t.width = t.height = 1;
    const g = t.getContext('2d', { willReadFrequently: true }), got = [];
    for (let k = 0; k < 8; k++) {
      const u = (k + 0.5) / 8, x = (u - x0) / (x1 - x0), y = (0.2 - y0) / tall;
      if (x < 0.03 || x > 0.97 || y < 0.02) { got.push(null); continue; }
      g.imageSmoothingEnabled = false;
      g.drawImage(src, Math.floor(x * W), Math.floor(y * H), 1, 1, 0, 0, 1, 1);
      got.push([...g.getImageData(0, 0, 1, 1).data.slice(0, 3)]);
    }
    return got;
  }, [what, which]);
  const text = (sel) => page.evaluate((s) => document.querySelector(s)?.textContent || '', sel);
  /** What the engine makes of the camera's picture with an edit, at the patches: the photo's own arithmetic, run in the page. */
  const wanted = (edit) => page.evaluate(async (e) => {
    const [{ renderEdit }, { lookStats }, { newEdit }] = await Promise.all([import('./core/lrextra.js'), import('./core/lrstats.js'), import('./core/lredit.js')]);
    const v = document.getElementById('view'), c = document.createElement('canvas'), W = v.width, H = v.height, cam = window.__camera, shape = W / H, w = Math.min(cam.width, cam.height * shape), h = w / shape;
    c.width = W; c.height = H;
    const g = c.getContext('2d'); g.drawImage(cam, (cam.width - w) / 2, (cam.height - h) / 2, w, h, 0, 0, W, H);
    const px = g.getImageData(0, 0, W, H);
    renderEdit(px.data, W, H, newEdit(e), { stats: lookStats(px.data, W, H), photo: [W, H] });
    const wide = Math.min(1, shape / (4 / 3)), tall = Math.min(1, (4 / 3) / shape), x0 = (1 - wide) / 2, y0 = (1 - tall) / 2;
    return Array.from({ length: 8 }, (_, k) => {
      const x = ((k + 0.5) / 8 - x0) / wide, y = (0.2 - y0) / tall;
      if (x < 0.03 || x > 0.97 || y < 0.02) return null;
      const j = (Math.floor(y * H) * W + Math.floor(x * W)) * 4;
      return [px.data[j], px.data[j + 1], px.data[j + 2]];
    });
  }, edit);
  return {
    browser, ctx, page, errors, settle, load, read, text, wanted, base,
    shot: async (name) => { if (out) await page.screenshot({ path: join(out, `${name}.png`) }); },
    /** Wait for a message that matches, and say what it is. */
    toast: async (re) => { await page.waitForFunction((r) => new RegExp(r).test(document.getElementById('toast').textContent), re.source, { timeout: 15000 }).catch(() => {}); return text('#toast'); },
    clearToast: () => page.evaluate(() => { document.getElementById('toast').textContent = ''; }),
    names: () => page.evaluate(() => [...document.querySelectorAll('#filters [data-preset]')].map((b) => b.getAttribute('aria-label'))),
    idOf: (name) => page.evaluate((n) => [...document.querySelectorAll('#filters [data-preset]')].find((b) => b.getAttribute('aria-label') === n)?.dataset.preset || null, name),
    /** Press an arrow key on a slider so many times ('Shift+ArrowRight' = ten steps). */
    slide: async (sel, key, times) => { await page.focus(`${sel} .ed-track`); for (let i = 0; i < times; i++) await page.keyboard.press(key); },
    close: async () => { await browser.close(); server?.kill(); },
  };
}

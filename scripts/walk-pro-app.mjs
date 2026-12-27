// Walks the camera's 专业 mode as it runs inside the Android app, in a headless Chrome. The app is
// a made-up one: window.PaidaoNative says there is a back camera that changes lenses by itself, and
// window.PaidaoCam speaks NativeCamera.kt's side of the talk (web/nativecam.js): it sends H.264
// frames, says what the camera can be set to, takes "pro" commands and makes its picture brighter
// or darker accordingly. Then photos at full size, the lamp, a tap to focus, 60 pictures a second and
// the volume keys. Walked three times: with today's app, with one that knows 专业 and nothing newer, and
// with one from before that; both older ones must go on working with the new page. The real app is checked
// on a phone or an emulator with scripts/device-nativecam.mjs. Exit code 1 on a failure.
//   npm run walk:pro-app [-- --shots <dir>] [-- --url <url>]
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { likeAHand } from './walk-hand.mjs';
const lib = await import(pathToFileURL(join(homedir(), 'bin/flow-test-lib.mjs')).href);
const { chromium } = await import(pathToFileURL(lib.findPlaywright()).href);
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const out = arg('--shots');
if (out) mkdirSync(out, { recursive: true });
let base = arg('--url'), server = null;
if (!base) {
  const port = 35600 + Math.floor(Math.random() * 90);
  server = spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url))], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  base = `http://localhost:${port}/`;
  await new Promise((ok) => setTimeout(ok, 800));
}
const fails = [];
const check = (ok, what) => { console.log(ok ? '  ok  ' : '  FAIL', what); if (!ok) fails.push(what); };

/** Runs in the page before anything else: the app around it. */
function fakeApp(o) {
  // what NativeCamera.kt reports for a phone's back camera
  const RAW = { manual: true, ae: [0, 1, 2, 3], af: [0, 1, 3, 4], awb: [0, 1, 2, 3, 5, 6, 8], ev: { min: -20, max: 20, step: 0.1 }, time: { min: 83333, max: 30e9 }, iso: { min: 50, max: 3200 }, near: 10, calibration: 1 };
  const AUTO = { time: 0, iso: 0, ev: 0, awb: 1, focus: -1 };
  const T = window.__app = { got: [], opens: 0, closes: 0, gum: 0, web: [], state: { ...AUTO }, asked: [], error: null, opened: [], more: [], refuse: false };
  const NEW = !o.old && !o.before; // today's app
  const cams = [
    { id: '0', facing: 'environment', f: 6.3, w: 9.8, h: 7.35, lenses: [{ f: 2.2, w: 6.4, h: 4.8 }, { f: 6.3, w: 9.8, h: 7.35 }, { f: 18.6, w: 5.6, h: 4.2 }] },
    { id: '1', facing: 'user', f: 3.3, w: 5.1, h: 3.8, lenses: [] },
  ];
  // the bridge answers '' to whatever else the page asks of the app
  const bridge = { info: () => JSON.stringify({ versionName: '1.0.999', versionCode: 9999, bundleId: 'walk' }), cameras: () => JSON.stringify(cams), saveBegin: () => '', shutterKeys: NEW ? (on) => { T.keys = on; } : undefined };
  window.PaidaoNative = new Proxy(bridge, { get: (t, k) => (k in t ? t[k] : typeof k === 'string' ? () => { T.asked.push(k); return ''; } : undefined) });

  const c = document.createElement('canvas'); c.width = 960; c.height = 720;
  const g = c.getContext('2d');
  let enc = null, timer = null, gen = 0, n = 0, key = true;
  const tell = (m) => setTimeout(() => window.PaidaoCam.onmessage?.({ data: m instanceof ArrayBuffer ? m : JSON.stringify(m) }), 0);
  // the sensor's own picture lies on its side in a phone: red is on its left (the top of the upright picture), blue on its right
  const lying = o.turn ? (q, w, h) => { q.fillStyle = '#c02020'; q.fillRect(0, 0, w * 0.1, h); q.fillStyle = '#2040c0'; q.fillRect(w * 0.9, 0, w * 0.1, h); q.fillStyle = '#20a040'; q.fillRect(w * 0.45, 0, w * 0.1, h * 0.1); } : () => {};
  const draw = () => {
    const s = T.state, stops = s.time > 0 ? Math.log2((s.time / 1e7) * (s.iso / 320)) : s.ev * RAW.ev.step; // brighter with a longer exposure, a higher ISO, or more 曝光
    const v = Math.round(Math.min(255, Math.max(0, 110 * 2 ** (stops / 3))));
    g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(0, 0, 960, 720);
    lying(g, 960, 720);
    g.fillStyle = n % 2 ? '#000' : '#fff'; g.fillRect(0, 0, 4, 4); // so that every frame is new
  };
  window.PaidaoCam = {
    onmessage: null,
    postMessage(text) {
      const m = JSON.parse(text);
      if (m.cmd === 'open') {
        T.opens++; T.at = performance.now(); gen = m.gen; T.state = { ...AUTO }; key = true; T.opened.push(m); T.still = NEW && m.still;
        const mine = gen;
        enc = new VideoEncoder({
          output: (chunk) => {
            if (mine !== gen) return;
            const buf = new ArrayBuffer(16 + chunk.byteLength), head = new DataView(buf);
            head.setInt32(0, mine); head.setInt32(4, chunk.type === 'key' ? 1 : 0); head.setFloat64(8, chunk.timestamp);
            chunk.copyTo(new Uint8Array(buf, 16));
            tell(buf);
          },
          error: (e) => { T.error = String(e); },
        });
        enc.configure({ codec: 'avc1.42001f', width: 960, height: 720, framerate: 25, latencyMode: 'realtime', avc: { format: 'annexb' } });
        tell({ t: 'opened', gen, w: 960, h: 720, rotation: o.turn || 0, min: 0.6, max: 10, ...(o.old ? {} : { pro: RAW }), ...(NEW ? { can: { still: true, torch: true, point: true, fps: 60 }, still: T.still, fps: m.fps } : {}) });
        timer = setInterval(() => {
          draw();
          const f = new VideoFrame(c, { timestamp: n * 40000 });
          enc.encode(f, { keyFrame: key || n % 25 === 0 }); key = false; f.close(); n++;
          if (!o.old && n % 12 === 0) tell({ t: 'now', gen, time: T.state.time || 1e7, iso: T.state.iso || 320, focus: T.state.focus >= 0 ? T.state.focus : 2, ...(NEW ? { f: 1.68, mm: 6.3 } : {}) });
        }, 40);
      } else if (m.cmd === 'pro') {
        T.got.push(m);
        if (o.old) return; // an app from before 专业 does not know the word
        setTimeout(() => {
          T.state = { time: m.time, iso: m.iso, ev: m.ev, awb: m.awb, focus: m.focus };
          tell({ t: 'pro', gen, seq: m.seq, ok: true, exp: m.time > 0 && m.iso > 0, awb: m.awb, focus: m.focus >= 0 });
        }, 60);
      } else if (m.cmd === 'still') {
        T.more.push(m);
        if (T.refuse) { tell({ t: 'still', gen, seq: m.seq, msg: 'failed 0' }); return; }
        const k = document.createElement('canvas'), q = k.getContext('2d'), side = o.turn % 180 !== 0, mine = gen; k.width = side ? 3000 : 4000; k.height = side ? 4000 : 3000;
        q.translate(k.width / 2, k.height / 2); q.rotate((o.turn || 0) * Math.PI / 180); q.translate(-2000, -1500); q.fillStyle = '#888'; q.fillRect(0, 0, 4000, 3000); lying(q, 4000, 3000);
        k.toBlob(async (b) => {
          const { buildExif, insertExif } = await import('./core/exif.js'), d = insertExif(new Uint8Array(await b.arrayBuffer()), buildExif({ model: 'Phone 9', exposureTime: 1 / 60, iso: 125, fNumber: 1.68, focalLength: 6.3 }));
          const buf = new ArrayBuffer(16 + d.length), head = new DataView(buf); head.setInt32(0, mine); head.setInt32(4, 2); head.setFloat64(8, m.seq); new Uint8Array(buf, 16).set(d); tell(buf);
        }, 'image/jpeg', 0.9);
      } else if (m.cmd === 'torch' || m.cmd === 'point') T.more.push({ ...m, at: performance.now() });
      else if (m.cmd === 'key') key = true;
      else if (m.cmd === 'close') {
        T.closes++; clearInterval(timer); timer = null; gen = -1;
        try { enc?.close(); } catch { /* already closed */ }
        enc = null;
        tell({ t: 'closed' });
      }
    },
  };

  // the front camera is the browser's, and can be set by hand the way Chrome on Android says
  const MODES = ['continuous', 'manual'];
  const FRONT = { exposureMode: MODES, exposureTime: { min: 0.8, max: 300000, step: 0.1 }, iso: { min: 50, max: 3200, step: 1 }, exposureCompensation: { min: -2, max: 2, step: 1 / 3 },
    whiteBalanceMode: MODES, colorTemperature: { min: 2850, max: 7500, step: 50 }, focusMode: MODES, focusDistance: { min: 0.1, max: 1e12, step: 0.01 } };
  const fc = document.createElement('canvas'); fc.width = 720; fc.height = 960;
  const fg = fc.getContext('2d');
  let fn = 0;
  setInterval(() => { fg.fillStyle = '#777'; fg.fillRect(0, 0, 720, 960); fg.fillStyle = fn++ % 2 ? '#000' : '#fff'; fg.fillRect(0, 0, 4, 4); }, 40);
  navigator.mediaDevices.getUserMedia = async (want) => {
    if (!want.video) throw new DOMException('no', 'NotAllowedError');
    T.gum++;
    const stream = fc.captureStream(25), tr = stream.getVideoTracks()[0], own = tr.getSettings.bind(tr);
    let now = { exposureMode: 'continuous', whiteBalanceMode: 'continuous', focusMode: 'continuous', exposureTime: 100, iso: 320, facingMode: 'user' };
    tr.getCapabilities = () => FRONT;
    tr.getSettings = () => ({ ...own(), ...now });
    tr.applyConstraints = async ({ advanced }) => { T.web.push(advanced); for (const set of advanced) now = { ...now, ...set }; };
    return stream;
  };
}

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
async function open(o) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
  await ctx.addInitScript(fakeApp, o);
  const page = likeAHand(await ctx.newPage());
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const app = (f) => page.evaluate(f);
  const ready = () => page.waitForFunction(() => document.getElementById('video')?.videoWidth > 0 && document.getElementById('stage').clientHeight > 50, null, { timeout: 15000 });
  const settle = () => page.waitForTimeout(450);
  return {
    ctx, page, errors, app, ready, settle,
    label: (key) => page.evaluate((k) => document.querySelector(`#pro-row [data-pro=${k}] b`)?.textContent ?? null, key),
    last: () => page.evaluate(() => { const m = window.__app.got.at(-1); return m ? { time: m.time, iso: m.iso, ev: m.ev, awb: m.awb, focus: m.focus } : null; }),
    press: async (key, times = 1) => { await page.focus('#pro-slider .ed-track'); for (let i = 0; i < times; i++) await page.keyboard.press(key); await page.waitForTimeout(450); },
    /** How bright the viewfinder's picture is, 0–255. */
    bright: () => page.evaluate(() => {
      const v = document.getElementById('video'), k = document.createElement('canvas'); k.width = k.height = 8;
      const q = k.getContext('2d'); q.drawImage(v, v.videoWidth / 2 - 40, v.videoHeight / 2 - 40, 80, 80, 0, 0, 8, 8);
      const d = q.getImageData(0, 0, 8, 8).data; let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += d[i];
      return sum / 64;
    }),
    flip: async () => {
      const n = await page.evaluate(() => window.__app.opens + window.__app.gum);
      await page.click('#cam-flip');
      await page.waitForFunction((x) => window.__app.opens + window.__app.gum > x, n);
      await ready(); await page.waitForTimeout(500);
    },
  };
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const AUTO = { time: 0, iso: 0, ev: 0, awb: 1, focus: -1 };

try {
  // ---------- an app that knows 专业 ----------
  let w = await open({ before: true });
  await w.page.goto(base);
  const can = await w.page.evaluate(async () => typeof VideoEncoder === 'function' && (await VideoEncoder.isConfigSupported({ codec: 'avc1.42001f', width: 960, height: 720, avc: { format: 'annexb' } })).supported);
  if (!can) throw new Error('this Chrome cannot make H.264 pictures, so the made-up app has nothing to send');
  await w.ready();
  let t = await w.app(() => ({ opens: window.__app.opens, gum: window.__app.gum, got: window.__app.got.length, error: window.__app.error, ms: Math.round(performance.now() - window.__app.at) }));
  check(t.opens === 1 && t.gum === 0 && !t.error, `in the app the back camera is the app's own, and its picture shows (${JSON.stringify(t)})`);
  check(await w.page.isVisible('#cam-pro') && !(await w.page.isVisible('#pro-row')), 'the 专业 button shows');
  check(t.got === 0, 'nothing is sent to the app before anything is touched');
  await w.page.click('#cam-pro'); await w.page.waitForTimeout(350);
  const items = await w.page.evaluate(() => [...document.querySelectorAll('#pro-row button')].map((b) => `${b.dataset.pro}:${b.querySelector('b')?.textContent ?? ''}`));
  check(items.join(' ') === 'ev:0 shutter:自动 iso:自动 wb:自动 focus:自动 reset:', `专业 opens the row: ${items.join(' ')}`);
  const dark = await w.bright();
  const filter = () => w.page.evaluate(() => [...document.querySelectorAll('#filters button')].findIndex((b) => b.classList.contains('on')));
  const was = await filter();

  await w.page.click('#pro-row [data-pro=shutter]'); await w.page.waitForTimeout(300);
  await w.press('ArrowRight', 6); // six third-stops slower than the 1/100 the camera was using
  let m = await w.last();
  check(same(m, { ...AUTO, time: 40000000, iso: 320 }), `快门速度 by hand reaches the app in its own numbers: ${JSON.stringify(m)}`);
  check((await w.label('shutter')) === '1/25' && (await w.label('iso')) === 'ISO 320', `the row shows ${await w.label('shutter')} and ${await w.label('iso')} (感光度 pinned at what the camera was using)`);
  await w.page.waitForTimeout(600);
  const bright = await w.bright();
  check(bright > dark + 15, `the picture follows: ${Math.round(dark)} bright on automatic, ${Math.round(bright)} with the longer exposure`);
  check(await w.page.evaluate(() => document.querySelector('#pro-row [data-pro=ev]').classList.contains('idle')), '曝光 is dimmed while the exposure is by hand');
  if (out) await w.page.screenshot({ path: join(out, 'app-shutter.png') });

  await w.page.click('#pro-row [data-pro=wb]'); await w.page.waitForTimeout(300);
  await w.press('ArrowRight', 1);
  m = await w.last();
  const wb = await w.label('wb');
  check(m.awb === 6 && wb === '阴天' && (await w.page.evaluate(() => document.querySelector('#pro-slider .ed-slider-val')?.textContent)) === '阴天', `白平衡 is the phone's own settings, by name: ${wb} (mode ${m.awb})`);
  await w.press('ArrowLeft', 6); // the slider has as many steps as there are settings: it stops at the first
  check((await w.last()).awb === 2 && (await w.label('wb')) === '白炽灯', `its first setting is ${await w.label('wb')}`);
  await w.press('ArrowRight', 6);
  check((await w.last()).awb === 8 && (await w.label('wb')) === '阴影', `its last setting is ${await w.label('wb')}`);
  if (out) await w.page.screenshot({ path: join(out, 'app-wb.png') });

  await w.page.click('#pro-row [data-pro=focus]'); await w.page.waitForTimeout(300);
  await w.press('Shift+ArrowRight', 22);
  check((await w.last()).focus === 0 && (await w.label('focus')) === '无限远', `对焦 at the far end: ${await w.label('focus')}, ${(await w.last()).focus} dioptres`);
  await w.press('Shift+ArrowLeft', 22);
  check((await w.last()).focus === 10 && (await w.label('focus')) === '10 厘米', `对焦 at the near end: ${await w.label('focus')}, ${(await w.last()).focus} dioptres`);

  // the front camera is the browser's: what was set goes along, and comes back
  await w.flip();
  t = await w.app(() => ({ closes: window.__app.closes, gum: window.__app.gum, web: window.__app.web.at(-1) }));
  check(t.closes === 1 && t.gum === 1 && t.web?.some((s) => s.exposureMode === 'manual' && s.iso === 320) && t.web.some((s) => s.colorTemperature === 7500) && t.web.some((s) => s.focusDistance === 0.1),
    `turned to the front camera, the settings go along: ${JSON.stringify(t.web)}`);
  check((await w.label('wb')) === '7500K', `there 白平衡 is a temperature: ${await w.label('wb')}`);
  const before = await w.app(() => window.__app.got.length);
  await w.flip();
  m = await w.last();
  check((await w.app(() => window.__app.opens)) === 2 && (await w.app(() => window.__app.got.length)) === before + 1 && same(m, { time: 40000000, iso: 320, ev: 0, awb: 8, focus: 10 }),
    `back on the app's camera, it is set again in one go: ${JSON.stringify(m)}`);
  check((await w.label('wb')) === '阴影' && (await w.label('shutter')) === '1/25', 'and the row shows the same as before');

  await w.page.click('#pro-row [data-pro=reset]'); await w.settle();
  m = await w.last();
  const labels = await Promise.all(['ev', 'shutter', 'iso', 'wb', 'focus'].map((k) => w.label(k)));
  check(same(m, AUTO) && labels.join(' ') === '0 自动 自动 自动 自动', `全部自动: ${JSON.stringify(m)}, the row shows ${labels.join(' ')}`);
  await w.page.waitForTimeout(600);
  const again = await w.bright();
  check(Math.abs(again - dark) < 12, `the picture is as bright as at the start again (${Math.round(again)})`);
  check((await filter()) === was, `the filter was left alone by all of this (number ${was})`);
  const fits = await w.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.getElementById('pro-row').scrollWidth <= document.getElementById('pro-row').clientWidth);
  check(fits, '390 wide: nothing sticks out sideways');
  await w.page.click('#cam-pro'); await w.settle();
  check(!(await w.page.isVisible('#pro-row')) && !(await w.app(() => window.__app.error)), 'closing 专业 puts the row away; the camera kept running');
  await w.page.click('#stage', { position: { x: 100, y: 100 } }); await w.settle();
  check(!(await w.page.isVisible('#focus-mark')) && !(await w.page.isVisible('#cam-light')) && !(await w.app(() => window.__app.more.length)), 'it has no lamp and no place to focus on: neither is offered, nothing it does not know is sent');
  await w.page.click('#cam-set'); check(!(await w.page.isVisible('#camset [data-set=full]')) && !(await w.page.isVisible('#camset [data-value="60"]')), 'nor 全分辨率, nor 60 pictures a second'); await w.page.click('#camset-close');
  check(w.errors.length === 0, `no page errors ${w.errors.join(' | ')}`);
  await w.ctx.close();

  // ---------- an app from before 专业, with this page ----------
  w = await open({ old: true });
  await w.page.goto(base); await w.ready();
  t = await w.app(() => ({ opens: window.__app.opens, gum: window.__app.gum, got: window.__app.got.length, error: window.__app.error }));
  check(t.opens === 1 && t.gum === 0 && !t.error, `an older app: its camera still opens and shows its picture (${JSON.stringify(t)})`);
  check(!(await w.page.isVisible('#cam-pro')) && !(await w.page.isVisible('#pro-row')) && t.got === 0, 'no 专业 button there, and nothing it does not know is sent to it');
  await w.flip(); // the front camera can be set by hand
  check(await w.page.isVisible('#cam-pro'), 'on its front camera (the browser\'s) 专业 shows');
  await w.page.click('#cam-pro'); await w.page.waitForTimeout(350);
  await w.page.click('#pro-row [data-pro=iso]'); await w.page.waitForTimeout(300);
  await w.press('ArrowRight', 2);
  check((await w.label('iso')) === 'ISO 500', `感光度 set there: ${await w.label('iso')}`);
  await w.flip();
  t = await w.app(() => ({ opens: window.__app.opens, got: window.__app.got.length, error: window.__app.error }));
  check(t.opens === 2 && t.got === 0 && !t.error && !(await w.page.isVisible('#cam-pro')) && !(await w.page.isVisible('#pro-row')), 'back on the older app\'s camera: the button and the row are gone, nothing was sent to it');
  check(w.errors.length === 0, `no page errors ${w.errors.join(' | ')}`);
  await w.ctx.close();

  // ---------- today's app; its sensor lies on its side, as in a phone ----------
  w = await open({ turn: 90 });
  await w.ctx.addInitScript(() => { if (!localStorage.getItem('paidao.prefs')) localStorage.setItem('paidao.prefs', JSON.stringify({ ratio: '3:4', filter: 'natural', autoDownload: false })); });
  await w.page.goto(base); await w.ready(); await w.settle();
  const { page } = w, more = () => w.app(() => window.__app.more.splice(0));
  const newest = (n) => page.evaluate(async (k) => {
    const { listItems } = await import('./album.js'), { readExif } = await import('./core/exif.js'); let list;
    for (const t0 = performance.now(); ((list = await listItems()).length <= k || list[0].stale) && performance.now() - t0 < 15000;) await new Promise((ok) => setTimeout(ok, 50));
    const it = list[0], b = await createImageBitmap(it.blob), q = new OffscreenCanvas(b.width, b.height).getContext('2d'); q.drawImage(b, 0, 0);
    const at = (x, y) => [...q.getImageData(Math.floor(x * b.width), Math.floor(y * b.height), 1, 1).data].slice(0, 3);
    return { n: list.length, w: b.width, h: b.height, top: at(0.5, 0.05), bottom: at(0.5, 0.95), right: at(0.95, 0.5), exif: readExif(new Uint8Array(await it.blob.arrayBuffer())) };
  }, n);
  const red = (p) => p[0] > 140 && p[1] < 80, blue = (p) => p[2] > 140 && p[0] < 80, green = (p) => p[1] > 120 && p[0] < 80;
  t = await w.app(() => ({ opened: window.__app.opened[0], keys: window.__app.keys }));
  check(t.opened.fps === 30 && t.opened.still === false && t.keys === true, `today's app: opened for 30 pictures a second without photos at full size, the volume keys are the shutter (${JSON.stringify(t)})`);
  await page.click('#shutter'); let pic = await newest(0);
  check(pic.w === 720 && pic.h === 960 && red(pic.top) && blue(pic.bottom) && green(pic.right), `a photo from its picture stands upright (${pic.w} × ${pic.h})`);
  check(Math.abs(pic.exif?.fNumber - 1.68) < 0.01 && Math.abs(pic.exif.focalLength - 6.3) < 0.05 && pic.exif.iso === 320 && Math.abs(pic.exif.exposureTime - 0.01) < 1e-4, `and says how it was taken (f/${pic.exif?.fNumber}, ${pic.exif?.focalLength} mm, ISO ${pic.exif?.iso}, ${pic.exif?.exposureTime} s)`);
  check(!(await more()).length, 'no photo at full size was asked for');

  // 全分辨率
  await page.click('#cam-set'); await page.click('#camset label:has([data-set=full])'); await page.click('#camset-close');
  await page.waitForFunction(() => window.__app.opens === 2 && document.getElementById('video').videoWidth > 0); await w.settle();
  check((await w.app(() => window.__app.opened.at(-1).still)) === true, '全分辨率 on: the camera is opened again, for photos too');
  await page.click('#shutter'); pic = await newest(1);
  check(pic.w === 3000 && pic.h === 4000 && red(pic.top) && blue(pic.bottom) && green(pic.right) && pic.exif.model === 'Phone 9' && pic.exif.iso === 125, `the photo is the camera's own (${pic.w} × ${pic.h}, ${pic.exif?.model}, ISO ${pic.exif?.iso})`);
  if (out) await page.screenshot({ path: join(out, 'app-full.png') });
  await w.app(() => { window.__app.refuse = true; });
  await page.click('#shutter'); pic = await newest(2);
  check(pic.w === 720 && red(pic.top), `one the app could not take: the picture instead (${pic.w} × ${pic.h})`);
  await w.app(() => { window.__app.refuse = false; }); await more();

  // the lamp
  await page.click('#cam-light'); await page.click('#shutter'); pic = await newest(3); let l = await more();
  check(l.map((x) => `${x.cmd}${x.on ?? ''}`).join(' ') === 'torchtrue still torchfalse' && pic.exif.flash === true, `闪光: ${l.map((x) => `${x.cmd} ${x.on ?? ''}`).join(', ')}`);
  await page.click('#cam-light'); await w.settle(); l = await more();
  check(l.length === 1 && l[0].on === true, '常亮: on'); await page.click('#cam-light'); await w.settle(); l = await more();
  check(l.length === 1 && l[0].on === false, 'off');

  // a tap on the picture: the photo, and no focusing; in 视频 the place, on the sensor
  const box = await page.evaluate(() => { const r = document.getElementById('stage').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  let n0 = (await newest(-1)).n;
  await page.mouse.click(box.x + box.w * 0.25, box.y + box.h * 0.6); pic = await newest(n0); l = await more();
  check(pic.n === n0 + 1 && !l.some((x) => x.cmd === 'point') && !(await page.isVisible('#focus-mark')), '照片: a tap on the picture takes one photo, the focus is left alone');
  n0 = pic.n;
  await page.click('#modes [data-mode=video]'); await w.settle(); await more();
  Object.assign(box, await page.evaluate(() => { const r = document.getElementById('stage').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }));
  await page.mouse.click(box.x + box.w * 0.25, box.y + box.h * 0.6); await page.waitForTimeout(250); l = await more();
  check(l.length === 1 && Math.abs(l[0].x - 0.6) < 0.01 && Math.abs(l[0].y - 0.75) < 0.01 && l[0].lock === false && await page.isVisible('#focus-mark'), `a tap at 25 % / 60 % of the upright picture is ${l[0]?.x.toFixed(2)} / ${l[0]?.y.toFixed(2)} on the sensor`);
  if (out) await page.screenshot({ path: join(out, 'app-focus.png') });
  await page.waitForTimeout(5200); l = await more();
  check(l.length === 1 && l[0].x === undefined && !(await page.isVisible('#focus-mark')), 'after 5 seconds the camera does it by itself again');
  await page.click('#modes [data-mode=photo]'); await w.settle(); await more();
  Object.assign(box, await page.evaluate(() => { const r = document.getElementById('stage').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }));
  await page.mouse.move(box.x + box.w * 0.5, box.y + box.h * 0.5); await page.mouse.down(); await page.waitForTimeout(700); await page.mouse.up(); await page.waitForTimeout(900); l = await more();
  check(l.length === 2 && !l[0].lock && l[1].lock && l[1].x === l[0].x && await page.evaluate(() => document.getElementById('focus-mark').classList.contains('locked')), `held: focused, then locked (${l.map((x) => x.lock).join(', ')})`);
  if (out) await page.screenshot({ path: join(out, 'app-lock.png') });
  await page.waitForTimeout(5000);
  check(!(await more()).length && await page.isVisible('#focus-mark'), 'locked it stays');
  check((await newest(-1)).n === n0, 'holding took no photo');
  const press = async () => { await page.mouse.move(box.x + box.w * 0.5 + 8, box.y + box.h * 0.5); await page.mouse.down(); await page.waitForTimeout(700); await page.mouse.up(); await page.waitForTimeout(900); };
  await press(); l = await more();
  check(l.length === 1 && l[0].x === undefined && !(await page.isVisible('#focus-mark')), 'the mark held again: by itself again');
  await press(); await more();
  await page.mouse.click(box.x + box.w * 0.5, box.y + box.h * 0.5); pic = await newest(n0); l = await more();
  check(pic.n === n0 + 1 && !l.some((x) => x.cmd === 'point') && await page.isVisible('#focus-mark'), 'a tap while locked: one photo, still locked');
  await page.click('#zooms button:nth-child(3)'); await w.settle(); l = await more();
  check(l.length === 1 && l[0].x === undefined && !(await page.isVisible('#focus-mark')), 'another lens: by itself again');
  const strip = () => page.evaluate(() => document.querySelector('#filters .on').dataset.preset), f0 = await strip();
  await page.evaluate(([x, y]) => { const s = document.getElementById('stage'), tt = (dx) => new Touch({ identifier: 1, target: s, clientX: x + dx, clientY: y }), p = (n, dx) => s.dispatchEvent(new PointerEvent(n, { pointerId: 5, isPrimary: true, clientX: x + dx, clientY: y, bubbles: true }));
    p('pointerdown', 0); s.dispatchEvent(new TouchEvent('touchstart', { touches: [tt(0)], changedTouches: [tt(0)] })); p('pointermove', -40); p('pointermove', -90); p('pointerup', -90); s.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [tt(-90)] })); }, [box.x + box.w / 2, box.y + box.h / 2]);
  await w.settle();
  check(!(await more()).length && (await strip()) !== f0, 'a swipe chooses another filter and does not focus');

  // the volume keys
  let k0 = (await newest(-1)).n;
  await page.evaluate(() => { window.__paidaoShutter(true); setTimeout(() => window.__paidaoShutter(false), 120); }); pic = await newest(k0);
  check(pic.n === k0 + 1, 'a volume key takes a photo');
  await page.evaluate(() => window.__paidaoShutter(true)); await page.waitForTimeout(1500); await page.evaluate(() => window.__paidaoShutter(false));
  await page.waitForFunction(() => /都存好了/.test(document.getElementById('toast').textContent), null, { timeout: 20000 }); pic = await newest(k0 + 1);
  check(pic.n >= k0 + 4, `held it is 连拍 (${pic.n - k0 - 1} photos)`);
  await page.click('#cam-set'); k0 = pic.n; await page.evaluate(() => { window.__paidaoShutter(true); window.__paidaoShutter(false); }); await page.waitForTimeout(900);
  check((await newest(-1)).n === k0, 'not while a sheet is open'); await page.click('#camset-close');
  await page.click('#cam-modules'); await page.click('#modules [data-module=pose]'); await w.settle(); check((await w.app(() => window.__app.keys)) === false, 'away from the camera they are the volume again');
  await page.click('#gallery .nav-back'); await w.ready(); await w.settle();

  // a video with 60 pictures a second
  await page.click('#modes [data-mode=video]'); await w.settle(); const opens = await w.app(() => window.__app.opens);
  await page.click('#cam-video'); await page.click('#camset [data-set=fps] [data-value="60"]'); await page.click('#camset-close');
  await page.waitForFunction((n) => window.__app.opens > n && document.getElementById('video').videoWidth > 0, opens); await w.settle();
  check((await w.app(() => window.__app.opened.at(-1).fps)) === 60, 'a video with 60 pictures a second: the camera is opened for that');
  await page.evaluate(() => window.__paidaoShutter(true)); await page.evaluate(() => window.__paidaoShutter(false)); await page.waitForTimeout(1200);
  check(await page.evaluate(() => document.getElementById('camera').classList.contains('recording')), 'a volume key starts the recording');
  await page.evaluate(() => { window.__paidaoShutter(true); window.__paidaoShutter(false); }); await page.waitForFunction(() => !document.getElementById('camera').classList.contains('recording'));
  check(true, 'and ends it');
  await page.click('#modes [data-mode=photo]'); await page.waitForFunction(() => window.__app.opened.at(-1).fps === 30 && document.getElementById('video').videoWidth > 0);
  check(w.errors.length === 0 && !(await w.app(() => window.__app.error)), `no page errors ${w.errors.join(' | ')}`);
  await w.ctx.close();

  if (fails.length) process.exitCode = 1;
  console.log(fails.length ? `\n${fails.length} failed` : '\nall passed');
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally { await browser.close(); server?.kill(); }

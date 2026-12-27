// Walks 星空 / 延时 / 流动 in a headless Chrome with a made-up camera: a dark noisy sky with faint stars, a light
// that moves, running water beside a rock. Looks at the saved photo and video, not only at the buttons.
//   npm run walk:scenes [-- --shots <dir>] [-- --url <url>] [-- --part <name>]
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { homedir, cpus } from 'node:os';
import { join } from 'node:path';
import { likeAHand } from './walk-hand.mjs';
const lib = await import(pathToFileURL(join(homedir(), 'bin/flow-test-lib.mjs')).href);
const { chromium } = await import(pathToFileURL(lib.findPlaywright()).href);
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const out = arg('--shots');
if (out) mkdirSync(out, { recursive: true });
let base = arg('--url'), server = null;
if (!base) {
  const port = 36400 + Math.floor(Math.random() * 90);
  server = spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url))], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  base = `http://localhost:${port}/`;
  await new Promise((ok) => setTimeout(ok, 800));
}
const fails = [];
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const only = arg('--part');
/** One part of the walk, in a browser page of its own; the parts run side by side, no more of them than this computer has breath for (how many frames get stacked hangs on it). */
let turn = 0, going = 0;
const AT_ONCE = Math.max(2, cpus().length - 2), queue = [];
async function part(name, walk) {
  if (only && only !== name) return;
  if (arg('--url')) await new Promise((ok) => setTimeout(ok, 22000 * turn++)); // the site takes about 300 requests in 10 s from one network
  else if (going >= AT_ONCE) await new Promise((ok) => queue.push(ok)); else going++;
  try { await alone(name, walk); } finally { if (queue.length) queue.shift()(); else going--; }
}
async function alone(name, walk) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
  await ctx.addInitScript(() => {
    const MODES = ['continuous', 'manual'], W = 720, H = 960;
    const fresh = () => ({ exposureMode: 'continuous', whiteBalanceMode: 'continuous', focusMode: 'continuous', exposureTime: 300, iso: 800, exposureCompensation: 0, colorTemperature: 5000, focusDistance: 2 });
    const T = window.__t = { what: 'water', light: 1, now: fresh(), calls: 0, caps: {
      exposureMode: MODES, exposureTime: { min: 0.8, max: 10000, step: 0.1 }, iso: { min: 50, max: 3200, step: 1 }, exposureCompensation: { min: -2, max: 2, step: 1 / 3 },
      whiteBalanceMode: MODES, colorTemperature: { min: 2850, max: 7500, step: 50 }, focusMode: MODES, focusDistance: { min: 0.1, max: 1e12, step: 0.01 }, torch: true } };
    const c = T.canvas = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d'), noise = [];
    for (let k = 0; k < 6; k++) { // six grains of a sensor in the dark
      const n = document.createElement('canvas'); n.width = n.height = 240;
      const q = n.getContext('2d'), d = q.createImageData(240, 240);
      for (let i = 0; i < d.data.length; i += 4) { const v = Math.random() * 60; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; }
      q.putImageData(d, 0, 0); noise.push(n);
    }
    T.t0 = performance.now(); let n = 0;
    setInterval(() => {
      n++;
      if (T.what === 'water') {
        g.fillStyle = '#3a5a70'; g.fillRect(0, 0, W, H);
        for (let i = 0; i < 260; i++) { g.fillStyle = Math.random() > 0.5 ? '#fff' : '#123'; g.fillRect(Math.random() * W, Math.random() * H, 60, 8); }
        g.fillStyle = '#000'; g.fillRect(300, 420, 60, 120); g.fillStyle = '#fff'; g.fillRect(360, 420, 60, 120); // the rock, half in the sun
      } else {
        const s = T.now, gather = s.exposureMode === 'manual' ? (s.exposureTime / 1e4) * s.iso : 24;
        const lin = Math.min(1, gather * 3e-5 * T.light), v = Math.round(255 * lin ** (1 / 2.2));
        g.fillStyle = `rgb(${v},${v},${Math.min(255, v + 6)})`; g.fillRect(0, 0, W, H);
        g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.6;
        const p = g.createPattern(noise[Math.floor(Math.random() * 6)], 'repeat'); p.setTransform(new DOMMatrix().translate(Math.random() * 240, Math.random() * 240));
        g.fillStyle = p; g.fillRect(0, 0, W, H);
        g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
        if (T.what === 'sky') { g.fillStyle = `rgba(255,255,255,.35)`; for (let i = 0; i < 40; i++) g.fillRect((i * 137) % W, (i * 211) % H, 4, 4); g.fillRect(358, 478, 6, 6); }
        if (T.what === 'car') { const x = ((performance.now() - T.t0) / 3500) % 1; g.fillStyle = '#ffd9a0'; g.fillRect(x * W, 470, 60, 14); }
      }
      g.fillStyle = n % 2 ? '#000' : '#111'; g.fillRect(0, 0, 2, 2);
    }, 33);
    navigator.mediaDevices.getUserMedia = async (want) => {
      if (!want.video) throw new DOMException('no', 'NotAllowedError');
      const stream = c.captureStream(30), tr = stream.getVideoTracks()[0], own = tr.getSettings.bind(tr);
      T.now = fresh(); T.facing = want.video.facingMode?.ideal || 'environment';
      tr.getCapabilities = () => T.caps;
      tr.getSettings = () => ({ ...own(), ...T.now, facingMode: T.facing });
      tr.applyConstraints = async ({ advanced }) => { await new Promise((ok) => setTimeout(ok, 60)); T.calls++; for (const s of advanced) Object.assign(T.now, s); if (T.now.exposureMode === 'continuous') Object.assign(T.now, { exposureTime: 300, iso: 800 }); };
      return stream;
    };
  });
  const check = (ok, what) => { console.log(ok ? '  ok  ' : '  FAIL', `[${name}]`, what); if (!ok) fails.push(what); };
  const page = likeAHand(await ctx.newPage()), errors = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) errors.push(m.text()); });
  const shot = async (n) => { if (out) await page.screenshot({ path: join(out, `${n}.png`) }); };
  const text = (sel) => page.evaluate((s) => document.querySelector(s)?.textContent ?? '', sel);
  const count = () => page.evaluate(async () => (await (await import('./album.js')).listItems()).length);
  const saved = async (before, ms) => { for (let i = 0; i < ms / 100; i++) { if ((await count()) > before) return true; await page.waitForTimeout(100); } return false; };
  const now = (o) => page.evaluate((x) => Object.assign(window.__t, x), o);
  /** Numbers about a box of the last photo's original: mean and spread of the brightness. */
  const box = (x, y, w, h, one) => page.evaluate(async ([x, y, w, h, one]) => {
    const it = await (await import('./album.js')).lastItem(), src = one ? document.getElementById('video') : await createImageBitmap(it.raw);
    const c = document.createElement('canvas'), W = c.width = src.width || src.videoWidth, H = c.height = src.height || src.videoHeight;
    if (one) { c.width = src.videoWidth; c.height = src.videoHeight; }
    const q = c.getContext('2d'); q.drawImage(src, 0, 0);
    const d = q.getImageData(Math.round(x * c.width), Math.round(y * c.height), Math.round(w * c.width), Math.round(h * c.height)).data, l = [];
    for (let i = 0; i < d.length; i += 4) l.push((d[i] + d[i + 1] + d[i + 2]) / 3);
    const m = l.reduce((a, b) => a + b, 0) / l.length;
    return { mean: m, sd: Math.sqrt(l.reduce((a, b) => a + (b - m) ** 2, 0) / l.length), max: l.reduce((a, b) => Math.max(a, b)), min: l.reduce((a, b) => Math.min(a, b)) };
  }, [x, y, w, h, one]);
  const fits = () => page.evaluate(() => {
    const w = innerWidth, wide = [...document.querySelectorAll('#camera *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > w + 0.5 || r.left < -0.5) && !e.closest('#filters, #shotstrip'); });
    const cut = [...document.querySelectorAll('#scene-row b, #scene-row span')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent);
    const a = document.getElementById('modes').getBoundingClientRect(), hit = ['cam-last', 'cam-flip'].filter((id) => { const r = document.getElementById(id).getBoundingClientRect(); return r.left < a.right && r.right > a.left && r.top < a.bottom && r.bottom > a.top; });
    return { out: wide.map((e) => e.id || e.className), cut, hit, stage: Math.round(document.getElementById('stage').getBoundingClientRect().height), shutter: document.getElementById('shutter').getBoundingClientRect().bottom <= innerHeight };
  });

  try {
  await page.goto(base);
  await page.waitForFunction(() => document.getElementById('video')?.videoWidth > 0 && document.getElementById('stage').clientHeight > 50, null, { timeout: 15000 });
  await page.evaluate(async () => { // how much this computer gets done: frames put together, and screen frames while a film is made
    const { Stacker } = await import('./stacker.js'), add = Stacker.prototype.add, done = window.__done = { frames: 0, film: 0, from: 0, to: 0 };
    Stacker.prototype.add = function (...a) { done.frames++; return add.apply(this, a); };
    const tick = (t) => { if (/正在合成/.test(document.getElementById('tip').textContent)) { done.from ||= t; done.to = t; done.film++; } requestAnimationFrame(tick); }; requestAnimationFrame(tick);
    document.getElementById('shutter').addEventListener('click', () => { if (!document.getElementById('camera').classList.contains('scene-run')) Object.assign(done, { frames: 0, film: 0, from: 0, to: 0 }); }, true);
  });
  await walk({ page, check, shot, text, count, saved, now, box, fits, enter: async (g, id) => { await page.click(`#modes [data-mode=${g}]`); if (id) await page.click(`#scene-row [data-scene=${id}]`); await page.waitForTimeout(400); } });
  check(!errors.length, `no errors on the page ${errors.slice(0, 3).join(' | ')}`);
  } catch (e) { check(false, `stopped: ${e.message.split('\n').slice(0, 6).join(' / ')}`); } finally { await ctx.close(); }
}
const screen = part('screen', async ({ page, check, shot, text, count, saved, now, box, fits, enter }) => {
  let n = 0;
  const before = { ratio: await text('#cam-ratio'), filter: await page.evaluate(() => document.querySelector('#filters .on')?.textContent) };

  // ---------- one tap: in, set, ready ----------
  await now({ what: 'sky', light: 1 });
  await page.click('#modes [data-mode=star]'); await page.waitForTimeout(700);
  check(await page.isVisible('#scene-row') && (await text('#cam-name')) === '星空' && (await text('#score')) === '15', '星空: one tap opens it, 15 seconds on the shutter');
  check(!(await page.isVisible('#cam-pro')) && !(await page.isVisible('#cam-hands')) && !(await page.isVisible('#cam-thumb')), '专业, 快门 and the reference picture step aside');
  check((await page.evaluate(() => window.__t.now.exposureMode)) === 'manual' && (await page.evaluate(() => window.__t.now.focusDistance)) > 50, 'the camera was set by hand, focused far away');
  for (const [w, h] of [[390, 844], [360, 640], [412, 915]]) {
    await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(150);
    for (const m of ['star', 'lapse', 'flow']) {
      await page.click(`#modes [data-mode=${m}]`); await page.waitForTimeout(200);
      const f = await fits();
      check(!f.out.length && !f.cut.length && !f.hit.length && f.shutter && f.stage > 180, `${w}×${h} ${m}: all fits ${JSON.stringify(f)}`);
      if (w === 390) { await page.waitForTimeout(500); await shot(`row-${m}`); }
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('#modes [data-mode=star]');
  await page.waitForTimeout(1500);
  check((await page.evaluate(() => window.__t.now.exposureMode)) === 'manual' && (await text('#cam-name')) === '星空', 'back in 星空 after the others: the camera is set for the night again');
  await page.click('#scene-row [data-scene=guide]'); await page.waitForTimeout(400);
  check((await page.locator('#scene-guide li').count()) >= 3 && /月亮/.test(await text('#scene-guide .sheet-note')), '指引: steps and tonight\'s moon');
  await shot('guide');
  check(await page.evaluate(() => window.__paidaoBack()) && !(await page.isVisible('#scene-guide')), 'the back button closes it');
  await page.waitForTimeout(6000);
  check((await page.evaluate(() => window.__t.now.exposureMode)) === 'manual' && await page.isVisible('#scene-row'), `and it stays that way ${await page.evaluate(() => JSON.stringify([window.__t.now, document.getElementById('camera').className, document.getElementById('scene-row').hidden, document.getElementById('toast').textContent, document.getElementById('tip').textContent]))}`);

  // ---------- out: everything as it was ----------
  await page.click('#modes [data-mode=photo]'); await page.waitForTimeout(700);
  const after = { ratio: await text('#cam-ratio'), filter: await page.evaluate(() => document.querySelector('#filters .on')?.textContent) };
  check(!(await page.isVisible('#scene-row')) && await page.isVisible('#cam-hands') && JSON.stringify(after) === JSON.stringify(before), `back to a plain camera, shape and filter as before: ${JSON.stringify(after)}`);
  n = await count(); await page.click('#shutter'); check(await saved(n, 4000), 'and it takes a plain photo at once');
  await page.click('#modes [data-mode=star]'); await page.waitForTimeout(400); await page.click('#cam-close'); await page.waitForTimeout(400);
  check(!(await page.isVisible('#scene-row')) && await page.isVisible('#cam-modules'), `✕ leaves it too ${await page.evaluate(() => JSON.stringify([document.getElementById('camera').className, document.getElementById('scene-row').hidden, document.getElementById('toast').textContent]))}`);
});
const metering = part('metering', async ({ page, check, shot, text, count, saved, now, box, fits, enter }) => {
  let n = 0;
  // ---------- its own metering ----------
  await now({ what: 'sky' }); await enter('star');
  const rest = async () => { let was = -1; for (let i = 0; i < 9; i++) { await page.waitForTimeout(4800); const p = await page.evaluate(() => window.__t.now.exposureTime * window.__t.now.iso); if (p === was) return; was = p; } }; // a step comes at most every 4.5 s
  await now({ light: 60 }); await rest();
  const lit = await page.evaluate(() => window.__t.now.exposureTime * window.__t.now.iso / 1e4);
  await now({ light: 0.4 }); await rest();
  const dark = await page.evaluate(() => window.__t.now.exposureTime * window.__t.now.iso / 1e4);
  check(lit < 200 && dark > lit * 4, `a bright street gathers less light than a dark field: ${lit.toFixed(0)} / ${dark.toFixed(0)}`);

});
const sky = part('sky', async ({ page, check, shot, text, count, saved, now, box, fits, enter }) => {
  let n = 0;
  await now({ what: 'sky', light: 1 }); await enter('star');
  // ---------- 星空: noise goes, stars stay ----------
  await page.evaluate(async () => { const m = await import('./core/scenes.js'); m.sceneById.sky.times = [4]; m.sceneById.sky.secs = 4; });
  await page.click('#scene-row [data-scene=milky]'); await page.click('#scene-row [data-scene=sky]'); await page.waitForTimeout(5000);
  n = await count();
  const one = await box(0.52, 0.52, 0.08, 0.05, true);
  await page.click('#shutter'); await page.waitForTimeout(500);
  check((await text('#score')) === '3' && /手拿开/.test(await text('#tip')), 'a countdown first, so that the tap shakes nothing');
  await page.waitForTimeout(4000);
  check(await page.evaluate(() => getComputedStyle(document.getElementById('cam-flip')).pointerEvents === 'none' && window.__paidaoBusy()), 'while it runs, nothing else can be touched and no update comes in');
  await shot('run-sky');
  check(await saved(n, 9000), 'the photo is saved by itself');
  const sky = await box(0.52, 0.52, 0.08, 0.05), star = await box(0.49, 0.49, 0.03, 0.02);
  check(sky.sd < one.sd * 0.45, `the grain goes: ${one.sd.toFixed(1)} → ${sky.sd.toFixed(1)}`);
  check(star.max > sky.mean + 60, `the star stands out: ${star.max.toFixed(0)} over ${sky.mean.toFixed(0)}`);
  check((await page.evaluate(async () => (await (await import('./album.js')).lastItem()).scene)) === 'sky', 'the photo knows its scene');
  await page.waitForFunction(() => !window.__paidaoBusy(), null, { timeout: 8000 }).catch(() => {}); // the colours are done in the darkroom, a moment later
  check((await text('#score')) === '4' && !(await page.evaluate(() => window.__paidaoBusy())), 'ready for the next one');

});
const light = part('light', async ({ page, check, shot, text, count, saved, now, box, fits, enter }) => {
  let n = 0;
  // ---------- 车灯: the light leaves a line ----------
  await now({ what: 'car', light: 0.3 });
  await enter('star'); await enter('flow', 'light');
  check((await page.evaluate(() => window.__t.now.exposureMode)) === 'continuous', 'leaving the night: the camera is on automatic again');
  n = await count(); await page.click('#shutter'); await page.waitForTimeout(3000 + 5000);
  await page.click('#shutter'); // ended early: what there is is kept
  check(await saved(n, 4000), '车灯: a second tap ends it early and saves');
  const line = await box(0.1, 0.495, 0.8, 0.004), above = await box(0.1, 0.3, 0.8, 0.05);
  check(line.min > 150 && above.mean < 80, `one unbroken line of light: ${line.min.toFixed(0)}+ over ${above.mean.toFixed(0)}`);
  await shot('light');

});
const water = part('water', async ({ page, check, shot, text, count, saved, now, box, fits, enter }) => {
  let n = 0;
  // ---------- 流水: soft water, a sharp rock ----------
  await now({ what: 'water' });
  await enter('flow', 'silk'); await page.waitForTimeout(300);
  const rough = await box(0.05, 0.1, 0.9, 0.2, true);
  n = await count(); await page.click('#shutter');
  check(await saved(n, 12000), '流水: saved after 4 seconds');
  const soft = await box(0.05, 0.1, 0.9, 0.2), rock = await box(0.43, 0.46, 0.14, 0.05);
  const { frames } = await page.evaluate(() => window.__done);
  check(frames > 12 && soft.sd < rough.sd * Math.max(0.4, 2 / Math.sqrt(frames)), `the water is soft: ${rough.sd.toFixed(0)} → ${soft.sd.toFixed(0)}, ${frames} frames put together`);
  check(rock.min < 25 && rock.max > 230, `the rock stays sharp: ${rock.min.toFixed(0)} … ${rock.max.toFixed(0)}`);

});
const lapse = part('lapse', async ({ page, check, shot, text, count, saved, now, box, fits, enter }) => {
  let n = 0;
  // ---------- 延时 ----------
  await page.evaluate(async () => { const m = await import('./core/scenes.js'); Object.assign(m.sceneById.traffic, { times: [12], secs: 12, every: 0.2, blend: 0.1 }); });
  await page.click('#modes [data-mode=lapse]'); await page.click('#scene-row [data-scene=traffic]'); await page.waitForTimeout(300);
  n = await count(); await page.click('#shutter'); await page.waitForTimeout(8000);
  check(/已拍 \d+ 张|再按一下/.test(await text('#tip')), `延时 says how far it is: ${await text('#tip')}`);
  await shot('run-lapse');
  check(await saved(n, 20000), '延时: the video is put together and saved');
  const clip = await page.evaluate(async () => {
    const it = await (await import('./album.js')).lastItem(), v = document.createElement('video'); v.muted = true; v.src = URL.createObjectURL(it.blob);
    await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = no; });
    return { type: it.type, mime: it.mime, secs: it.seconds, w: v.videoWidth, h: v.videoHeight, d: v.duration, scene: it.scene };
  });
  const { film, from, to } = await page.evaluate(() => window.__done), slow = Math.max(1, ((to - from) / film) / (1000 / 30)); // a computer that cannot draw 30 pictures a second makes a longer one: it leaves none out
  check(clip.type === 'video' && clip.secs > 1.6 && clip.secs < 2 * slow + 0.4 && clip.w % 128 === 0 && clip.h > clip.w, `60 pictures, a 2-second video: ${JSON.stringify(clip)}${slow > 1 ? `, on a computer ${slow.toFixed(1)} times too slow` : ''}`);
  await page.waitForFunction(() => !window.__paidaoBusy(), null, { timeout: 9000 }).catch(() => {}); await page.waitForTimeout(400);
  n = await count(); await page.click('#shutter'); await page.waitForTimeout(4200); await page.click('#shutter'); await page.waitForTimeout(900);
  check((await count()) === n && !(await page.evaluate(() => window.__paidaoBusy())), 'stopped after a second: too few pictures, it says so and saves nothing');
  await page.click('#shutter'); await page.waitForTimeout(500); await page.click('#shutter'); await page.waitForTimeout(3500);
  check(!(await page.evaluate(() => window.__paidaoBusy())), 'a tap during the countdown calls it off');

});
const away = part('away', async ({ page, check, shot, text, count, saved, now, box, fits, enter }) => {
  let n = 0;
  // ---------- away while it runs: what there is is kept ----------
  await page.click('#modes [data-mode=flow]'); await page.click('#scene-row [data-scene=mist]'); await page.waitForTimeout(300);
  n = await count(); await page.click('#shutter'); await page.waitForTimeout(5000);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  check(await saved(n, 5000), 'the app goes to the background in the middle: the photo so far is saved');
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForTimeout(1500);
  check(await page.isVisible('#scene-row') && (await text('#cam-name')) === '雾海', 'back again: still in the same scene');

});
/** A page that has met the rest of the camera: LUT and 调色, the settings of the shutter, a phone on its side. */
const mean = (page, which) => page.evaluate(async (k) => {
  const it = await (await import('./album.js')).lastItem(), b = await createImageBitmap(it[k]), c = document.createElement('canvas'); c.width = 60; c.height = 80;
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(b, 0, 0, 60, 80);
  const d = g.getImageData(0, 0, 60, 80).data, s = [0, 0, 0]; for (let i = 0; i < d.length; i += 4) for (let j = 0; j < 3; j++) s[j] += d[i + j] / 4800;
  return { rgb: s.map(Math.round), w: b.width, h: b.height, exif: it.exif, shot: !!it.shot, stale: !!it.stale, preset: it.preset, scene: it.scene };
}, which);
const finished = (page) => page.waitForFunction(() => !window.__paidaoBusy(), null, { timeout: 9000 }).catch(() => {});
const hold = (page, beta, gamma) => page.evaluate(async ([b, g]) => { for (let i = 0; i < 12; i++) { dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 0, beta: b, gamma: g })); await new Promise((r) => setTimeout(r, 15)); } }, [beta, gamma]);
const near = (a, b, d) => a.every((v, i) => Math.abs(v - b[i]) <= d);

const colour = part('colour', async ({ page, check, shot, text, count, saved, enter }) => {
  await page.evaluate(async () => {
    const m = await import('./core/scenes.js'); Object.assign(m.sceneById.silk, { times: [2], secs: 2 });
    const rows = []; for (const b of [0, 1]) for (const g of [0, 1]) for (const r of [0, 1]) rows.push(`${b} ${g} ${r}`); // red and blue change places
    const L = await import('./looks.js'); await L.importLooks([new File([`TITLE "Swap"\nLUT_3D_SIZE 2\n${rows.join('\n')}\n`], 'Swap.cube')]); L.looksChanged();
  });
  // what is set for plain photos has no say here
  await page.click('#cam-hands'); await page.click('#hands [data-set=timer] [data-value="10"]'); await page.click('#hands [data-set=every] [data-value="2"]'); await page.click('#hands-close');
  await page.click('#cam-light'); await page.click('#cam-light'); await page.waitForTimeout(300);
  check(await page.evaluate(() => window.__t.now.torch === true), 'the lamp is on for plain photos');
  await enter('flow', 'silk'); await page.waitForTimeout(500);
  check(await page.evaluate(() => window.__t.now.torch === false && !document.getElementById('cam-light').offsetParent), 'a scene has no use for it: off, and its button gone');
  check(await page.evaluate(() => getComputedStyle(document.getElementById('drive')).display) === 'none' && (await text('#score')) === '2', 'the shutter says how long the scene takes, and nothing of 间隔拍摄');
  const lut = await page.evaluate(() => [...document.querySelectorAll('#filters [data-preset]')].find((b) => b.getAttribute('aria-label') === 'Swap')?.dataset.preset);
  await page.evaluate((id) => document.querySelector(`#filters [data-preset="${id}"]`).click(), lut); await page.waitForTimeout(500);
  await shot('scene-lut');
  let n = await count();
  const s = await page.locator('#shutter').boundingBox();
  await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2); await page.mouse.down(); await page.waitForTimeout(900);
  check((await count()) === n && !(await page.evaluate(() => document.getElementById('camera').classList.contains('bursting'))), 'the shutter held down: no 连拍 in a scene');
  await page.mouse.up(); await page.waitForTimeout(300);
  check((await text('#score')) === '3' && /手拿开/.test(await text('#tip')), 'let go: the countdown of the scene, not the 10 seconds of 定时');
  check(await saved(n, 12000), 'the photo is there'); await finished(page); await page.waitForTimeout(2500);
  check((await count()) === n + 1, '间隔拍摄 is not begun either: one photo');
  const raw = await mean(page, 'raw'), made = await mean(page, 'blob');
  check(raw.rgb[2] > raw.rgb[0] + 15 && near(made.rgb, [...raw.rgb].reverse(), 5), `the LUT is on the finished photo, not on the original: ${raw.rgb} → ${made.rgb}`);
  check(made.scene === 'silk' && made.preset === lut && made.exif.exposureTime === 2, `its data say how long it was exposed: ${made.exif.exposureTime} s`);
  // ---------- 调色 inside a scene ----------
  await page.click('#filters button.on'); await page.waitForTimeout(500);
  check(await page.evaluate(() => document.getElementById('camera').classList.contains('tuning')) && !(await page.isVisible('#scene-row')), 'a tap on the filter in use opens 调色; the row of scenes makes room');
  await page.click('#tune [data-tab=light]'); await page.waitForTimeout(200); await page.focus('#tune [data-key="Exposure2012"] .ed-track'); for (let i = 0; i < 10; i++) await page.keyboard.press('Shift+ArrowRight');
  await page.waitForTimeout(400); await shot('scene-tune');
  n = await count(); await page.click('#shutter'); await page.waitForTimeout(500);
  check(!(await page.evaluate(() => document.getElementById('camera').classList.contains('tuning'))) && /手拿开/.test(await text('#tip')), 'the shutter closes it: now the countdown and the tips can be seen');
  check(await saved(n, 12000), 'the photo is there'); await finished(page);
  const raw2 = await mean(page, 'raw'), more = await mean(page, 'blob');
  check(more.shot && !more.stale && near(raw2.rgb, raw.rgb, 6) && more.rgb.every((v, i) => v > made.rgb[i] + 25), `brighter by the slider, the original as it was: ${made.rgb} → ${more.rgb}`);
  // ---------- the keys of the phone ----------
  n = await count(); await page.evaluate(() => { window.__paidaoShutter(true); window.__paidaoShutter(false); }); await page.waitForTimeout(400);
  check(/手拿开/.test(await text('#tip')), 'a volume key begins it as well'); check(await page.evaluate(() => window.__paidaoBack()) && !(await page.evaluate(() => document.getElementById('camera').classList.contains('scene-run'))), 'the back button calls it off, and the scene stays');
  await page.click('#modes [data-mode=photo]'); await page.waitForTimeout(500);
  check(await page.evaluate(() => window.__t.now.torch === true) && /每2秒/.test(await text('#drive')), 'back to plain photos: the lamp and 间隔拍摄 are as they were');
  // ---------- in the editor ----------
  await page.click('#cam-last'); await page.waitForFunction(() => document.querySelector('.ed-canvas')?.width > 100 && document.getElementById('edit').classList.contains('active')); await page.waitForTimeout(600);
  await page.click('[aria-label="更多"]'); await page.waitForTimeout(300); await page.evaluate(() => [...document.querySelectorAll('.ed-sheet-item')].find((b) => b.textContent.startsWith('信息')).click()); await page.waitForTimeout(300);
  const info = await page.evaluate(() => [...document.querySelectorAll('.ed-info')].map((r) => r.textContent).join(' | '));
  check(/拍法流水/.test(info) && /曝光2 秒/.test(info) && /拍摄时的滤镜/.test(info), `信息 says how it was taken: ${info.slice(0, 220)}`); await shot('scene-info');
});
const held = part('held', async ({ page, check, shot, text, count, saved, now, enter }) => {
  await page.evaluate(async () => {
    const m = await import('./core/scenes.js'); Object.assign(m.sceneById.silk, { times: [2], secs: 2 }); Object.assign(m.sceneById.traffic, { times: [5], secs: 5, every: 0.2, blend: 0.1 });
    const start = MediaRecorder.prototype.start; window.__break = 0; window.__starts = 0;
    MediaRecorder.prototype.start = function (...a) { window.__starts++; if (window.__break-- > 0) setTimeout(() => { if (this.state !== 'inactive') this.stop(); }, 420); return start.apply(this, a); }; // the encoder gives up
  });
  await page.click('#cam-hands'); await page.click('#hands-close'); // (the sensors begin with the first tap)
  // ---------- a photo ----------
  await enter('flow', 'silk'); await hold(page, 0, 88);
  let n = await count(); await page.click('#shutter'); await page.waitForTimeout(4000); await hold(page, 88, 0);
  check(await saved(n, 8000), 'a photo, the phone on its side when it began'); await finished(page);
  const p = await mean(page, 'raw'), f = await mean(page, 'blob'), t = await mean(page, 'thumb');
  check(p.w > p.h && f.w === p.w && t.w > t.h, `it is upright, however the phone is held when it ends (${p.w} × ${p.h})`);
  // ---------- 延时 ----------
  const clip = () => page.evaluate(async () => {
    const it = await (await import('./album.js')).lastItem(), v = document.createElement('video'), t = await createImageBitmap(it.thumb); v.muted = true; v.src = URL.createObjectURL(it.blob);
    await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = no; });
    return { type: it.type, mime: it.mime, secs: it.seconds, w: v.videoWidth, h: v.videoHeight, thumb: [t.width, t.height], starts: window.__starts, said: document.getElementById('toast').textContent };
  });
  const film = async (breaks) => {
    n = await count(); await page.evaluate((b) => { window.__break = b; window.__starts = 0; document.getElementById('toast').textContent = ''; }, breaks);
    await page.click('#shutter'); const ok = await saved(n, 22000); await finished(page); return ok ? clip() : null;
  };
  await enter('lapse', 'traffic'); await hold(page, 0, 88);
  let c = await film(0);
  check(c?.type === 'video' && c.starts === 1 && (c.mime !== 'video/mp4' || (c.w > c.h && c.thumb[0] > c.thumb[1])) && /延时视频已/.test(c.said), `延时 on its side plays upright: ${JSON.stringify(c)}`);
  const whole = c.secs;
  c = await film(1);
  check(c?.starts === 2 && Math.abs(c.secs - whole) < 0.35 && /^延时视频已/.test(c.said), `the recorder gives up in the middle: once more from the start, and it is whole: ${JSON.stringify(c)}`);
  c = await film(2);
  check(c?.starts === 2 && c.secs < whole - 0.1 && /录像中断了/.test(c.said), `twice in a row: what there is is kept, and it is said: ${JSON.stringify(c)}`);
  check(!(await page.evaluate(() => window.__paidaoBusy())) && !(await page.evaluate(() => document.getElementById('camera').classList.contains('scene-run'))), 'and the camera is free again');
  // ---------- 清晰度 of videos counts for 延时 too ----------
  await page.click('#cam-close'); await page.waitForTimeout(300);
  await page.evaluate(() => { window.__t.canvas.width = 1440; window.__t.canvas.height = 1920; }); await page.waitForTimeout(600);
  await page.click('#cam-set'); await page.click('#camset [data-set=size] [data-value="1080"]'); await page.click('#camset-close'); await page.waitForTimeout(300);
  const size = () => page.evaluate(() => { const v = document.getElementById('view'); return Math.max(v.width, v.height); });
  await enter('flow', 'silk'); const small = await size(); await enter('lapse', 'traffic'); const large = await size(); await enter('star'); const photo = await size(); await enter('star', 'starlapse'); const night = await size();
  check(small < 1400 && photo === small && large > 1800 && night === large, `1080p: 延时 is made that large (${large}), a photo's viewfinder stays quick (${small})`);
});
const lying = part('lying', async ({ page, check, shot, text, fits, enter }) => {
  await enter('star');
  for (const [w, h] of [[844, 390], [667, 330]]) {
    await page.setViewportSize({ width: w, height: h }); await page.evaluate(() => { window.__t.canvas.width = 960; window.__t.canvas.height = 720; }); await page.waitForTimeout(700);
    for (const m of ['star', 'lapse', 'flow']) {
      await page.click(`#modes [data-mode=${m}]`); await page.waitForTimeout(300);
      const f = await fits(), s = await page.evaluate(() => { const a = document.getElementById('stage').getBoundingClientRect(), b = document.getElementById('scene-row').getBoundingClientRect(); return { shape: a.width / a.height, wide: a.width / innerWidth, beside: a.right <= b.left + 1, whole: b.right <= innerWidth + 1, lines: new Set([...document.querySelectorAll('#scene-row button')].map((e) => e.offsetTop)).size }; });
      check((await text('#cam-ratio')) === '4:3' && Math.abs(s.shape - 4 / 3) < 0.03 && s.wide > 0.42 && s.beside && s.whole && s.lines <= (w === 844 ? 1 : 2) && !f.cut.length && !f.hit.length && f.shutter, `${w}×${h} ${m}: 4:3, the scenes beside the picture ${JSON.stringify({ ...s, ...f })}`);
      if (w === 844) await shot(`lying-${m}`);
    }
  }
});
try { await Promise.all([screen, metering, sky, light, water, lapse, away, colour, held, lying]); } finally { await browser.close(); server?.kill(); }
console.log(fails.length ? `\n${fails.length} failed` : '\nall passed');
process.exit(fails.length ? 1 : 0);

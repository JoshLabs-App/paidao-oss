// Walks the camera's 专业 mode in a headless Chrome. The camera is a made-up one: it reports what
// a phone's camera reports (getCapabilities), remembers what it is told (applyConstraints) and
// makes its picture brighter or darker accordingly, so the walk can see that the photo was taken
// with what was set. Real cameras are not checked here. Exit code 1 on a failure.
//   npm run walk:pro [-- --shots <dir>] [-- --url <url>]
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
  const port = 35500 + Math.floor(Math.random() * 90);
  server = spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url))], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  base = `http://localhost:${port}/`;
  await new Promise((ok) => setTimeout(ok, 800));
}
const fails = [];
const check = (ok, what) => { console.log(ok ? '  ok  ' : '  FAIL', what); if (!ok) fails.push(what); };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
  await ctx.addInitScript(() => {
    const MODES = ['continuous', 'manual'];
    const PHONE = {
      exposureMode: MODES, exposureTime: { min: 0.8, max: 300000, step: 0.1 }, iso: { min: 50, max: 3200, step: 1 }, exposureCompensation: { min: -2, max: 2, step: 1 / 3 },
      whiteBalanceMode: MODES, colorTemperature: { min: 2850, max: 7500, step: 50 }, focusMode: ['continuous', 'single-shot', 'manual'], focusDistance: { min: 0.1, max: 1e12, step: 0.01 },
    };
    const fresh = () => ({ exposureMode: 'continuous', whiteBalanceMode: 'continuous', focusMode: 'continuous', exposureTime: 100, iso: 320, exposureCompensation: 0, colorTemperature: 5000, focusDistance: 2 });
    const T = window.__t = { PHONE, caps: {}, now: fresh(), calls: [], refuse: [], busy: 0, overlap: false, tracks: 0, image: null };
    { const i = new Image(); i.src = 'samples/arms-crossed.jpg'; i.decode().then(() => { T.image = i; }, () => {}); } // something to look at; grey without it
    const c = document.createElement('canvas'); c.width = 1080; c.height = 1440;
    const g = c.getContext('2d');
    let n = 0;
    setInterval(() => {
      // brighter with a longer exposure, a higher ISO, or more 曝光
      const s = T.now, stops = s.exposureMode !== 'continuous' ? Math.log2((s.exposureTime / 100) * (s.iso / 320)) : s.exposureCompensation;
      const k = 2 ** (stops / 3), v = Math.round(Math.min(255, Math.max(0, 110 * k)));
      g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(0, 0, 1080, 1440);
      if (T.image) { g.filter = `brightness(${k})`; g.drawImage(T.image, 0, 0, 1080, 1440); g.filter = 'none'; }
      g.fillStyle = n++ % 2 ? '#000' : '#fff'; g.fillRect(0, 0, 2, 2); // so that every frame is new
    }, 40);
    navigator.mediaDevices.getUserMedia = async (want) => {
      if (!want.video) throw new DOMException('no', 'NotAllowedError');
      const stream = c.captureStream(25), tr = stream.getVideoTracks()[0], own = tr.getSettings.bind(tr), id = ++T.tracks;
      T.now = fresh(); // a camera starts on automatic
      let kept = 0; // T.android: the white balance this camera was given (it never lets go of it)
      tr.getCapabilities = () => T.caps;
      tr.getSettings = () => ({ ...own(), ...T.now });
      tr.applyConstraints = async ({ advanced }) => {
        if (T.busy++) T.overlap = true;
        await new Promise((ok) => setTimeout(ok, 120));
        T.busy--;
        T.calls.push({ track: id, sets: advanced });
        for (const set of advanced) if (!Object.keys(set).some((k) => T.refuse.includes(k))) Object.assign(T.now, set);
        if (T.now.exposureMode === 'continuous') Object.assign(T.now, { exposureTime: 100, iso: 320 }); // it measures the light again
        if (T.android) {
          // Chrome on Android, as measured (2026-12-23): an exposure set by hand reads back as 'none'; the
          // white balance is one of a few, and once given one the camera stays on it whatever it is told
          if (T.now.exposureMode === 'manual') T.now.exposureMode = 'none';
          const k = Object.assign({}, ...advanced).colorTemperature;
          if (k > 0) kept = [2850, 4250, 5000, 7000].reduce((a, b) => (Math.abs(b - k) < Math.abs(a - k) ? b : a));
          if (kept) Object.assign(T.now, { whiteBalanceMode: 'manual', colorTemperature: kept });
        }
      };
      return stream;
    };
  });
  const page = likeAHand(await ctx.newPage());
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const ready = () => page.waitForFunction(() => document.getElementById('video')?.videoWidth > 0 && document.getElementById('stage').clientHeight > 50, null, { timeout: 15000 });
  const flip = async () => { const n = await page.evaluate(() => window.__t.tracks); await page.click('#cam-flip'); await page.waitForFunction((x) => window.__t.tracks > x, n); await ready(); await page.waitForTimeout(300); };
  const text = (sel) => page.evaluate((s) => document.querySelector(s)?.textContent ?? null, sel);
  const label = (key) => text(`#pro-row [data-pro=${key}] b`);
  const cls = (key) => page.evaluate((k) => document.querySelector(`#pro-row [data-pro=${k}]`).className, key);
  const last = () => page.evaluate(() => window.__t.calls.at(-1)?.sets ?? null);
  const settle = async () => { await page.waitForTimeout(200); await page.waitForFunction(() => !window.__t.busy); await page.waitForTimeout(200); await page.waitForFunction(() => !window.__t.busy); await page.waitForTimeout(60); };
  const press = async (key, times = 1) => { await page.focus('#pro-slider .ed-track'); for (let i = 0; i < times; i++) await page.keyboard.press(key); await settle(); };
  const fits = () => page.evaluate(() => {
    const w = innerWidth, wide = [...document.querySelectorAll('#camera *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > w + 0.5 || r.left < -0.5) && !e.closest('#filters, #shotstrip'); });
    return { page: document.documentElement.scrollWidth <= w, row: document.getElementById('pro-row').scrollWidth <= document.getElementById('pro-row').clientWidth, out: wide.map((e) => e.id || e.className).slice(0, 4), shutter: document.getElementById('shutter').getBoundingClientRect().bottom <= innerHeight };
  });
  const stageH = () => page.evaluate(() => document.getElementById('stage').getBoundingClientRect().height);
  /** Take a photo; how bright the saved (unfiltered) picture is, 0–255. */
  const shoot = async () => {
    const count = () => page.evaluate(async () => (await (await import('./album.js')).listItems()).length);
    const before = await count();
    await page.click('#shutter');
    for (let i = 0; i < 80 && (await count()) <= before; i++) await page.waitForTimeout(100);
    return page.evaluate(async () => {
      const it = await (await import('./album.js')).lastItem(), bmp = await createImageBitmap(it.raw);
      const k = document.createElement('canvas'); k.width = k.height = 8;
      const q = k.getContext('2d'); q.drawImage(bmp, bmp.width / 2 - 40, bmp.height / 2 - 40, 80, 80, 0, 0, 8, 8);
      const d = q.getImageData(0, 0, 8, 8).data; let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += d[i];
      return sum / 64;
    });
  };
  const swipe = (sel) => page.evaluate((s) => {
    const t = document.querySelector(s), r = t.getBoundingClientRect(), y = r.top + r.height / 2;
    const ev = (type, x) => { const p = new Touch({ identifier: 1, target: t, clientX: x, clientY: y }); t.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === 'touchend' ? [] : [p], changedTouches: [p] })); };
    ev('touchstart', r.left + r.width * 0.7); ev('touchend', r.left + r.width * 0.2);
  }, sel);
  const filter = () => page.evaluate(() => [...document.querySelectorAll('#filters button')].findIndex((b) => b.classList.contains('on')));

  // ---------- a camera that cannot be set by hand: nothing extra on the screen ----------
  await page.goto(base); await ready();
  check(!(await page.isVisible('#cam-pro')) && !(await page.isVisible('#pro-row')) && !(await page.isVisible('#pro-slider')), 'a camera without manual controls: no 专业 button, no row, no slider');
  check((await page.evaluate(() => window.__t.calls.length)) === 0, 'and nothing was sent to it');
  const plainH = await stageH();

  // ---------- a phone's camera ----------
  await page.evaluate(() => { window.__t.caps = window.__t.PHONE; });
  await flip();
  check(await page.isVisible('#cam-pro') && !(await page.isVisible('#pro-row')), 'a camera that can: the 专业 button shows, the row stays away until asked for');
  check((await page.evaluate(() => window.__t.calls.length)) === 0, 'still nothing sent before anything is touched');
  const dark = await shoot();
  await page.waitForTimeout(400);
  await page.click('#cam-pro'); await page.waitForTimeout(350);
  const items = await page.evaluate(() => [...document.querySelectorAll('#pro-row button')].map((b) => `${b.dataset.pro}:${b.querySelector('b')?.textContent ?? ''}`));
  check(items.join(' ') === 'ev:0 shutter:自动 iso:自动 wb:自动 focus:自动 reset:', `专业 opens the row: ${items.join(' ')}`);
  check(await page.evaluate(() => document.getElementById('cam-pro').classList.contains('on') && document.querySelector('#pro-row .pro-reset').disabled), 'the button is lit; 全部自动 has nothing to do yet');
  const proH = await stageH();
  check(plainH - proH <= 40 && proH > 300, `the picture keeps its size: ${Math.round(plainH)} → ${Math.round(proH)} px high`);
  let f = await fits();
  check(f.page && f.row && !f.out.length && f.shutter, `390 wide: nothing sticks out sideways, the shutter is on the screen ${JSON.stringify(f.out)}`);
  if (out) await page.screenshot({ path: join(out, 'pro-row.png') });

  // ---------- 快门速度: the slider, and the photo is taken with it ----------
  await page.click('#pro-row [data-pro=shutter]'); await page.waitForTimeout(300);
  check(await page.isVisible('#pro-slider') && await page.evaluate(() => document.querySelector('#pro-slider [data-pro=auto]').classList.contains('on')) && (await text('#pro-slider .ed-slider-val')) === '自动', 'tap 快门速度: its slider lies on the picture, 自动 is lit');
  await page.evaluate(() => { document.getElementById('after').hidden = true; }); // the buttons of the photo just taken: looked at further down
  const band = await page.evaluate(() => { const b = document.getElementById('pro-slider').getBoundingClientRect(), s = document.getElementById('stage').getBoundingClientRect(); return { inside: b.left >= s.left - 0.5 && b.right <= s.right + 0.5 && Math.abs(b.bottom - s.bottom) < 1, h: b.height }; });
  check(band.inside && band.h < 70, `the slider is on the lower edge of the picture (${Math.round(band.h)} px high)`);
  const knob = await page.evaluate(() => { const r = document.querySelector('#pro-slider .ed-thumb').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  const was = await filter();
  await page.mouse.move(knob.x, knob.y); await page.mouse.down();
  const began = Date.now();
  for (let i = 1; i <= 8; i++) { await page.mouse.move(knob.x + i * 4, knob.y); await page.waitForTimeout(25); }
  const lasted = Date.now() - began; // longer on a slow computer; the camera takes 120 ms for each command
  await page.mouse.up(); await settle();
  let sets = await last();
  check(sets?.[0]?.exposureMode === 'manual' && sets[0].exposureTime > 100 && sets[0].iso === 320, `dragging it sets the camera by hand: ${JSON.stringify(sets?.[0])}`);
  const want = await page.evaluate(async () => { const { proControls, proLabel } = await import('./core/procam.js'); const c = proControls(window.__t.caps).find((x) => x.key === 'shutter'); return proLabel(c, window.__t.calls.at(-1).sets[0].exposureTime / 1e4); });
  check((await label('shutter')) === want && (await text('#pro-slider .ed-slider-val')) === want, `the row and the slider show what was sent: ${want}`);
  check((await label('iso')) === 'ISO 320' && (await cls('iso')).includes('set') && (await cls('ev')).includes('idle'), '感光度 is pinned at what the camera was using, 曝光 is dimmed');
  check(!(await page.evaluate(() => window.__t.overlap)) && (await page.evaluate(() => window.__t.calls.length)) <= 2 + Math.ceil(lasted / 120), `the camera was told ${await page.evaluate(() => window.__t.calls.length)} times for one drag of ${lasted} ms, never twice at once`);
  check((await filter()) === was, 'dragging the slider did not change the filter');
  await swipe('#pro-slider'); await page.waitForTimeout(200);
  check((await filter()) === was, 'a finger sliding along the slider is not a swipe to the next filter');
  await swipe('#view'); await page.waitForTimeout(300);
  check((await filter()) !== was, '(the same finger on the picture is)');
  if (out) await page.screenshot({ path: join(out, 'pro-slider.png') });
  const bright = await shoot();
  check(bright > dark + 12, `the photo is taken with what was set: ${Math.round(dark)} on automatic, ${Math.round(bright)} with the longer exposure`);
  await page.waitForTimeout(300);
  const lifted = await page.evaluate(() => { const a = document.getElementById('after'), b = document.getElementById('pro-slider').getBoundingClientRect(); return a.hidden ? null : b.bottom <= a.getBoundingClientRect().top + 1; });
  check(lifted !== false, `the buttons that come up after a photo do not lie on the slider${lifted === null ? ' (none came up)' : ''}`);
  await page.click('#pro-row [data-pro=ev]'); await page.waitForTimeout(200);
  check((await page.evaluate(() => document.getElementById('toast').textContent)).includes('曝光不起作用') && (await cls('shutter')).includes('on'), 'tapping the dimmed 曝光 says why and leaves the slider alone');

  // ---------- back to automatic ----------
  await page.click('#pro-slider [data-pro=auto]'); await settle();
  sets = await last();
  check(sets[0].exposureMode === 'continuous' && !('exposureTime' in sets[0]) && (await label('shutter')) === '自动' && (await label('iso')) === '自动', '自动 on the slider: 快门速度 and 感光度 go back together');
  check(!(await cls('ev')).includes('idle'), '曝光 can be used again');

  // ---------- the other items ----------
  await page.click('#pro-row [data-pro=iso]'); await press('ArrowRight', 2);
  sets = await last();
  check(sets[0].exposureMode === 'manual' && sets[0].iso === 500 && (await label('iso')) === 'ISO 500' && (await label('shutter')) === '1/100', `感光度 by the keyboard, two stops up from 320: ${JSON.stringify(sets[0])}`);
  await page.click('#pro-row [data-pro=wb]'); await press('ArrowLeft', 5);
  sets = await last();
  const wb = sets.find((s) => 'whiteBalanceMode' in s);
  check(wb.whiteBalanceMode === 'manual' && wb.colorTemperature === 4550 && (await label('wb')) === '4550K', `白平衡: ${JSON.stringify(wb)}`);
  await page.click('#pro-row [data-pro=focus]'); await press('ArrowLeft', 20);
  sets = await last();
  const fo = sets.find((s) => 'focusMode' in s);
  check(fo.focusMode === 'manual' && fo.focusDistance >= 0.1 && fo.focusDistance < 2 && /厘米|米/.test(await label('focus')), `对焦: ${JSON.stringify(fo)} shown as ${await label('focus')}`);
  await press('End'); // not a key of the slider: nothing happens
  await page.focus('#pro-slider .ed-track'); for (let i = 0; i < 12; i++) await page.keyboard.press('Shift+ArrowRight'); await settle();
  check((await label('focus')) === '无限远', 'the far end of 对焦 is 无限远');
  if (out) await page.screenshot({ path: join(out, 'pro-set.png') });

  // ---------- another camera gets what was set; closing 专业 puts everything back ----------
  const calls = await page.evaluate(() => window.__t.calls.length);
  await flip();
  const moved = await page.evaluate((n) => window.__t.calls.slice(n).map((c) => c.sets), calls);
  check(moved.length >= 1 && moved.at(-1)[0].iso === 500 && moved.at(-1).some((s) => s.colorTemperature === 4550) && (await label('iso')) === 'ISO 500', 'after changing cameras the new one is given the same settings');
  await page.click('#pro-row [data-pro=reset]'); await settle();
  sets = await last();
  check(sets.every((s) => !Object.values(s).includes('manual')) && (await page.evaluate(() => [...document.querySelectorAll('#pro-row b')].map((b) => b.textContent).join(' '))) === '0 自动 自动 自动 自动', '全部自动 puts every item back');
  await page.click('#pro-row [data-pro=ev]'); await press('ArrowRight', 2);
  sets = await last();
  check(Math.abs(sets.find((s) => 'exposureCompensation' in s).exposureCompensation - 2 / 3) < 1e-6 && (await label('ev')) === '+0.7', '曝光 +0.7');

  // ---------- a camera that quietly does not do one item ----------
  await page.evaluate(() => { window.__t.refuse = ['focusMode']; });
  await page.click('#pro-row [data-pro=focus]'); await press('ArrowLeft', 3);
  check((await label('focus')) === '自动' && (await page.evaluate(() => document.getElementById('toast').textContent)).includes('对焦'), 'an item the camera does not take goes back to 自动, with a word about it');
  await page.evaluate(() => { window.__t.refuse = []; });

  // ---------- the camera as Chrome on Android has it ----------
  await page.evaluate(() => { window.__t.android = true; document.getElementById('toast').textContent = ''; }); // (the words about 对焦 above are still in it)
  await page.click('#pro-row [data-pro=shutter]'); await press('ArrowRight', 2);
  const says = () => page.evaluate(() => window.__t.now);
  check((await says()).exposureMode === 'none' && (await label('shutter')) !== '自动' && (await cls('shutter')).includes('set') && !(await page.evaluate(() => document.getElementById('toast').textContent)).includes('调不了'),
    `a phone's Chrome calls a hand-set exposure "none": 快门速度 stays set (${await label('shutter')}), nothing is said about refusing`);
  await page.click('#pro-row [data-pro=wb]'); await press('ArrowLeft', 5);
  check((await says()).colorTemperature === 4250 && (await label('wb')) === '4250K' && (await text('#pro-slider .ed-slider-val')) === '4250K', `the white balance shows the one the camera took: ${await label('wb')}`);
  const opened = await page.evaluate(() => window.__t.tracks), kept = await label('shutter');
  await page.click('#pro-slider [data-pro=auto]');
  await page.waitForFunction((x) => window.__t.tracks > x, opened, { timeout: 8000 }).catch(() => {});
  await ready(); await settle(); await page.waitForTimeout(300);
  sets = await last();
  check((await page.evaluate(() => window.__t.tracks)) === opened + 1 && (await says()).whiteBalanceMode === 'continuous' && (await label('wb')) === '自动',
    `白平衡 back to 自动 on such a camera: it is opened anew once, and is on automatic (${JSON.stringify((await says()).whiteBalanceMode)})`);
  check((await label('shutter')) === kept && (await says()).exposureMode === 'none' && sets.some((s) => s.exposureMode === 'manual') && await page.isVisible('#pro-row'),
    `the camera opened anew is given what was still set by hand (快门速度 ${await label('shutter')}), and 专业 stays open`);
  await page.evaluate(() => { window.__t.android = false; });

  await page.click('#cam-pro'); await settle(); await page.waitForTimeout(300);
  sets = await last();
  check(!(await page.isVisible('#pro-row')) && !(await page.isVisible('#pro-slider')) && sets.every((s) => !Object.values(s).includes('manual')) && sets.find((s) => 'exposureCompensation' in s).exposureCompensation === 0, 'closing 专业 hides the row and leaves nothing set by hand');
  check(Math.abs((await stageH()) - plainH) < 1.5, 'and the picture is as large as before');

  // ---------- with a line of guidance above the row (the layout of a reference pose) ----------
  await page.click('#cam-pro'); await page.waitForTimeout(300);
  await page.evaluate(() => { document.getElementById('camera').classList.add('guided'); document.getElementById('tip').textContent = '下巴收一点，肩膀放松，看镜头'; dispatchEvent(new Event('resize')); });
  await page.waitForTimeout(300);
  f = await fits();
  const order = await page.evaluate(() => document.getElementById('tip').getBoundingClientRect().bottom <= document.getElementById('pro-row').getBoundingClientRect().top + 1 && document.getElementById('pro-row').getBoundingClientRect().bottom <= document.getElementById('zooms').getBoundingClientRect().top + 1);
  check(f.page && f.row && !f.out.length && f.shutter && order && (await stageH()) > 250, `with guidance showing: the row sits under it, the picture is still ${Math.round(await stageH())} px high, the shutter stays on the screen`);
  if (out) await page.screenshot({ path: join(out, 'pro-guided.png') });
  await page.evaluate(() => { document.getElementById('camera').classList.remove('guided'); document.getElementById('tip').textContent = ''; dispatchEvent(new Event('resize')); });
  await page.click('#cam-pro'); await page.waitForTimeout(300);

  // ---------- a wide screen ----------
  await page.setViewportSize({ width: 1280, height: 800 }); await page.waitForTimeout(400);
  await page.click('#cam-pro'); await page.waitForTimeout(300); await page.click('#pro-row [data-pro=wb]'); await page.waitForTimeout(300);
  f = await fits();
  check(f.page && f.row && !f.out.length && f.shutter && await page.isVisible('#pro-slider'), `1280 wide: nothing sticks out sideways ${JSON.stringify(f.out)}`);
  if (out) await page.screenshot({ path: join(out, 'pro-1280.png') });

  check(errors.length === 0, `no page errors ${errors.join(' | ')}`);
  if (fails.length) process.exitCode = 1;
  console.log(fails.length ? `\n${fails.length} failed` : '\nall passed');
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally { await browser.close(); server?.kill(); }

#!/usr/bin/env node
// 用途：在真机或模拟器上直接跟壳里的原生相机（NativeCamera.kt）对话，核对相机「专业」的手动参数真的起作用：
// 设了快门速度 / 感光度画面真的变暗变亮、相机报回来的数字对得上、每一项都回得了自动。
// Needs a debug build, whose page can be inspected (a release build cannot):
//   node scripts/build.mjs && node scripts/copy-pack.mjs android/app/src/main/assets/web
//   (cd android && ./gradlew -q assembleSideloadDebug -PpaidaoVersionCode=$((100 + $(git rev-list --count HEAD))))
//   adb install -r android/app/build/outputs/apk/sideload/debug/app-sideload-debug.apk
// Start the app and allow the camera, then
//   node scripts/device-nativecam.mjs [--serial <adb serial>] [--id <camera id>] [--app: part two only] [--shots <a directory for one screenshot of 专业 in the app>]
// Part one: it sends the page to the album (which lets go of the camera), takes the camera over through
// window.PaidaoCam the way web/nativecam.js does, decodes the frames and measures how bright the picture is.
// Part two, on a phone whose app uses this camera itself (a back camera with several lenses): the page is
// loaded anew and 专业 is worked with real fingers (adb), while the script listens to what the page sends
// the camera and what the camera answers.
// Point the phone at something lit: a covered lens stays black whatever is set (the camera's own numbers are
// still checked). The numbers sent are made by core/nativepro.js, the same code the page uses.
// 免按快门 is switched off for the run and put back as it was; no photo is taken. Exits 1 when a check fails.
import { arg, flag, sleep, check, note, done, connect, device } from './device-lib.mjs';
import { fingers } from './device-touch.mjs';
import { nativeProCaps, nativeProCommand, NATIVE_WB } from '../core/nativepro.js';
import { proControls, proConstraints, proAuto, proLabel } from '../core/procam.js';

const { page, close } = await connect().catch((e) => { console.error(e.message); process.exit(1); });

if (!(await page('!!window.PaidaoCam'))) { console.error('this app has no window.PaidaoCam (Android 10 and older, or an old WebView): its camera is the browser\'s, check that with scripts/device-webcam.mjs'); close(); process.exit(1); }
console.log(`device: ${device()}`);
const hand = await fingers({ page, serial: arg('--serial') || '', shots: arg('--shots') || '' });
const items = () => page(`import('./album.js').then((m) => m.listItems()).then((all) => all.length)`).catch(() => -1);
const album0 = await items();
console.log(`settings before: ${await page(`localStorage.getItem('paidao.prefs')`)}`); // to put back by hand, should the run be cut off

const GEN = 4000 + (Date.now() % 1000);
const TAKE = `(() => {
  const port = window.PaidaoCam;
  const T = window.__cam = { gen: ${GEN}, opened: null, now: null, answers: {}, other: [], frames: 0, decoded: 0, rgb: null, error: null, decoder: null };
  const canvas = new OffscreenCanvas(64, 48), g = canvas.getContext('2d', { willReadFrequently: true });
  const codecOf = (d) => { for (let i = 0; i + 6 < Math.min(d.length, 200); i++) if (d[i] === 0 && d[i + 1] === 0 && d[i + 2] === 1 && (d[i + 3] & 31) === 7) return 'avc1.' + [...d.subarray(i + 4, i + 7)].map((b) => b.toString(16).padStart(2, '0')).join(''); return 'avc1.640032'; };
  port.onmessage = ({ data }) => {
    if (typeof data === 'string') {
      const m = JSON.parse(data);
      if (m.gen !== undefined && m.gen !== T.gen) return;
      if (m.t === 'opened') T.opened = m; else if (m.t === 'now') T.now = m; else if (m.t === 'pro') T.answers[m.seq] = m; else T.other.push(m);
      return;
    }
    const head = new DataView(data, 0, 16);
    if (head.getInt32(0) !== T.gen) return;
    const key = head.getInt32(4) === 1, bytes = new Uint8Array(data, 16);
    T.frames++;
    if (!T.decoder) {
      if (!key) return;
      T.decoder = new VideoDecoder({
        output: (f) => {
          g.drawImage(f, 0, 0, 64, 48); f.close();
          const d = g.getImageData(0, 0, 64, 48).data; let r = 0, gr = 0, b = 0;
          for (let i = 0; i < d.length; i += 4) { r += d[i]; gr += d[i + 1]; b += d[i + 2]; }
          const n = d.length / 4; T.rgb = [r / n, gr / n, b / n]; T.decoded++;
        },
        error: (e) => { T.error = String(e); },
      });
      T.decoder.configure({ codec: codecOf(bytes), optimizeForLatency: true });
    }
    try { T.decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: head.getFloat64(8), data: bytes })); } catch (e) { T.error = String(e); }
  };
  T.send = (m) => port.postMessage(JSON.stringify(m));
  T.until = (f, ms) => new Promise((ok) => { const t0 = Date.now(), tick = () => { const v = f(); if (v || Date.now() - t0 > ms) ok(v || null); else setTimeout(tick, 50); }; tick(); });
  return true;
})()`;
const cameras = JSON.parse(await page('window.PaidaoNative?.cameras ? window.PaidaoNative.cameras() : "[]"').catch(() => '[]') || '[]');
const id = arg('--id') ?? (cameras.find((c) => c.facing === 'environment' && c.lenses?.length > 1) || cameras.find((c) => c.facing === 'environment'))?.id ?? '0';
console.log(`camera ${id}${cameras.length ? ` of ${cameras.map((c) => `${c.id}(${c.facing}, ${c.lenses?.length || 0} lenses)`).join(' ')}` : ''}`);

let seq = 0;
/** Mean brightness and colour of the picture, after it had `ms` to settle. */
async function look(ms = 1500) {
  await sleep(ms);
  const rgb = await page('window.__cam.rgb');
  return rgb ? { y: (rgb[0] + rgb[1] + rgb[2]) / 3, rb: rgb[0] / Math.max(rgb[2], 1) } : { y: NaN, rb: NaN };
}
/** Sends a "pro" command made from a ProCamera state; returns the app's answer. */
async function set(controls, p, state, now) {
  const m = { cmd: 'pro', seq: ++seq, ...nativeProCommand(p, proConstraints(controls, { ...proAuto(), ...state }), now) };
  await page(`window.__cam.send(${JSON.stringify(m)})`);
  const answer = await page(`window.__cam.until(() => window.__cam.answers[${m.seq}], 3000)`);
  return { sent: m, answer };
}
const near = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(Math.abs(b), 1e-9);
/** A lens that is covered shows black whatever is set: then the brightness says nothing. */
const black = (...looks) => Math.max(...looks.map((l) => l.y)) < 4;
const BLACK = 'the picture stays black whatever is set (the lens is covered, or the room is dark): the brightness is not judged, the camera\'s own numbers are';

try {
  await hand.quiet();
  note(`the page runs ${await page(`fetch('./pack-manifest.json').then((r) => r.json()).then((m) => m.bundleId || m.version || '?')`).catch(() => '?')}`);
  if (!flag('--app')) await direct();
  if (cameras.some((c) => c.facing === 'environment' && c.lenses?.length > 1)) await inApp();
  else note('the app itself uses the browser\'s camera on this device (its back camera has one lens): 专业 in the app is scripts/device-webcam.mjs');
} catch (e) {
  check(false, `stopped: ${e.message}`);
} finally {
  // the page gets its own camera back, if it is still the script's
  if (await page('!!window.__cam').catch(() => false)) {
    await page('window.__cam.send({ cmd: "close" }); window.__cam.until(() => window.__cam.other.some((m) => m.t === "closed"), 2000)').catch(() => {});
    await page('setTimeout(() => location.reload(), 50)').catch(() => {});
    await sleep(2500);
  }
  const left = await items();
  check(left === album0, `no photo was taken during the run: the album has its ${album0} items (${left} now)`);
  await hand.loud();
  close();
}
done();

/** Part one: the camera of the shell, talked to directly. */
async function direct() {
  await hand.openAlbum(); // the page lets go of its camera: nothing else talks to the app's camera now
  await sleep(1800);
  await page(TAKE);

  // ---------- open ----------
  await page(`window.__cam.send({ cmd: 'open', gen: ${GEN}, id: ${JSON.stringify(id)}, zoom: 1 })`);
  const opened = await page('window.__cam.until(() => window.__cam.opened, 6000)');
  check(!!opened, `the camera opens: ${opened ? `${opened.w}×${opened.h}, zoom ${opened.min}–${opened.max}` : JSON.stringify(await page('window.__cam.other'))}`);
  if (!opened) throw new Error('not opened');
  const p = opened.pro;
  check(!!p && typeof p === 'object', `it says what can be set by hand: ${JSON.stringify(p)}`);
  await page('window.__cam.until(() => window.__cam.decoded > 5, 6000)');
  if (process.argv.includes('--lamp')) { await page(`window.__cam.send({ cmd: 'torch', on: true })`); await sleep(2500); note('the lamp is on: a dark room can be judged too'); }
  const st = await page('({ frames: window.__cam.frames, decoded: window.__cam.decoded, error: window.__cam.error })');
  check(st.decoded > 5 && !st.error, `the picture arrives and can be decoded (${st.frames} frames, ${st.decoded} decoded${st.error ? `, ${st.error}` : ''})`);
  const now0 = await page('window.__cam.until(() => window.__cam.now, 2500)');
  check(!!now0, `it reports what the camera is using: ${JSON.stringify(now0)}`);

  const controls = proControls(nativeProCaps(p)), by = Object.fromEntries(controls.map((c) => [c.key, c]));
  console.log(`专业 offers: ${controls.map((c) => c.key).join(' ') || 'nothing'}`);
  const auto0 = await look(1500);
  note(`on automatic the picture is ${auto0.y.toFixed(1)} bright`);

  // ---------- 曝光 (first, while the camera's own exposure is as it came) ----------
  if (by.ev) {
    let r = await set(controls, p, { ev: by.ev.min });
    const less = await look(2500);
    check(r.answer?.ok, `曝光 ${proLabel(by.ev, by.ev.min)} is taken (sent ${r.sent.ev} steps)`);
    r = await set(controls, p, { ev: by.ev.max });
    const more = await look(2500);
    // a picture that is white already cannot get much brighter
    if (black(auto0, less, more)) { check(r.answer?.ok, `曝光 ${proLabel(by.ev, by.ev.max)} is taken`); note(BLACK); }
    else check(r.answer?.ok && (more.y > less.y + 10 || (more.y > 250 && more.y > less.y + 4)), `曝光 ${proLabel(by.ev, by.ev.max)} is brighter: ${less.y.toFixed(1)} → ${more.y.toFixed(1)}`);
    await set(controls, p, {});
    const zero = await look(2500);
    check(Math.abs(zero.y - auto0.y) < 25, `曝光 back at 0: ${zero.y.toFixed(1)} bright (${auto0.y.toFixed(1)} at the start)`);
  }

  // ---------- 快门速度 + 感光度 ----------
  if (by.shutter && by.iso) {
    const fast = by.shutter.stops.find((s) => s >= 1 / 2000) ?? by.shutter.stops[0], slow = [...by.shutter.stops].reverse().find((s) => s <= 1 / 15) ?? by.shutter.stops.at(-1);
    const lo = by.iso.stops[0], hi = by.iso.stops.at(-1);
    let r = await set(controls, p, { shutter: fast, iso: lo }, now0);
    check(r.answer?.ok && r.answer.exp === true, `${proLabel(by.shutter, fast)} at ${proLabel(by.iso, lo)} is taken (sent ${r.sent.time} ns, ISO ${r.sent.iso})`);
    const dark = await look();
    let now = await page('window.__cam.now');
    check(near(now.time, r.sent.time, 0.1) && near(now.iso, r.sent.iso, 0.1), `the camera reports it is using them: ${now.time} ns, ISO ${now.iso}`);
    r = await set(controls, p, { shutter: slow, iso: hi }, now);
    check(r.answer?.ok && r.answer.exp === true, `${proLabel(by.shutter, slow)} at ${proLabel(by.iso, hi)} is taken (sent ${r.sent.time} ns, ISO ${r.sent.iso})`);
    const bright = await look(2000);
    now = await page('window.__cam.now');
    check(near(now.time, r.sent.time, 0.1) && near(now.iso, r.sent.iso, 0.1), `the camera reports it is using them: ${now.time} ns, ISO ${now.iso}`);
    if (black(auto0, dark, bright)) note(BLACK);
    else check(bright.y > dark.y + 10, `the picture follows: ${dark.y.toFixed(1)} bright with the short exposure, ${bright.y.toFixed(1)} with the long one`);
    // zooming must not undo it
    await page('window.__cam.send({ cmd: "zoom", zoom: 2 })');
    await sleep(1200);
    now = await page('window.__cam.now');
    check(near(now.time, r.sent.time, 0.1) && near(now.iso, r.sent.iso, 0.1), `zooming keeps them: ${now.time} ns, ISO ${now.iso}`);
    await page('window.__cam.send({ cmd: "zoom", zoom: 1 })');
    const r0 = r.sent; // what was set by hand last
    r = await set(controls, p, {}, now);
    check(r.answer?.ok && r.answer.exp === false, 'back to automatic is taken');
    const back = await look(2500);
    now = await page('window.__cam.now');
    // (an emulator's camera keeps the ISO it was last given, so its picture stays brighter: the time it reports is its own again)
    check(Math.abs(back.y - auto0.y) < 25 || !near(now.time, r0.time, 0.1), `the camera sets the exposure itself again: ${back.y.toFixed(1)} bright (${auto0.y.toFixed(1)} before), now ${now.time} ns, ISO ${now.iso}`);
  } else note('this camera cannot set shutter speed and ISO by hand');

  // ---------- 白平衡 ----------
  if (by.wb) {
    const seen = [];
    for (const k of by.wb.stops) {
      const r = await set(controls, p, { wb: k }), want = NATIVE_WB.find((x) => x.value === k).mode, c = await look(1500);
      check(r.answer?.ok && r.answer.awb === want, `白平衡 ${proLabel(by.wb, k)} is taken (mode ${want})`);
      seen.push(`${proLabel(by.wb, k)} ${c.rb.toFixed(2)}`);
    }
    note(`red against blue in the picture: ${seen.join(', ')} (a setting for warmer light should give a lower number)`);
    let r = await set(controls, p, {});
    check(r.answer?.ok && r.answer.awb === 1, '白平衡 back to automatic is taken');
    await page(`window.__cam.send({ cmd: 'pro', seq: ${++seq}, time: 0, iso: 0, ev: 0, awb: 99, focus: -1 })`);
    r = await page(`window.__cam.until(() => window.__cam.answers[${seq}], 3000)`);
    check(r?.ok && r.awb === 1, 'a white balance the camera does not have is answered with automatic');
  } else note('this camera has no white balance settings to choose from');

  // ---------- 对焦 ----------
  if (by.focus) {
    for (const t of [0, 0.5, 1]) {
      const v = by.focus.metres ? (t === 0 ? by.focus.min : t === 1 ? by.focus.max : by.focus.min * 2) : by.focus.min + (by.focus.max - by.focus.min) * t;
      const r = await set(controls, p, { focus: v });
      await sleep(1500);
      const now = await page('window.__cam.now');
      check(r.answer?.ok && r.answer.focus === true && Math.abs(now.focus - r.sent.focus) <= Math.max(0.3, r.sent.focus * 0.15),
        `对焦 ${proLabel(by.focus, v)} is taken: sent ${r.sent.focus} dioptres, the lens reports ${now.focus?.toFixed?.(2)}`);
    }
    const r = await set(controls, p, {});
    check(r.answer?.ok && r.answer.focus === false, '对焦 back to automatic is taken');
  } else note('this camera cannot be focused by hand');

  const end = await page('({ frames: window.__cam.frames, decoded: window.__cam.decoded, error: window.__cam.error, other: window.__cam.other })');
  check(!end.error && !end.other.some((m) => m.t === 'error'), `the camera kept running throughout (${end.decoded} pictures decoded${end.other.length ? `, ${JSON.stringify(end.other)}` : ''})`);
  await page('window.__cam.send({ cmd: "close" }); window.__cam.until(() => window.__cam.other.some((m) => m.t === "closed"), 2000)');
}

/** 专业 in the app, by its own buttons and a real finger; the camera is the one the page opened. */
async function inApp() {
  await page('location.reload()').catch(() => {}); // the page's own handlers again, and a camera on automatic
  await sleep(1500);
  if (!(await hand.until(`document.getElementById('video')?.videoWidth > 0 && !document.getElementById('cam-pro').hidden`, 15000))) { check(false, 'in the app: the camera page comes back with 专业'); return; }
  // listen in: what the page tells the camera, what the camera answers and reports
  await page(`(() => {
    const port = window.PaidaoCam, T = window.__see = { now: null, pro: null, sent: null, n: 0 };
    const hear = (e) => { if (typeof e.data !== 'string') return; try { const m = JSON.parse(e.data); if (m.t === 'now') { T.now = m; T.n++; } else if (m.t === 'pro') T.pro = m; } catch { /* not for us */ } };
    try { port.addEventListener('message', hear); } catch { /* an object without it */ }
    T.wrap = () => { const f = port.onmessage; if (typeof f === 'function') port.onmessage = (e) => { hear(e); return f(e); }; return typeof f === 'function'; };
    const post = port.postMessage.bind(port);
    try { port.postMessage = (s) => { try { const m = JSON.parse(s); if (m.cmd === 'pro') T.sent = m; } catch { /* not text */ } return post(s); }; } catch { /* cannot be replaced */ }
  })()`);
  await sleep(1600);
  if (!(await page('window.__see.n'))) { await page('window.__see.wrap()'); await sleep(1600); }
  // A phone left on its front camera (which is the browser's) is turned to the back one for this, and back afterwards.
  let turned = false;
  if (!(await page('window.__see.n'))) {
    await hand.tap('#cam-flip'); turned = true;
    await hand.until('window.__see.n > 0', 12000);
    await sleep(1500);
    note('the app was on its front camera: turned to the back one for this, and back when done');
  }
  try {
    check(await page('window.__see.n') > 0 && await page(`document.getElementById('video')?.videoWidth > 0`), 'in the app: the picture is the app\'s own camera (it reports what it is using)');
    if (process.argv.includes('--lamp')) { for (let i = 0; i < 3 && !(await page(`document.getElementById('cam-light').getAttribute('aria-label')`)).endsWith('常亮'); i++) await hand.tap('#cam-light', { pause: 900 }); await sleep(2000); }
    await pro();
  } finally {
    if (turned) { await hand.tap('#cam-flip').catch(() => {}); await sleep(1500); }
  }

  async function pro() {

  const label = (k) => page(`document.querySelector('#pro-row [data-pro=${k}] b')?.textContent ?? ''`);
  const said = () => page(`document.getElementById('toast')?.textContent || ''`);
  const hush = () => page(`document.getElementById('toast').textContent = ''`);
  const see = () => page('({ now: window.__see.now, pro: window.__see.pro, sent: window.__see.sent })');
  const bright = () => page(`(() => { const c = new OffscreenCanvas(64, 48), g = c.getContext('2d'); g.drawImage(document.getElementById('video'), 0, 0, 64, 48); const d = g.getImageData(0, 0, 64, 48).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (d.length / 4) / 3; })()`);
  /** A finger on the slider, from its middle to `to` (0 = left end, 1 = right end); then the camera has time to follow. */
  const drag = async (to) => {
    const r = await hand.rect('#pro-slider .ed-track');
    if (!r) throw new Error('no slider on the picture');
    hand.swipe(r.x + r.w * 0.5, r.y + r.h / 2, r.x + r.w * to, r.y + r.h / 2, 600);
    await sleep(1800);
    return { ...(await see()), y: await bright(), toast: await said() };
  };
  const pick = (k) => hand.tap(`#pro-row [data-pro=${k}]`);
  const auto = async () => { await hand.tap('#pro-slider [data-pro=auto]'); await sleep(1300); return see(); };
  const same = (now, sent) => !sent || (near(now?.time, sent.time, 0.1) && near(now?.iso, sent.iso, 0.1));

  await hand.tap('#cam-pro');
  const keys = await page(`[...document.querySelectorAll('#pro-row [data-pro]')].map((b) => b.dataset.pro).filter((k) => k !== 'reset')`);
  check(keys.length > 0, `in the app, with a real finger: 专业 opens and offers ${keys.join(' ')}`);
  const y0 = await bright();

  if (keys.includes('shutter')) {
    await hush(); await pick('shutter');
    const a = await drag(0.15), la = await label('shutter');
    check(la && la !== '自动' && !/调不了|没有接受/.test(a.toast) && a.pro?.ok && a.pro.exp === true, `快门速度 dragged: shown as ${la}, 感光度 ${await label('iso')}; the camera took it${a.toast ? `; the app said「${a.toast}」` : ''}`);
    check(same(a.now, a.sent), `the camera reports it is using them: ${a.now?.time} ns, ISO ${a.now?.iso}${a.sent ? ` (sent ${a.sent.time}, ${a.sent.iso})` : ' (what was sent could not be read)'}`);
    const b = await drag(0.85), lb = await label('shutter');
    check(lb !== la && lb !== '自动' && b.pro?.exp === true && same(b.now, b.sent) && !near(b.now?.time, a.now?.time, 0.1), `dragged to the other side: shown as ${lb}, the camera uses ${b.now?.time} ns`);
    hand.shot('pro-in-app');
    const [short, long] = a.now?.time < b.now?.time ? [a, b] : [b, a];
    if (black({ y: y0 }, a, b)) note(BLACK);
    else check(long.y > short.y + 8 || long.y > 250, `the picture follows: ${short.y.toFixed(1)} bright with the short exposure, ${long.y.toFixed(1)} with the long one`);
    if (keys.includes('iso')) {
      await pick('iso');
      const c = await drag(0.9), lc = await label('iso');
      check(lc !== '自动' && c.pro?.exp === true && same(c.now, c.sent), `感光度 dragged: shown as ${lc}, the camera uses ISO ${c.now?.iso}`);
    }
    if (keys.includes('ev')) { await hush(); await pick('ev'); await sleep(400); check(/不起作用/.test(await said()), `曝光 is idle while the exposure is set by hand: the app says「${await said()}」`); }
  }
  if (keys.includes('wb')) {
    await hush(); await pick('wb');
    const w = await drag(0.2), lw = await label('wb');
    check(lw !== '自动' && w.pro?.ok && w.pro.awb !== 1, `白平衡 dragged: shown as ${lw} (the camera's mode ${w.pro?.awb})`);
    const z = await auto();
    check((await label('wb')) === '自动' && z.pro?.awb === 1, `白平衡 back to 自动: the camera's mode ${z.pro?.awb}`);
    if (keys.includes('shutter')) check((await label('shutter')) !== '自动' && z.pro?.exp === true, `what was still set by hand is kept through that (快门速度 ${await label('shutter')})`);
  }
  if (keys.includes('focus')) {
    await pick('focus');
    const f = await drag(0.2), lf = await label('focus');
    check(lf !== '自动' && f.pro?.focus === true && (!f.sent || Math.abs(f.now?.focus - f.sent.focus) <= Math.max(0.3, f.sent.focus * 0.15)), `对焦 dragged: shown as ${lf}; the lens reports ${f.now?.focus?.toFixed?.(2)} dioptres${f.sent ? ` (sent ${f.sent.focus})` : ''}`);
    const z = await auto();
    check((await label('focus')) === '自动' && z.pro?.focus === false, '对焦 back to 自动');
  }
  if (await page(`!document.querySelector('#pro-row [data-pro=reset]').disabled`)) {
    await pick('reset'); await sleep(1500);
    const r = await see(), shown = [];
    for (const k of keys) if (k !== 'ev') shown.push(await label(k));
    check(shown.every((t) => t === '自动') && r.pro?.ok && r.pro.exp === false && r.pro.awb === 1 && r.pro.focus === false, `全部自动: every item shows 自动 again, and the camera is on automatic (${JSON.stringify(r.pro)})`);
  }
  if (keys.includes('ev')) {
    const before = await bright();
    await pick('ev');
    const e = await drag(0.95), le = await label('ev');
    check(e.pro?.ok && (e.sent ? e.sent.ev !== 0 : le !== ''), `曝光 dragged: shown as ${le}${e.sent ? ` (sent ${e.sent.ev} steps)` : ''}`);
    if (black({ y: before }, e)) note(BLACK);
    else if (e.sent) check(Math.sign(e.sent.ev) * (e.y - before) > 5 || e.y > 250, `the picture follows: ${before.toFixed(1)} → ${e.y.toFixed(1)}`);
    const z = await auto();
    check(z.pro?.ok && (!z.sent || z.sent.ev === 0), `曝光 back: shown as ${await label('ev')}`);
  }
  await hand.tap('#cam-pro');
  check(await page(`document.getElementById('pro-row').hidden`), '专业 closes again');
  }
}

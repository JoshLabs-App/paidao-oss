#!/usr/bin/env node
// 用途：在真机上核对「浏览器取景」的相机专业模式：这台手机的摄像头到底报了哪几项能手动，设了以后画面是不是真的跟着变、回不回得了自动。
// The camera the page opens itself (getUserMedia): in Chrome on the phone, in the app's front camera,
// and in the app's back camera on phones where the app does not bring its own (Android 10 and older).
//   in the app (a debug build, see device-nativecam.mjs for how to make one): start it, then
//     node scripts/device-webcam.mjs [--serial <adb serial>] [--front]
//   in Chrome on the phone: open https://pd.joshlabs.app/, allow the camera, then
//     node scripts/device-webcam.mjs --chrome [--serial <adb serial>] [--front]
// It uses the page's own core/procam.js on the camera that is showing, and measures the picture.
// Point the phone at something lit. Everything is put back on automatic at the end. Exits 1 on a failure.
import { flag, sleep, check, note, done, connect, device, adb } from './device-lib.mjs';

const { page, url, close } = await connect({ chrome: flag('--chrome') }).catch((e) => { console.error(e.message); process.exit(1); });
console.log(`device: ${device()}\npage: ${url}`);

const showing = () => page(`(() => { const v = document.getElementById('video'), t = v?.srcObject?.getVideoTracks?.()[0]; return v?.videoWidth > 0 && t ? { label: t.label, kind: t.constructor.name, w: v.videoWidth, h: v.videoHeight, facing: t.getSettings?.().facingMode || '' } : null; })()`);
/** Mean brightness and red against blue of the viewfinder's picture, after it had `ms` to settle. */
async function look(ms = 1800) {
  await sleep(ms);
  return page(`(() => {
    const v = document.getElementById('video'), k = document.createElement('canvas'); k.width = 64; k.height = 48;
    const q = k.getContext('2d'); q.drawImage(v, 0, 0, 64, 48);
    const d = q.getImageData(0, 0, 64, 48).data; let r = 0, g = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    const n = d.length / 4;
    return { y: (r + g + b) / (3 * n), rb: r / Math.max(b, 1) };
  })()`);
}
// what a camera calls "by itself"; Chrome on Android calls an exposure set by hand 'none', not 'manual'
const byItself = (mode) => mode === undefined || mode === 'continuous' || mode === 'single-shot';
const pretend = adb('shell', 'getprop', 'ro.kernel.qemu').trim() === '1'; // an emulator's camera has no colours to shift
let keeps = false; // this camera keeps a white balance once it was given one
const flip = async () => { await page(`document.getElementById('cam-flip').click()`); await sleep(3500); };

try {
  let cam = await page(`new Promise((ok) => { const t0 = Date.now(), tick = () => { const v = document.getElementById('video'); if (v?.videoWidth > 0 || Date.now() - t0 > 8000) ok(v?.videoWidth > 0); else setTimeout(tick, 200); }; tick(); })`) && await showing();
  check(!!cam, `the camera is showing${cam ? `: ${cam.label || '(no name)'} ${cam.w}×${cam.h}` : ' — open the camera page and allow the camera first'}`);
  if (!cam) throw new Error('no camera');
  if (flag('--front') && cam.facing !== 'user') { await flip(); cam = await showing(); }
  let auto = await look(1500);
  if (auto.y < 6 && !flag('--front')) { // a phone lying on its back sees nothing with the back camera
    note(`the picture is black (${auto.y.toFixed(1)}): the lens is covered, turning to the other camera`);
    await flip(); cam = await showing(); auto = await look(1500);
  }
  check(cam.kind !== 'MediaStreamTrackGenerator', `this camera is the browser's own (${cam.kind}, ${cam.label || 'no name'}, ${cam.facing || 'side unknown'})${cam.kind === 'MediaStreamTrackGenerator' ? ' — it is the app\'s: check that with device-nativecam.mjs' : ''}`);
  note(`on automatic the picture is ${auto.y.toFixed(1)} bright`);

  const caps = await page(`(() => { const c = document.getElementById('video').srcObject.getVideoTracks()[0].getCapabilities?.() || {}; const o = {}; for (const k of ['exposureMode', 'exposureTime', 'iso', 'exposureCompensation', 'whiteBalanceMode', 'colorTemperature', 'focusMode', 'focusDistance', 'zoom', 'torch']) if (c[k] !== undefined) o[k] = c[k]; return o; })()`);
  console.log(`the camera says it can: ${JSON.stringify(caps)}`);
  console.log(`it is using: ${JSON.stringify(await page(`(() => { const s = document.getElementById('video').srcObject.getVideoTracks()[0].getSettings(); const o = {}; for (const k of ['exposureMode', 'exposureTime', 'iso', 'exposureCompensation', 'whiteBalanceMode', 'colorTemperature', 'focusMode', 'focusDistance']) if (s[k] !== undefined) o[k] = s[k]; return o; })()`))}`);

  // the page's own ProCamera code, on the camera that is showing
  const keys = await page(`(async () => {
    const m = await import('./core/procam.js'), track = document.getElementById('video').srcObject.getVideoTracks()[0];
    const P = window.__pc = { m, cam: new m.ProCamera(), why: [] };
    P.cam.onChange = (w) => { if (w) P.why.push(w); };
    await P.cam.attach(track);
    P.set = async (key, t) => { const c = P.cam.control(key), v = m.proAt(c, t); const ok = await P.cam.set(key, v); const s = track.getSettings(); return { ok, label: m.proLabel(c, v), state: P.cam.state[key], why: P.why.splice(0), now: { exposureMode: s.exposureMode, exposureTime: s.exposureTime, iso: s.iso, exposureCompensation: s.exposureCompensation, whiteBalanceMode: s.whiteBalanceMode, colorTemperature: s.colorTemperature, focusMode: s.focusMode, focusDistance: s.focusDistance } }; };
    P.auto = async (key) => { const ok = await P.cam.auto(key); const s = track.getSettings(); return { ok, why: P.why.splice(0), now: { exposureMode: s.exposureMode, whiteBalanceMode: s.whiteBalanceMode, focusMode: s.focusMode, exposureCompensation: s.exposureCompensation } }; };
    return P.cam.controls.map((c) => c.key);
  })()`);
  const shown = await page(`!document.getElementById('cam-pro').hidden`);
  console.log(`专业 offers: ${keys.join(' ') || 'nothing'}`);
  // (the page may still be the one from before an update that the app has only fetched: the last part reloads it)
  note(`the page's code is ${await page(`fetch('./pack-manifest.json').then((r) => r.json()).then((m) => m.bundleId, () => 'not known')`)}`);
  check(shown === keys.length > 0, keys.length ? 'the 专业 button is on the screen' : 'no 专业 button, as there is nothing to set');
  const set = (key, t) => page(`window.__pc.set(${JSON.stringify(key)}, ${t})`), back = (key) => page(`window.__pc.auto(${JSON.stringify(key)})`);
  const told = (r) => (r.why.length ? ` (the page was told: ${JSON.stringify(r.why)})` : '');

  if (keys.includes('shutter') || keys.includes('iso')) {
    const k = keys.includes('shutter') ? 'shutter' : 'iso';
    let r = await set(k, 0.25);
    const a = await look();
    check(r.ok && r.state != null, `${k} ${r.label} is taken${told(r)}: the camera says ${JSON.stringify(r.now)}`);
    r = await set(k, 0.75);
    let b = await look();
    check(r.ok && r.state != null, `${k} ${r.label} is taken${told(r)}: the camera says ${JSON.stringify(r.now)}`);
    if (k === 'shutter' && keys.includes('iso') && Math.abs(a.y - b.y) <= 8) {
      // a dim room: at the low ISO the camera was on, even the long exposure shows next to nothing
      r = await set('iso', 1);
      b = await look();
      note(`too dark to tell at that ISO (${a.y.toFixed(1)} and ${b.y.toFixed(1)}): the long exposure again at ${r.label}`);
    }
    check(Math.abs(a.y - b.y) > 8 && (k === 'iso' ? b.y > a.y : true), `the picture follows: ${a.y.toFixed(1)} → ${b.y.toFixed(1)} bright`);
    r = await back(k);
    const z = await look(2500);
    check(r.ok && byItself(r.now.exposureMode), `back to automatic: the camera says ${JSON.stringify(r.now)}, ${z.y.toFixed(1)} bright (${auto.y.toFixed(1)} at the start)`);
  } else note('shutter speed and ISO cannot be set by hand on this camera');

  if (keys.includes('ev')) {
    let r = await set('ev', 0);
    const a = await look(2500);
    r = await set('ev', 1);
    const b = await look(2500);
    check(r.ok && (b.y > a.y + 8 || (b.y > 250 && b.y > a.y + 4)), `曝光 from its lowest to its highest (${r.label}): ${a.y.toFixed(1)} → ${b.y.toFixed(1)} bright${told(r)}`);
    r = await back('ev');
    const z = await look(2500);
    check(r.ok && Math.abs(z.y - auto.y) < 30, `曝光 back at 0: ${z.y.toFixed(1)} bright (${auto.y.toFixed(1)} at the start)`);
  } else note('曝光 cannot be set on this camera');

  if (keys.includes('wb')) {
    let r = await set('wb', 0);
    const a = await look(2500);
    check(r.ok && r.state != null, `白平衡 ${r.label} is taken${told(r)}: the camera says ${JSON.stringify(r.now)}`);
    r = await set('wb', 1);
    const b = await look(2500);
    check(r.ok && r.state != null, `白平衡 ${r.label} is taken${told(r)}: the camera says ${JSON.stringify(r.now)}`);
    const colour = `red against blue ${a.rb.toFixed(2)} at the low end, ${b.rb.toFixed(2)} at the high end (should rise)`;
    if (pretend) note(`the colour (not shown by an emulator's camera): ${colour}`); else check(b.rb > a.rb * 1.08, `the colour follows: ${colour}`);
    r = await back('wb');
    const z = await look(2500);
    keeps = r.why.some((w) => w.stuck?.includes('wb'));
    if (keeps) await page(`window.__pc.cam.keep(['wb'])`); // as the app does when it cannot open the camera anew: the item shows what the camera holds
    if (keeps) note(`this camera keeps the white balance it was given (it says ${JSON.stringify(r.now.whiteBalanceMode)} after being told to go back; Chrome on Android does): the app opens the camera anew, checked below`);
    else check(r.ok && byItself(r.now.whiteBalanceMode), `白平衡 back to automatic: the camera says ${JSON.stringify(r.now)}, red against blue ${z.rb.toFixed(2)} (${auto.rb.toFixed(2)} at the start)`);
  } else note('white balance cannot be set by hand on this camera');

  if (keys.includes('focus')) {
    for (const t of [0, 1]) {
      const r = await set('focus', t);
      await sleep(1500);
      check(r.ok && r.state != null, `对焦 ${r.label} is taken${told(r)}: the camera says ${JSON.stringify(r.now)}`);
    }
    const r = await back('focus');
    check(r.ok && byItself(r.now.focusMode), `对焦 back to automatic: the camera says ${JSON.stringify(r.now)}`);
  } else note('the focus cannot be set by hand on this camera');

  // ---------- the app itself, by its own buttons: 快门速度 by hand stays set; 白平衡 goes back to 自动 ----------
  await page('window.__pc?.cam.reset()'); await sleep(600);
  await page('location.reload()'); await sleep(1500); // a camera opened anew, on automatic whatever it kept above
  const up = await page(`new Promise((ok) => { const t0 = Date.now(), tick = () => { const v = document.getElementById('video'); if (v?.videoWidth > 0 || Date.now() - t0 > 12000) ok(v?.videoWidth > 0); else setTimeout(tick, 200); }; tick(); })`);
  if (!up || !(await page(`!document.getElementById('cam-pro').hidden`))) note('the app\'s own 专业 was not tried (the camera page did not come back by itself)');
  else {
    const ui = (js) => page(`(async () => { const $ = (q) => document.querySelector(q), wait = (ms) => new Promise((r) => setTimeout(r, ms)); const track = () => document.getElementById('video').srcObject?.getVideoTracks?.()[0];
      const keys = (key, n) => { for (let i = 0; i < n; i++) $('#pro-slider .ed-track').dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); };
      const label = (k) => $('#pro-row [data-pro=' + k + '] b')?.textContent; ${js} })()`);
    if (keys.includes('shutter')) {
      const r = await ui(`if ($('#pro-row').hidden) $('#cam-pro').click(); await wait(300); $('#pro-row [data-pro=shutter]').click(); await wait(300); keys('ArrowLeft', 3); await wait(1500);
        return { label: label('shutter'), toast: $('#toast')?.textContent || '', mode: track().getSettings().exposureMode };`);
      check(r.label && r.label !== '自动' && !r.toast.includes('调不了') && !byItself(r.mode), `in the app: 快门速度 by hand stays set, shown as ${r.label} (the camera says ${JSON.stringify(r.mode)}${r.toast ? `; the app said「${r.toast}」` : ''})`);
    }
    if (keys.includes('wb')) {
      const r = await ui(`if ($('#pro-row').hidden) $('#cam-pro').click(); await wait(300); $('#pro-row [data-pro=wb]').click(); await wait(300); keys('ArrowLeft', 4); await wait(1500);
        const was = track(), set = { label: label('wb'), mode: was.getSettings().whiteBalanceMode, k: was.getSettings().colorTemperature };
        $('#pro-slider [data-pro=auto]').click();
        const t0 = Date.now(); while (Date.now() - t0 < 9000) { await wait(250); const t = track(); if (t && t.readyState === 'live' && (t.getSettings().whiteBalanceMode ?? 'continuous') === 'continuous' && document.getElementById('video').videoWidth > 0) break; }
        await wait(800);
        const t = track();
        return { set, anew: t !== was, mode: t?.getSettings().whiteBalanceMode, exposure: t?.getSettings().exposureMode, label: label('wb'), shutter: label('shutter'), open: !$('#pro-row').hidden, toast: $('#toast')?.textContent || '' };`);
      check(!byItself(r.set.mode) && r.set.label !== '自动', `in the app: 白平衡 by hand is taken, shown as ${r.set.label} (the camera says ${r.set.mode} ${r.set.k})`);
      check(byItself(r.mode) && r.label === '自动' && r.open, `in the app: 白平衡 back to 自动 really is automatic again (the camera says ${JSON.stringify(r.mode)}${r.anew ? ', it was opened anew' : ''})${r.toast ? `; the app said「${r.toast}」` : ''}`);
      if (keys.includes('shutter')) check(r.shutter !== '自动' && !byItself(r.exposure), `in the app: what was still set by hand is kept through that (快门速度 ${r.shutter}, the camera says ${JSON.stringify(r.exposure)})`);
      if (keeps) check(r.anew, 'in the app: a camera that keeps its white balance was opened anew for it');
    }
    await ui(`$('#pro-row [data-pro=reset]')?.click(); await wait(1200); if (!$('#pro-row').hidden) $('#cam-pro').click(); return true;`);
  }
} catch (e) {
  check(false, `stopped: ${e.message}`);
} finally {
  await page('window.__pc?.cam.reset()').catch(() => {});
  close();
}
done();

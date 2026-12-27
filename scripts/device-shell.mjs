// 用途：真机上查新外壳那几样：全分辨率照片、闪光灯和手电、按住画面对焦并锁定、60 帧录像、音量键快门（按一下、按住连拍）。
// 真手指点、真按键。会拍照和录像；结束后只删这次自己拍的（应用相册和手机相册两份），设置原样写回。
//   node scripts/device-shell.mjs --serial <adb serial>      (a debug build, open, unlocked, the lens at something lit)
import { arg, check, note, done, connect, device, sleep, adb } from './device-lib.mjs';
import { fingers } from './device-touch.mjs';
const { page, close } = await connect(), hand = await fingers({ page, serial: arg('--serial') || '' });
console.log(device());
const ids = () => page(`import('./album.js').then((m) => m.listItems()).then((a) => a.map((x) => x.id))`);
const before = new Set(await ids()), prefs = await page(`localStorage.getItem('paidao.prefs')`);
const fresh = async () => (await ids()).filter((x) => !before.has(x));
/** How bright the live picture is, 0..255. */
const light = () => page(`(() => { const v = document.getElementById('video'), c = new OffscreenCanvas(32, 32), g = c.getContext('2d'); g.drawImage(v, 0, 0, 32, 32); const d = g.getImageData(0, 0, 32, 32).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += (d[i] + d[i + 1] + d[i + 2]) / 3; return s / 1024; })()`);
const live = () => hand.until(`document.getElementById('camera').classList.contains('active') && document.getElementById('video').videoWidth > 0 && !document.getElementById('video').paused`, 12000);
/** The newest photo of this run once it is finished: its size, its own notes about how it was taken, how bright. */
const newest = async (n) => {
  if (!(await hand.until(`import('./album.js').then((m) => m.listItems()).then((a) => { const f = a.filter((x) => !${JSON.stringify([...before])}.includes(x.id)); return f.length >= ${n} && !f[0].stale; })`, 25000))) return null;
  return page(`import('./album.js').then((m) => m.listItems()).then(async (a) => { const x = a[0], b = await createImageBitmap(x.blob), r = await createImageBitmap(x.raw), c = new OffscreenCanvas(32, 32), g = c.getContext('2d'); g.drawImage(r, 0, 0, 32, 32); const d = g.getImageData(0, 0, 32, 32).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += (d[i] + d[i + 1] + d[i + 2]) / 3; return { type: x.type, sum: [...new Uint8Array(await crypto.subtle.digest('SHA-256', await x.raw.arrayBuffer()))].slice(0, 4).join('-'), w: x.w, h: x.h, bw: b.width, bh: b.height, kb: Math.round(x.blob.size / 1024), flash: x.exif?.flash, iso: x.exif?.iso, time: x.exif?.exposureTime, bright: Math.round(s / 1024), copy: !!x.galleryUri }; })`);
};
const photo = async (press) => { const n = (await fresh()).length, t = Date.now(); await press(); const p = await newest(n + 1); return p && { ...p, ms: Date.now() - t }; };
const shutter = () => hand.tap('#shutter', { pause: 200 });
const setting = async (key, value) => {
  await hand.tap('#cam-set');
  if (value === undefined) await page(`document.querySelector('#camset input[data-set=${key}]').click()`); else await page(`document.querySelector('#camset [data-set=${key}] [data-value="${value}"]').click()`);
  await sleep(300); await hand.tap('#camset-close'); await sleep(2500); await live();
};
const lamp = async (want) => { for (let i = 0; i < 4 && !(await page(`document.getElementById('cam-light').getAttribute('aria-label')`)).endsWith(want); i++) await hand.tap('#cam-light', { pause: 900 }); return page(`document.getElementById('cam-light').getAttribute('aria-label')`); };
const only = arg('--only'); // one part by its name
const part = async (name, fn) => { if (only && !name.includes(only)) return; console.log(name); try { await fn(); } catch (e) { check(false, `${name}: ${e.message}`); } };
try {
  await hand.quiet();
  await page(`document.querySelector('.view.active')?.id === 'camera' || document.querySelector('.view.active [data-go=camera]')?.click()`);
  check(await live(), 'the camera is on'); await sleep(2000);
  const L0 = await light(); note(`the live picture is ${L0.toFixed(1)} bright`);

  await part('全分辨率', async () => {
    const small = await photo(shutter); note(`without: ${JSON.stringify(small)}`);
    await setting('full');
    check(await page(`JSON.parse(localStorage.getItem('paidao.prefs')).photo.full`) === true, 'switched on');
    const big = await photo(shutter); note(`with: ${JSON.stringify(big)}`);
    check(big && small && big.w * big.h > 1.5 * small.w * small.h, `larger: ${small?.w}×${small?.h} → ${big?.w}×${big?.h}, ready in ${big?.ms} ms`);
    check(big && small && Math.abs(big.w / big.h - small.w / small.h) < 0.02, 'the same shape');
    check(big && small && Math.abs(big.bright - small.bright) < 25, `as bright as before: ${small?.bright} → ${big?.bright}`);
    check(big?.copy, 'and in the phone\'s gallery');
  });
  await part('闪光灯和手电', async () => {
    const dark = await light(); await lamp('常亮'); await sleep(2000);
    const name = await page(`document.getElementById('cam-light').getAttribute('aria-label')`), lit = await light();
    note(`${name}: ${dark.toFixed(1)} → ${lit.toFixed(1)}`);
    check(lit > dark + 5, 'the lamp is seen in the picture');
    check((await lamp('闪光')).endsWith('闪光'), 'the flash is chosen'); await sleep(1200);
    const p = await photo(shutter); note(JSON.stringify(p));
    check(p?.flash, 'a photo with the flash says so');
    check(p && p.bright > dark + 5, `and the light is in it: ${p?.bright}`);
    const q = await photo(shutter); check(q && q.sum !== p?.sum, 'the next photo is another picture');
    await lamp('关'); await sleep(1500); const off = await light(); check(off < lit - 3 || lit <= dark + 5, `off again: ${off.toFixed(1)}`);
  });
  await part('按住对焦', async () => {
    const n = (await fresh()).length, r = await hand.rect('#stage'), x = r.x + r.w * 0.35, y = r.y + r.h * 0.4;
    hand.swipe(x, y, x, y, 900); await sleep(1300);
    check(await page(`!document.getElementById('focus-mark').hidden && document.getElementById('focus-mark').classList.contains('locked')`), 'held: the mark is there and locked');
    const at = await page(`(() => { const m = document.getElementById('focus-mark').style; return [parseFloat(m.left), parseFloat(m.top)]; })()`);
    check(Math.abs(at[0] - 35) < 3 && Math.abs(at[1] - 40) < 3, `where the finger was: ${at}`);
    hand.swipe(x, y, x, y, 900); await sleep(900);
    check(await page(`document.getElementById('focus-mark').hidden`), 'held on the mark again: by itself again');
    await sleep(1500); check((await fresh()).length === n, 'no photo was taken by it');
  });
  await part('音量键', async () => {
    let n = (await fresh()).length;
    adb('shell', 'input', 'keyevent', '25'); await sleep(3500);
    check((await fresh()).length === n + 1, `pressed once: ${(await fresh()).length - n} photo`);
    n = (await fresh()).length;
    adb('shell', 'input', 'keyevent', '--duration', '1800', '24'); await sleep(6000);
    const got = (await fresh()).length - n; check(got >= 3, `held for 1.8 s: ${got} photos`);
    await hand.until(`import('./album.js').then((m) => m.listItems()).then((a) => a.every((x) => !x.stale))`, 40000);
  });
  await part('60 帧', async () => {
    await hand.tap('#modes button', { text: '视频' }); await sleep(1500); await live();
    const offered = await page(`(() => { document.getElementById('cam-set').click(); const a = [...document.querySelectorAll('#camset [data-set=fps] [data-value]')].map((b) => b.dataset.value); document.getElementById('camset-close').click(); return a; })()`);
    // a phone may keep 60 for its own camera app: then it is not offered
    const ranges = adb('shell', 'dumpsys media.camera | grep -A8 "aeAvailableTargetFpsRanges (10014)"').split('aeAvailableTargetFpsRanges (10014)').slice(1).map((t) => t.split('\n').slice(1).join('\n').split(/android\.|--/)[0].match(/\d+/g).map(Number));
    const can = ranges.some((r) => r.some((n) => n >= 60));
    check(offered.includes('60') === can, `offered: ${offered}; the phone gives other apps ${can ? '60' : `at most ${Math.max(...ranges.flat())}`}`);
    if (!offered.includes('60')) { note('60 帧这台手机测不了'); return; }
    await setting('fps', 60);
    const rate = () => page(`new Promise((ok) => { const v = document.getElementById('video'); let n = 0; const t0 = performance.now(), f = () => { n++; performance.now() - t0 < 3000 ? v.requestVideoFrameCallback(f) : ok(n / (performance.now() - t0) * 1000); }; v.requestVideoFrameCallback(f); setTimeout(() => ok(n / 6), 6000); })`);
    const seen = await rate(); check(seen > 45, `the camera gives ${seen.toFixed(1)} pictures a second`);
    const n = (await fresh()).length; await shutter(); await sleep(4000); await shutter();
    await hand.until(`import('./album.js').then((m) => m.listItems()).then((a) => a.length > ${before.size + n})`, 20000); await sleep(2000);
    const v = await page(`import('./album.js').then((m) => m.listItems()).then(async (a) => { const x = a[0], e = document.createElement('video'); if (x.type !== 'video') return { type: x.type }; e.muted = true; e.src = URL.createObjectURL(x.blob); await new Promise((ok, no) => { e.onloadeddata = ok; e.onerror = () => no(new Error('cannot be played')); }); let n = 0, first = null, last = 0; const f = (t, m) => { n++; first ??= m.mediaTime; last = m.mediaTime; e.requestVideoFrameCallback(f); }; let p = 0; e.requestVideoFrameCallback(f); await e.play(); await new Promise((ok) => { e.onended = ok; setTimeout(ok, 9000); }); p = e.getVideoPlaybackQuality().totalVideoFrames; return { type: x.type, seconds: x.seconds, w: e.videoWidth, h: e.videoHeight, frames: p, fps: p / (last - first || 1), copy: !!x.galleryUri }; })`);
    note(JSON.stringify(v)); check(v.type === 'video' && v.fps > 45 && v.copy, `the film has ${v.fps?.toFixed?.(1)} pictures a second`);
  });
} finally {
  try {
    const mine = await fresh();
    const left = await page(`Promise.all([import('./album.js'), import('./native.js')]).then(async ([m, n]) => { let bad = 0; for (const id of ${JSON.stringify(mine)}) { const x = await m.getItem(id); if (!x) continue; for (const u of new Set([...(x.galleryUris || []), x.galleryUri].filter(Boolean))) if (!n.trashInGallery(u)) bad++; await m.deleteItem(id); } return bad; })`);
    const now = await ids();
    check(!left && now.length === before.size && now.every((x) => before.has(x)), `the ${mine.length} photos and films of this run are gone, the owner's ${before.size} are all there`);
  } catch (e) { check(false, `cleaning up: ${e.message}`); }
  await page(`localStorage.setItem('paidao.prefs', ${JSON.stringify(prefs)})`);
  await hand.loud();
  check(await page(`localStorage.getItem('paidao.prefs')`).catch(() => null) === prefs, 'the settings are as they were');
  close();
}
done();

// Walks taking pictures in a headless Chrome: 取景辅助 (lines, level, histogram, marks), and that none of
// it gets into a photo or a video; the shutter (定时, 间隔拍摄, 连拍) and how a photo gets into the album;
// photos and videos taken sideways; selfies as a mirror image or not; 全分辨率, 闪光灯; the video settings.
// The camera is a made-up one that shows a chart of known colours.
// The walks need nothing of each other and run side by side. Exit code 1 on a failure.
//   npm run walk:shoot [-- --only aids|small|shutter|plain|sideways|gear|lying] [-- --shots <dir>] [-- --url <url>]
import { openApp, checks, arg } from './chart-camera.mjs';
const { check, crashed, end } = checks();

/** The app with the camera running, and what the walks do with it. */
async function shootApp(port, o) {
  const app = await openApp({ port, ...o }), { page, settle } = app;
  await app.load();
  const box = (sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, b: r.bottom, r: r.right }; }, sel);
  const seen = (sel) => page.evaluate((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return !!r && r.width > 0 && r.height > 0; }, sel);
  const prefs = () => page.evaluate(() => JSON.parse(localStorage.getItem('paidao.prefs')));
  /** The phone is held like this: beta / gamma as a browser reports them. Sent often enough for the smoothing to arrive. */
  const hold = async (beta, gamma) => { await page.evaluate(([b, g]) => { for (let i = 0; i < 25; i++) window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { beta: b, gamma: g })); }, [beta, gamma]); await settle(150); };
  /** A setting in 设置 (the sheet is open): a switch, or one of several. */
  const set = async (key, value) => { await page.click(value === undefined ? `#camset label:has([data-set=${key}])` : `#camset [data-set=${key}] [data-value="${value}"]`); await settle(120); };
  const settings = async (...list) => { await page.click('#cam-set'); for (const x of list) await set(...x); await page.click('#camset-close'); await settle(300); };
  const items = () => page.evaluate(async () => (await (await import('./album.js')).listItems()).map(({ blob, raw, thumb, ...x }) => ({ ...x, size: blob?.size, rawSize: raw?.size })));
  /** The album once it holds more than n things (newest first), or as it is after `ms`. */
  const grown = async (n, ms = 12000) => { let list; for (const t0 = Date.now(); (list = await items()).length <= n && Date.now() - t0 < ms;) await settle(80); return list; };
  /** The album once every photo in it is finished. */
  const finished = async (ms = 20000) => { let list; for (const t0 = Date.now(); (list = await items()).some((x) => x.stale) && Date.now() - t0 < ms;) await settle(60); return list; };
  /** Press the shutter and wait for the finished photo. */
  const photo = async () => { const n = (await items()).length; await page.click('#shutter'); await grown(n); const list = await finished(); await settle(250); return list[0]; };
  return { ...app, box, seen, prefs, hold, set, settings, items, grown, finished, photo };
}
/** One walk: an app of its own, closed at the end. */
async function walk(port, steps, o = {}) {
  const app = await shootApp(port, o);
  try { await steps(app); check(!app.errors.length, `no errors on the page ${app.errors.slice(0, 3).join(' | ')}`); } catch (e) { crashed(e); } finally { await app.close(); }
}

/** What the marks over the picture show: how many cells are striped, how many red, and where. */
const marksOf = (page) => page.evaluate(() => {
  const m = document.getElementById('marks'), px = m.getContext('2d').getImageData(0, 0, m.width, m.height).data, out = { stripes: 0, red: 0, cells: m.width * m.height };
  for (let i = 0; i < px.length; i += 4) if (px[i + 3] === 235) out.red++; else if (px[i + 3]) out.stripes++;
  return out;
});
const inked = (page) => page.evaluate(() => { const c = document.getElementById('hist'), px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < px.length; i += 4) if (px[i]) n++; return n; });

/** 设置 and 取景辅助. */
async function aids({ page, settle, shot, box, seen, prefs, hold, set, settings, items, grown, photo }) {
  const lines = () => page.evaluate(() => document.querySelector('#grid-lines path').getAttribute('d'));
  const { GRIDS } = await import('../core/aids.js');
  check(await lines() === GRIDS.thirds.path && !(await seen('#hist')) && !(await seen('#marks')) && !(await seen('#level')), 'as it starts: the lines of thirds, nothing else');
  const clean = await photo();
  await settings();
  check(!(await seen('#camset')), '完成 closes 设置');
  await page.click('#cam-set');
  await shot('shoot-settings');
  check(await page.evaluate(() => window.__paidaoBack()) && !(await seen('#camset')), 'so does the back button, and the app stays open');
  await page.click('#cam-set');
  for (const k of ['golden', 'diagonal', 'cross', 'off', 'thirds']) { await set('grid', k); if (await lines() !== GRIDS[k].path) check(false, `构图线 ${GRIDS[k].name}`); }
  check(await page.evaluate(() => document.querySelector('#camset [data-set=grid] [aria-checked=true]').textContent) === '三分', '构图线: each of them, and off');
  await set('grid', 'golden');

  // ---------- 直方图 ----------
  await set('histogram'); await page.click('#camset-close'); await settle(500);
  const st = await box('#stage'), hist = await box('#hist');
  check(await inked(page) > 200 && hist.x >= st.x && hist.b <= st.b && hist.w < st.w * 0.5, `直方图 in a corner of the picture (${await inked(page)} dots)`);

  // ---------- 过曝提示, 对焦提示 ----------
  await settings(['histogram'], ['zebra']);
  await settle(300);
  const normal = await marksOf(page);
  await page.evaluate(() => { window.__light = 'brightness(1.9)'; }); await settle(600);
  const bright = await marksOf(page);
  check(bright.stripes > normal.stripes + bright.cells * 0.05 && !bright.red, `过曝提示: stripes where it is blown out (${normal.stripes} → ${bright.stripes} of ${bright.cells} cells)`);
  await shot('shoot-zebra');
  await page.evaluate(() => { window.__light = 'none'; });
  await settings(['zebra'], ['peaking']); await settle(500);
  const sharp = await marksOf(page);
  await page.evaluate(() => { window.__light = 'blur(7px)'; }); await settle(600);
  const soft = await marksOf(page);
  check(sharp.red > 60 && soft.red < sharp.red * 0.1 && !sharp.stripes, `对焦提示: red on sharp edges only (${sharp.red} cells, out of focus ${soft.red})`);
  await page.evaluate(() => { window.__light = 'none'; });

  // ---------- 水平仪 ----------
  await settings(['level']);
  check(!(await seen('#level')), '水平仪: nothing to show before the phone says how it is held');
  const level = () => page.evaluate(() => { const l = document.getElementById('level'); return { on: !l.hidden, ok: l.classList.contains('ok'), flat: l.classList.contains('flat'), t: l.children[1].style.transform }; });
  await hold(88, 0); let l = await level();
  check(l.on && l.ok && !l.flat, `upright and straight: golden (${l.t})`);
  await hold(60, 20); l = await level();
  check(l.on && !l.ok && Math.abs(parseFloat(l.t.slice(7))) > 0.5, `a little off: the line leans (${l.t})`);
  await hold(2, -88); l = await level();
  check(l.on && !l.flat, `on its side (${l.t})`);
  await hold(1, 6); l = await level();
  check(l.on && l.flat && !l.ok && /translate\((?!0\.0px, 0\.0px)/.test(l.t), `held flat: two crosses (${l.t})`);
  await hold(0, 0); l = await level();
  check(l.flat && l.ok, 'straight down: golden');
  await hold(90, 0);

  // ---------- all of it at once ----------
  await settings(['histogram'], ['zebra']); await settle(500);
  await shot('shoot-aids');
  const kept = (await prefs()).aids;
  check(kept.grid === 'golden' && kept.level && kept.histogram && kept.zebra && kept.peaking, 'the choices are kept');
  const dressed = await photo();
  const apart = await page.evaluate(async ([a, b]) => {
    const { getItem } = await import('./album.js'), draw = async (id) => { const m = await createImageBitmap((await getItem(id)).blob), c = document.createElement('canvas'); c.width = m.width; c.height = m.height; const g = c.getContext('2d'); g.drawImage(m, 0, 0); return g.getImageData(0, 0, c.width, c.height); };
    const [p, q] = [await draw(a), await draw(b)]; let worst = 0;
    if (p.width !== q.width || p.height !== q.height) return -1;
    for (let y = 8; y < p.height; y++) for (let x = 8; x < p.width; x++) for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(p.data[(y * p.width + x) * 4 + c] - q.data[(y * p.width + x) * 4 + c]));
    return worst;
  }, [clean.id, dressed.id]);
  check(apart >= 0 && apart <= 6, `a photo taken with all of it on is the photo without it (largest difference ${apart})`);

  // ---------- video, and the other parts of the page ----------
  await page.click('#modes [data-mode=video]'); await settle(200);
  const before = (await items()).length;
  await page.click('#shutter'); await settle(1500);
  check(await seen('#marks') && await inked(page) > 200, 'it works while recording');
  await page.click('#shutter');
  check((await grown(before))[0].type === 'video', 'the video is saved');
  await settle(300);
  const film = await page.evaluate(async () => {
    const { listItems } = await import('./album.js'), it = (await listItems())[0], v = document.createElement('video');
    v.muted = true; v.src = URL.createObjectURL(it.blob);
    await new Promise((ok) => { v.onloadeddata = ok; }); v.currentTime = 0.6; await new Promise((ok) => { v.onseeked = ok; });
    const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
    const g = c.getContext('2d'); g.drawImage(v, 0, 0);
    const live = document.getElementById('view'), d = document.createElement('canvas'); d.width = c.width; d.height = c.height; const e = d.getContext('2d'); e.drawImage(live, 0, 0, d.width, d.height);
    // the golden lines, the middle (level) and the upper left corner (histogram): as in the viewfinder's own canvas, which has none of it
    const a = g.getImageData(0, 0, c.width, c.height).data, b = e.getImageData(0, 0, c.width, c.height).data; let n = 0;
    for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 120) n++;
    return n / (a.length / 4);
  });
  check(film < 0.01, `nothing of it is in the video (${(film * 100).toFixed(2)}% of the dots differ from the viewfinder)`);
  await page.click('#modes [data-mode=photo]');
  await page.click('#cam-tune'); await settle(600);
  const small = await box('#stage'), marks = await box('#marks'), grid = await box('#grid-lines');
  check(Math.abs(marks.w - small.w) <= 3 && Math.abs(marks.h - small.h) <= 3 && Math.abs(grid.w - small.w) <= 3, '调色 open: the marks and lines fit the smaller picture');
  await shot('shoot-aids-tune');
  await page.evaluate(() => window.__paidaoBack()); await settle(300);

  // ---------- after a restart ----------
  await page.reload(); await page.waitForFunction(() => document.getElementById('video').videoWidth > 0 && document.querySelectorAll('#filters button').length > 10); await settle(1200);
  check(await lines() === GRIDS.golden.path && await seen('#hist') && await seen('#marks') && await inked(page) > 200, 'still on after a restart');
  await settings(['histogram'], ['zebra'], ['peaking'], ['level'], ['grid', 'off']);
  check(!(await seen('#hist')) && !(await seen('#marks')) && !(await seen('#level')) && await lines() === '', 'and all of it off again');
}

/** Small phones: the row at the top holds all its buttons, and 设置 can be read to its end. */
async function small({ page, settle, shot, box }) {
  for (const [w, h] of [[320, 568], [344, 720], [360, 640]]) {
    await page.setViewportSize({ width: w, height: h }); await settle(400);
    const row = await page.evaluate(() => { const list = [...document.querySelectorAll('#camera > .cam-top button')].filter((b) => b.getBoundingClientRect().width > 0).map((b) => { const r = b.getBoundingClientRect(); return { t: b.textContent.trim(), x: r.x, r: r.right }; }).sort((a, b) => a.x - b.x); return { list, ok: list.every((b, i) => b.x >= 0 && b.r <= innerWidth && (!i || b.x >= list[i - 1].r - 0.5)) }; });
    check(row.ok && row.list.some((b) => b.t === '设置'), `${w}×${h}: ${row.list.map((b) => b.t || '·').join(' ')} side by side`);
    await page.click('#cam-set'); await settle(300);
    const panel = await box('#camset .sheet-panel');
    await page.evaluate(() => { const p = document.querySelector('#camset .sheet-panel'); p.scrollTop = 1e5; }); await settle(100);
    const done = await box('#camset-close'), wide = await page.evaluate(() => [...document.querySelectorAll('#camset-rows *')].every((e) => e.scrollWidth <= e.clientWidth + 1 || getComputedStyle(e).display === 'inline'));
    check(panel.x >= 0 && panel.r <= w && done.b <= h + 1 && wide, `${w}×${h}: 设置 fits, its end can be reached`);
    await shot(`shoot-settings-${w}`);
    await page.click('#camset-close'); await settle(200);
  }
}

/**
 * A photo of the album, as the page reads its file: size, data (EXIF), and the colour at places in it (0..1).
 * @param {number} id @param {'blob'|'raw'|'thumb'} which @param {number[][]} at
 */
const look = (page, id, which = 'blob', at = []) => page.evaluate(async ([i, w, spots]) => {
  const { getItem } = await import('./album.js'), { readExif } = await import('./core/exif.js'), b = (await getItem(i))[w];
  const m = await createImageBitmap(b), c = document.createElement('canvas'); c.width = m.width; c.height = m.height;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(m, 0, 0);
  return { w: m.width, h: m.height, exif: readExif(new Uint8Array(await b.arrayBuffer())), at: spots.map(([x, y]) => [...g.getImageData(Math.floor(x * m.width), Math.floor(y * m.height), 1, 1).data].slice(0, 3)) };
}, [id, which, at]);
const near = (a, b, by = 40) => a.every((v, i) => Math.abs(v - b[i]) <= by);
const label = (page) => page.evaluate(() => document.getElementById('drive').textContent);
/** Choose in the 快门 sheet. */
const drive = async (page, key, value) => { await page.click('#cam-hands'); await page.click(`#hands [data-set=${key}] [data-value="${value}"]`); await page.click('#hands-close'); };

/** One photo after another, 定时, 间隔拍摄, 连拍. */
async function shutter({ page, settle, shot, seen, prefs, items, grown, finished, photo, toast, clearToast, text }) {
  // ---------- one photo ----------
  const first = await photo(), file = await look(page, first.id);
  check(first.type === 'photo' && !first.stale && first.size && first.rawSize && file.w === first.w && file.h === first.h, `a photo: finished, with its original (${first.w} × ${first.h})`);
  const day = new Date(first.created), two = (n) => String(n).padStart(2, '0');
  check(file.exif?.date === `${day.getFullYear()}:${two(day.getMonth() + 1)}:${two(day.getDate())} ${two(day.getHours())}:${two(day.getMinutes())}:${two(day.getSeconds())}` && /^Paidao /.test(file.exif.software), `its file says when it was taken (${file.exif?.date}, ${file.exif?.software})`);
  const same = await page.evaluate(async (id) => { // as the darkroom's worker made it, and as the page makes it
    const { getItem } = await import('./album.js'), { develop } = await import('./darkroom.js'), it = await getItem(id);
    const px = async (b) => { const m = await createImageBitmap(b), c = document.createElement('canvas'); c.width = m.width; c.height = m.height; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(m, 0, 0); return g.getImageData(0, 0, c.width, c.height); };
    const a = (await px(it.blob)).data, b = (await px((await develop(it, await px(it.raw))).blob)).data; let sum = 0;
    for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
    return sum / a.length;
  }, first.id);
  check(same < 1.2, `made in the worker it is what the page itself makes of it (average difference ${same.toFixed(2)})`);
  const n0 = (await items()).length;
  for (let i = 0; i < 4; i++) { await page.click('#shutter'); await settle(120); }
  const quick = await grown(n0 + 3); await finished();
  check(quick.length === n0 + 4 && new Set(quick.map((x) => x.name)).size === quick.length, `four presses in half a second: four photos, four names (${quick.length - n0})`);

  // ---------- looked at at once ----------
  await page.click('#shutter'); await page.click('#cam-last');
  await page.waitForFunction(() => document.getElementById('edit').classList.contains('active') && document.querySelector('.ed-canvas')?.width > 100);
  check(!(await items())[0].stale, 'opened right after it was taken: it is finished first');
  await settle(500);
  await page.evaluate(() => window.__paidaoBack()); await page.waitForFunction(() => document.getElementById('camera').classList.contains('active') && document.getElementById('video').videoWidth > 0); await settle(700);

  // ---------- 定时 ----------
  await clearToast();
  await drive(page, 'timer', 3);
  check(await label(page) === '3秒' && (await prefs()).drive.timer === 3 && await page.evaluate(() => document.getElementById('cam-hands').classList.contains('on')), '定时 3 秒: said on the shutter');
  await shot('shoot-timer');
  let n = (await items()).length;
  await page.click('#shutter'); await settle(400);
  check(await seen('#count') && await text('#count') === '3', 'pressed: 3 …');
  await shot('shoot-countdown');
  await page.click('#shutter'); await settle(3300);
  check(!(await seen('#count')) && (await items()).length === n, 'pressed again: called off, no photo');
  const t0 = Date.now(); await page.click('#shutter'); await grown(n);
  const took = (Date.now() - t0) / 1000;
  check(took > 2.7 && took < 5, `left alone: a photo after 3 seconds (${took.toFixed(1)} s)`);
  await finished(); await drive(page, 'timer', 0);
  check(await label(page) === '', '定时 off again');

  // ---------- 间隔拍摄 ----------
  await drive(page, 'every', 2);
  check(await label(page) === '每2秒', '间隔拍摄 2 秒');
  n = (await items()).length;
  await page.click('#shutter'); const began = Date.now(); await settle(700);
  check(await text('#rec-time') === '已拍 1 张' && await seen('#rec-time'), `pressed: the first one at once (${await text('#rec-time')})`);
  await shot('shoot-every');
  check((await grown(n, 3500)).length > n, 'it is in the album while the next ones are being taken');
  await settle(Math.max(0, 4600 - (Date.now() - began)));
  await clearToast(); await page.click('#shutter');
  check(/间隔拍摄结束，共 3 张/.test(await toast(/间隔拍摄/)) && !(await seen('#rec-time')), `pressed again after 4.6 s: ${await text('#toast')}`);
  await settle(2300); await finished();
  check((await items()).length === n + 3, 'and no more after that');
  await page.click('#shutter'); await settle(500);
  check(await page.evaluate(() => window.__paidaoBack()) && !(await page.evaluate(() => document.getElementById('camera').classList.contains('running'))), 'the back button ends it too, and the app stays');
  await drive(page, 'every', 0); await finished();

  // ---------- 连拍 ----------
  n = (await items()).length; await clearToast();
  const b = await page.evaluate(() => { const r = document.getElementById('shutter').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
  await page.mouse.move(...b); await page.mouse.down(); await settle(1900);
  const said = await text('#rec-time'); await shot('shoot-burst');
  await page.mouse.up();
  const count = Number(/连拍 (\d+)/.exec(said)?.[1]);
  check(count >= 4, `held for 1.9 s: ${said}`);
  const word = await toast(/都存好了/), all = await finished(), took2 = all.length - n;
  check(new RegExp(`连拍 ${took2} 张，都存好了`).test(word) && took2 >= count && took2 <= count + 2, `let go: ${word}`);
  await settle(700);
  check((await items()).length === n + took2, 'letting go is not another press');
  const gaps = all.slice(0, took2).map((x) => x.created).sort((p, q) => p - q).map((x, i, l) => (i ? x - l[i - 1] : 0)).slice(1);
  check(Math.min(...gaps) > 60 && new Set(all.map((x) => x.name)).size === all.length, `${Math.round(gaps.reduce((p, q) => p + q, 0) / gaps.length)} ms from one to the next, every one with a name of its own`);
  await page.mouse.down(); await settle(150); await page.mouse.up();
  check((await grown(n + took2)).length === n + took2 + 1, 'a short press is one photo'); await finished();

  // ---------- cut short ----------
  const left = (await photo()).id;
  await page.evaluate(async (id) => { const { patchItem } = await import('./album.js'); await patchItem(id, (it) => { it.stale = true; it.blob = it.raw; }); }, left);
  await page.reload(); await page.waitForFunction(() => document.getElementById('video').videoWidth > 0);
  await finished(8000);
  const again = (await items()).find((x) => x.id === left);
  check(!again.stale && again.size !== again.rawSize && (await look(page, left)).exif?.date, 'closed before a photo was finished: it is finished at the next start');
}

/** Without the worker, and with a browser that has less: the page does it. */
async function plain({ page, photo, errors }) {
  const it = await photo(), file = await look(page, it.id);
  check(!it.stale && it.size && file.exif?.date && (await look(page, it.id, 'thumb')).w > 100, `no worker here: the page finishes the photo (${it.w} × ${it.h})`);
  check(!errors.length, 'without a complaint');
}

/** Sideways: the picture is saved upright. Selfies, as seen or as others see them. */
async function sideways({ page, settle, shot, hold, settings, set, photo, items, grown }) {
  // the chart's patches are a row at the top of the scene: where are the first and the last one in the file?
  const ends = [[0.0625, 0.2], [0.9375, 0.2]], red = [200, 40, 40], grey = [128, 128, 128];
  await hold(88, 0);
  let it = await photo(), f = await look(page, it.id, 'blob', ends);
  check(f.w < f.h && near(f.at[0], red) && near(f.at[1], grey), `upright: as in the viewfinder (${f.w} × ${f.h}, ${f.at.join(' / ')})`);
  const W = f.w, H = f.h;
  await hold(0, 88);
  it = await photo(); f = await look(page, it.id, 'blob', [[0.8, 0.0625], [0.8, 0.9375]]);
  check(f.w === H && f.h === W && it.w === H && near(f.at[0], red) && near(f.at[1], grey), `its right edge down: turned clockwise (${f.w} × ${f.h}, ${f.at.join(' / ')})`);
  const small = await look(page, it.id, 'thumb'), raw = await look(page, it.id, 'raw');
  check(small.w > small.h && raw.w === f.w, 'the small picture and the original too');
  await hold(0, -88);
  it = await photo(); f = await look(page, it.id, 'blob', [[0.2, 0.9375], [0.2, 0.0625]]);
  check(f.w === H && near(f.at[0], red) && near(f.at[1], grey), `its left edge down: the other way (${f.at.join(' / ')})`);

  // ---------- a video ----------
  await page.click('#modes [data-mode=video]'); await settle(300); await hold(0, 88);
  let n = (await items()).length;
  await page.click('#shutter'); await settle(1500); await hold(88, 0); await page.click('#shutter');
  const v = (await grown(n))[0]; await settle(300);
  const shown = await page.evaluate(async (id) => {
    const { getItem } = await import('./album.js'), item = await getItem(id), el = document.createElement('video');
    el.muted = true; el.src = URL.createObjectURL(item.blob); await new Promise((ok) => { el.onloadeddata = ok; setTimeout(ok, 4000); }); el.currentTime = 0.6; await new Promise((ok) => { el.onseeked = ok; setTimeout(ok, 3000); });
    const c = document.createElement('canvas'); c.width = el.videoWidth; c.height = el.videoHeight; const g = c.getContext('2d'); g.drawImage(el, 0, 0);
    const t = await createImageBitmap(item.thumb);
    return { w: c.width, h: c.height, mime: item.mime, at: [[0.8, 0.0625], [0.8, 0.9375]].map(([x, y]) => [...g.getImageData(Math.floor(x * c.width), Math.floor(y * c.height), 1, 1).data].slice(0, 3)), thumb: [t.width, t.height] };
  }, v.id);
  if (shown.mime === 'video/mp4') check(shown.w > shown.h && near(shown.at[0], red, 60) && near(shown.at[1], grey, 60), `a video begun with the right edge down plays upright (${shown.w} × ${shown.h}, ${shown.at.join(' / ')})`);
  else check(shown.w < shown.h, `this browser records ${shown.mime}, which cannot say it is turned: left as it is`);
  check(shown.mime !== 'video/mp4' || shown.thumb[0] > shown.thumb[1], `its small picture too (${shown.thumb.join(' × ')})`);
  await page.click('#modes [data-mode=photo]'); await settle(300);

  // ---------- selfies ----------
  await page.click('#cam-flip'); await settle(1200); await hold(88, 0);
  const live = () => page.evaluate(() => { // as the user sees it: the canvas, and how its box shows it
    const v0 = document.getElementById('view'), c = document.createElement('canvas'); c.width = 30; c.height = 40; const g = c.getContext('2d');
    if (v0.classList.contains('mirror')) { g.translate(30, 0); g.scale(-1, 1); } g.drawImage(v0, 0, 0, 30, 40); return [...g.getImageData(2, 8, 1, 1).data].slice(0, 3);
  });
  const before = await live();
  it = await photo(); f = await look(page, it.id, 'blob', ends);
  check(near(before, grey) && near(f.at[0], grey) && near(f.at[1], red), `a selfie is saved the way it was seen (${f.at.join(' / ')})`);
  await settings(['mirror']); await settle(300);
  check(near(await live(), before, 12), '自拍镜像 off: the viewfinder is still a mirror');
  it = await photo(); f = await look(page, it.id, 'blob', ends);
  check(near(f.at[0], red) && near(f.at[1], grey), `the photo is not (${f.at.join(' / ')})`);
  await hold(0, 88);
  it = await photo(); f = await look(page, it.id, 'blob', [[0.2, 0.9375], [0.2, 0.0625]]);
  check(f.w > f.h && near(f.at[0], red) && near(f.at[1], grey), `nor is one taken sideways, and it is upright (${f.at.join(' / ')})`);
  await settings(['mirror']);
  it = await photo(); f = await look(page, it.id, 'blob', [[0.8, 0.0625], [0.8, 0.9375]]);
  check(f.w > f.h && near(f.at[0], grey) && near(f.at[1], red), `自拍镜像 on, sideways: as seen, upright (${f.at.join(' / ')})`);
  await shot('shoot-selfie');
}

/** What a phone's camera has and this one does not: a lamp, photos at full size, 60 pictures a second. */
function phone() {
  const T = window.CanvasCaptureMediaStreamTrack || window.MediaStreamTrack, log = window.__log = [];
  T.prototype.getCapabilities = function () { return { torch: !window.__dark, frameRate: { min: 1, max: 60 }, facingMode: ['environment'] }; };
  T.prototype.applyConstraints = async function (c) { log.push({ t: performance.now(), torch: c.advanced?.[0]?.torch }); };
  window.ImageCapture = class {
    constructor(track) { this.track = track; }
    async getPhotoCapabilities() { return { imageWidth: { min: 320, max: 5120, step: 1 }, imageHeight: { min: 240, max: 3840, step: 1 }, fillLightMode: window.__flashes ? ['off', 'auto', 'flash'] : ['off'] }; }
    async takePhoto(want) {
      log.push({ t: performance.now(), take: want });
      if (window.__noStill) throw new DOMException('no', 'UnknownError');
      const c = document.createElement('canvas'); c.width = want.imageHeight; c.height = want.imageWidth; c.getContext('2d').drawImage(window.__camera, 0, 0, c.width, c.height);
      const { buildExif, insertExif } = await import('./core/exif.js'), b = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.9));
      return new Blob([insertExif(new Uint8Array(await b.arrayBuffer()), buildExif({ make: 'Test', model: 'Phone 1', exposureTime: 1 / 125, iso: 200, fNumber: 1.8, focalLength35: 26, date: '2001:01:01 00:00:00' }))], { type: 'image/jpeg' });
    }
  };
  const real = navigator.mediaDevices.getUserMedia; window.__asked = [];
  navigator.mediaDevices.getUserMedia = (want) => { window.__asked.push(want); return real(want); };
}
async function gear({ page, settle, shot, seen, set, settings, prefs, photo, items, grown, finished, toast, clearToast, text }) {
  const log = () => page.evaluate(() => window.__log.splice(0));
  // ---------- 全分辨率 ----------
  const small = await photo(); await log();
  await settings(['full']);
  const big = await photo(), file = await look(page, big.id, 'blob', [[0.0625, 0.2], [0.9375, 0.2]]);
  check(small.h === 1920 && big.h === 4096 && file.w === 3072 && file.h === 4096 && near(file.at[0], [200, 40, 40]) && near(file.at[1], [128, 128, 128]), `全分辨率: ${small.w} × ${small.h} → ${file.w} × ${file.h}`);
  check(file.exif.model === 'Phone 1' && file.exif.iso === 200 && Math.abs(file.exif.exposureTime - 1 / 125) < 1e-4 && !/^2001/.test(file.exif.date), `what the camera says about it is kept (${file.exif.model}, 1/${Math.round(1 / file.exif.exposureTime)}, ISO ${file.exif.iso}, ${file.exif.date})`);
  await page.click('#cam-last'); await page.waitForFunction(() => document.querySelector('.ed-canvas')?.width > 100 && document.getElementById('edit').classList.contains('active')); await settle(400);
  await page.click('[aria-label="更多"]'); await settle(200); await page.evaluate(() => [...document.querySelectorAll('.ed-sheet-item')].find((b) => b.textContent.startsWith('信息')).click()); await settle(200);
  const info = await page.evaluate(() => document.querySelector('.ed-sheet').innerText.replace(/\s+/g, ' '));
  check(/1\/125 秒 · ISO 200 · f\/1\.8/.test(info) && /26 mm/.test(info) && /Test Phone 1/.test(info), `信息 shows it (${info.slice(0, 160)})`);
  await shot('shoot-info');
  await page.evaluate(() => { window.__paidaoBack(); }); await settle(200); await page.evaluate(() => window.__paidaoBack());
  await page.waitForFunction(() => document.getElementById('camera').classList.contains('active') && document.getElementById('video').videoWidth > 0); await settle(700);
  await page.evaluate(() => { window.__noStill = true; }); await clearToast();
  const a = await photo(), b = await photo();
  check(a.h === 1920 && b.h === 1920 && !a.stale && /没给出全分辨率/.test(await toast(/没给出/)), 'a camera that does not deliver: the picture of the viewfinder instead, and it is said');
  await log(); const c = await photo();
  check(c.h === 1920 && !(await log()).some((x) => x.take), 'from then on it is not asked again');
  await page.evaluate(() => { window.__noStill = false; });

  // ---------- 闪光灯 ----------
  await settings(['full']); await log(); await clearToast();
  check(await seen('#cam-light'), 'a camera with a lamp: the button is there');
  await page.click('#cam-light');
  check(/闪光灯 闪光/.test(await toast(/闪光灯/)) && (await prefs()).photo.light === 'flash', 'one tap: 闪光');
  await log(); const lit = await photo(); let l = await log();
  check(l.length === 2 && l[0].torch === true && l[1].torch === false && l[1].t - l[0].t > 400, `the lamp is lit before the photo and off after it (${l.map((x) => x.torch).join(', ')}; ${Math.round(l[1]?.t - l[0]?.t)} ms)`);
  check((await look(page, lit.id)).exif.flash === true, 'and the photo says so');
  await page.evaluate(() => { window.__flashes = true; }); await settings(['full']); await log(); // (switched on again: the camera is asked again)
  await photo(); l = await log();
  check(l.length === 1 && l[0].take?.fillLightMode === 'flash', 'with 全分辨率 the camera uses its own flash');
  await settings(['full']);
  await page.click('#cam-light'); await settle(200); l = await log();
  check(l.length === 1 && l[0].torch === true && await page.evaluate(() => document.getElementById('cam-light').classList.contains('steady')), 'a second tap: 常亮, at once');
  await photo(); check(!(await log()).length, 'it stays on through a photo');
  await shot('shoot-torch');
  await page.click('#cam-light'); await settle(200); l = await log();
  check(l.length === 1 && l[0].torch === false && !(await page.evaluate(() => document.getElementById('cam-light').classList.contains('on'))), 'a third: off');
  await page.click('#cam-light');

  // ---------- 视频 ----------
  const film = async () => { const n = (await items()).length; await page.click('#shutter'); await settle(1300); await page.click('#shutter'); const it = (await grown(n))[0]; await settle(400); return it; };
  const size = (id) => page.evaluate(async (i) => { const { getItem } = await import('./album.js'), v = document.createElement('video'); v.muted = true; v.src = URL.createObjectURL((await getItem(i)).blob); await new Promise((ok) => { v.onloadedmetadata = ok; setTimeout(ok, 4000); }); return [v.videoWidth, v.videoHeight]; }, id);
  await page.click('#modes [data-mode=video]'); await settle(400); await log();
  check(await text('#cam-video') === '720p' && await seen('#cam-video') && !(await seen('#cam-hands')), '视频: its settings are where 快门 was');
  const v1 = await film(); l = await log(); const s1 = await size(v1.id);
  check(l.length === 2 && l[0].torch && !l[1].torch, '闪光 lights the lamp for as long as a video is recorded');
  await page.evaluate(() => { window.__asked.length = 0; });
  await page.click('#cam-video'); await settle(300);
  check(await seen('#camset') && await page.evaluate(() => { const p = document.querySelector('#camset .sheet-panel').getBoundingClientRect(), r = document.querySelector('#camset [data-set=quality]').getBoundingClientRect(); return r.top > p.top && r.bottom < p.bottom; }), 'the button opens 设置 where 视频 begins');
  await shot('shoot-video-settings');
  const note = () => page.evaluate(() => document.querySelector('#camset [data-set=quality]').previousSibling.textContent), was = await note();
  await set('size', 1080); await set('fps', 60); await set('quality', 'high');
  check(was === '画质一分钟大约 46 MB' && /大约 2\d\d MB/.test(await note()), `画质 says how large the file gets (${was} → ${await note()})`);
  await set('sound'); await page.click('#camset-close'); await settle(1200);
  const asked = await page.evaluate(() => window.__asked.splice(0));
  check(asked.some((x) => x.video?.frameRate?.ideal === 60) && await text('#cam-video') === '1080p 60', `the camera is asked for 60 pictures a second (${await text('#cam-video')})`);
  const v2 = await film(), s2 = await size(v2.id);
  check(Math.max(...s1) < 1400 && Math.max(...s2) > 1800, `1080p: ${s1.join(' × ')} → ${s2.join(' × ')}`);
  check(!(await page.evaluate(() => window.__asked.some((x) => x.audio))), '录声音 off: the microphone is not asked for');
  // the phone's recorder gives up in the middle of a video
  await page.evaluate(() => { const start = MediaRecorder.prototype.start; MediaRecorder.prototype.start = function (...a) { window.__rec = this; return start.apply(this, a); }; });
  const n3 = (await items()).length; await page.click('#shutter'); await settle(2300); await page.evaluate(() => window.__rec.stop());
  check(/录像中断了，录到的 00:02 .*保存/.test(await toast(/录像中断了|没有保存|没录成/)), `the recorder gives up: what there is is kept, and it says so (${await text('#toast')})`);
  const v3 = (await grown(n3))[0], s3 = await size(v3.id);
  check(v3.seconds > 1.5 && v3.size > 1e4 && s3.join() === s2.join() && !(await page.evaluate(() => document.getElementById('camera').classList.contains('recording'))), `${v3.seconds?.toFixed(1)} s are in the album, and the camera is ready again`);
  await page.click('#shutter'); await settle(1300);
  const busy = await page.evaluate(() => { const was = window.__paidaoBusy(); document.getElementById('shutter').click(); return [was, window.__paidaoBusy()]; });
  await grown(n3 + 1); await settle(300);
  check(busy.join() === 'true,true' && !(await page.evaluate(() => window.__paidaoBusy())), 'the next one is an ordinary one; no app update while it is being written');
  await page.click('#modes [data-mode=photo]'); await settle(1200);
  check(await page.evaluate(() => window.__asked.some((x) => x.video && !x.video.frameRate)) && (await photo()).h === 1920, 'back to 照片: the camera as it was');
  await page.reload(); await page.waitForFunction(() => document.getElementById('video').videoWidth > 0); await settle(800);
  const kept = await prefs();
  check(kept.video.size === 1080 && kept.video.fps === 60 && kept.video.quality === 'high' && !kept.video.sound && kept.photo.light === 'flash', 'all of it is kept');

  // ---------- 自拍补光 ----------
  await page.click('#cam-flip'); await settle(1100); await log();
  const press = page.click('#shutter'); await settle(250); await press;
  const white = await page.evaluate(() => getComputedStyle(document.getElementById('camera')).backgroundColor); await shot('shoot-fill');
  await finished(); await settle(900);
  check(white === 'rgb(255, 255, 255)' && await page.evaluate(() => getComputedStyle(document.getElementById('camera')).backgroundColor) !== white, 'a selfie with the light: the screen turns white for the photo, and back');
}

/** A phone on its side, in a browser: the page turns, and the picture with it. */
async function lying({ page, settle, shot, text, photo, items, grown, errors }) {
  const boxes = () => page.evaluate(() => Object.fromEntries(['#stage', '#shutter', '.filmstrip', '#cam-last', '#cam-flip', '#cam-set', '#cam-tune', '#tune', '#tune-top'].map((s) => { const e = document.querySelector(s), b = e.getBoundingClientRect(); return [s, e.offsetParent && b.width ? { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height } : null]; })));
  const apart = (a, b) => a.r <= b.l + 1 || b.r <= a.l + 1 || a.b <= b.t + 1 || b.b <= a.t + 1;
  const tidy = (b, w, h) => Object.entries(b).filter(([, x]) => x).every(([k, x]) => x.l >= -1 && x.t >= -1 && x.r <= w + 1 && x.b <= h + 1 && (k === '#stage' || apart(x, b['#stage'])));
  const turn = (w, h) => page.evaluate(([a, b]) => { window.__camera.width = a; window.__camera.height = b; }, [w, h]); // what the browser does to the camera's picture
  const up = await boxes(); check(await text('#cam-ratio') === '3:4' && up['#stage'].w < up['#stage'].h, 'upright: 3:4');
  for (const [w, h] of [[844, 390], [667, 330], [568, 300]]) {
    await page.setViewportSize({ width: w, height: h }); if (w === 844) await turn(1280, 960); await settle(700);
    const b = await boxes(), st = b['#stage'];
    check(await text('#cam-ratio') === '4:3' && Math.abs(st.w / st.h - 4 / 3) < 0.03 && st.w > w * 0.42 && tidy(b, w, h) && b['#shutter'], `${w}×${h}: 4:3, the picture ${Math.round(st.w)} × ${Math.round(st.h)}, everything else beside it`);
    await shot(`shoot-lying-${w}`);
    await page.click('#cam-tune'); await settle(400);
    const t = await boxes();
    check(t['#tune'] && t['#tune'].h > h * 0.45 && t['#stage'].w > w * 0.42 && tidy(t, w, h), `${w}×${h}, 调色: the panel (${Math.round(t['#tune'].w)} × ${Math.round(t['#tune'].h)}) beside the picture (${Math.round(t['#stage'].w)} × ${Math.round(t['#stage'].h)})`);
    if (w === 844) await shot('shoot-lying-tune');
    await page.evaluate(() => window.__paidaoBack()); await settle(200);
  }
  const it = await photo(); check(it.w === 1280 && it.h === 960, `a photo is as wide as the camera's picture (${it.w} × ${it.h})`);
  await page.click('#cam-last'); await page.waitForFunction(() => document.querySelector('.ed-canvas')?.width > 100 && document.getElementById('edit').classList.contains('active')); await settle(500);
  const ed = await page.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(), a = r('.ed-canvas'), t = r('.ed-tools'); return { w: Math.round(a.width), h: Math.round(a.height), beside: a.right <= t.left + 1, fits: t.right <= innerWidth && t.bottom <= innerHeight + 1 }; });
  check(ed.beside && ed.fits && ed.w > 568 * 0.4, `the editor: its tools beside the photo (${ed.w} × ${ed.h})`);
  await page.evaluate(() => window.__paidaoBack()); await page.waitForFunction(() => document.getElementById('camera').classList.contains('active') && document.getElementById('video').videoWidth > 0); await settle(700);
  // turned while a video is recorded: the file keeps its shape, the picture stays on the screen
  await page.click('#modes [data-mode=video]'); await settle(500);
  const n = (await items()).length, size = await page.evaluate(() => [document.getElementById('view').width, document.getElementById('view').height].join());
  await page.click('#shutter'); await settle(600); await page.setViewportSize({ width: 390, height: 844 }); await turn(960, 1280); await settle(700);
  const rec = await boxes(); check(await page.evaluate(() => [document.getElementById('view').width, document.getElementById('view').height].join()) === size && tidy(rec, 390, 844) && rec['#stage'].w > 300, `turned upright while recording: the video stays ${size.replace(',', ' × ')}, all of it is on the screen`);
  await page.click('#shutter'); await grown(n); await settle(500);
  const back = await boxes(); check(await text('#cam-ratio') === '3:4' && back['#stage'].w < back['#stage'].h, 'and when it is done the picture is 3:4 again');
  check(!errors.length, 'no errors');
}
const tall = { camera: { w: 720, h: 960 }, prefs: { ratio: '3:4' } }; // a phone held upright: the whole of its picture
const PARTS = {
  aids: () => walk(34500, aids), small: () => walk(34600, small), shutter: () => walk(34700, shutter),
  plain: () => walk(34800, plain, { init: () => { const W = window.Worker; window.Worker = class extends W { constructor(u, o) { if (/develop/.test(u)) throw new Error('not here'); super(u, o); } }; } }),
  sideways: () => walk(34900, sideways, tall), lying: () => walk(35100, lying, { ...tall, camera: { w: 960, h: 1280 } }), gear: () => walk(35000, gear, { init: phone, ...tall, camera: { w: 1440, h: 1920 } }), // the size the app asks a phone for
};
const only = arg('--only');
if (only) await PARTS[only](); else { await Promise.all([PARTS.aids(), PARTS.shutter(), PARTS.small()]); await Promise.all([PARTS.sideways(), PARTS.gear(), PARTS.plain()]); await PARTS.lying(); }
end();

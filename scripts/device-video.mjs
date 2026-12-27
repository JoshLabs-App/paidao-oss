#!/usr/bin/env node
// 用途：在真机上核对视频修图。App（调试版）里用拍到自己的录像部件录两段测试视频，再用真的点按和拖动走一遍：打开 → 边播边调 → 剪辑 → 返回键离开 → 重开 → 导出 → 分享进手机相册 → 导出时切走 → 复位；量打开要多久、播放时每秒画几帧、导出的时长颜色声音。测试视频和它们在手机相册里的副本最后都清掉，相册里别的东西不碰。
// Checks 视频修图 in the app on a real phone (a debug build: see device-nativecam.mjs for how to
// make one). Two test clips are recorded by the app's own recorder (scripts/video-probe.mjs says
// what they show); every step is done with real taps and drags (adb input) and the Android keys.
//   node scripts/device-video.mjs [--serial <adb serial>] [--shots <dir>] [--keep]
// The app must be in front with the screen on, and nobody else may be using the phone. The test
// clips (paidao-device-test-*) and their copies in the phone's gallery are removed at the end
// (not with --keep); nothing else in the album is touched. Exits 1 on a failure.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { arg, flag, sleep, check, note, done, connect, device, adb, PKG } from './device-lib.mjs';
import { fingers } from './device-touch.mjs';
import { makeClip, look, itemFacts, playedBack } from './video-probe.mjs';

const NAME = 'paidao-device-test', out = arg('--shots'), serial = arg('--serial');
if (out) mkdirSync(out, { recursive: true });
const { page, close } = await connect().catch((e) => { console.error(e.message); process.exit(1); });
console.log(`device: ${device()}`);

const { q, run, dpr, rect, tap, swipe, key, text, until, view, front, shot, openAlbum, quiet, loud } = await fingers({ page, serial, shots: out });
const time = () => text('.ed-vtime'), keptLine = () => text('.ed-vkeptline'), playing = () => page(`document.querySelector('.ed-vbar .glyph')?.getAttribute('aria-label') === '暂停'`);
const trackX = async (t) => { const b = await rect('.ed-vline'), d = await page(`Number(document.querySelector('.ed-vtrack').getAttribute('aria-valuemax'))`); return { x: b.x + b.w * t / d, y: b.y + b.h / 2, d }; };
/** Drag an end of the kept part. `out` px: the finger lands that far outside the line (to the left when negative). */
const moveEnd = async (fromT, toT, out = 0) => { const a = await trackX(fromT), b = await trackX(toT); swipe(a.x + out, a.y, b.x, b.y, 800); await sleep(600); };
/** Android's back key until the album shows: one press closes an open panel or sheet, the next leaves. → presses it took (0 = it never came) */
const backToAlbum = async () => {
  for (let n = 1; n <= 3 && ['edit', 'result'].includes(await view()); n++) { await key(4, 300); if (await until(`document.getElementById('album').classList.contains('active')`, 5000)) { await sleep(500); return n; } }
  return 0;
};
const inEditor = async () => { const ok = await until(`!!document.querySelector('.ed-vbar:not([hidden])') && document.getElementById('edit').classList.contains('active')`); await sleep(800); return ok; };
const frontWindow = () => front().replace(/^.*\s/, '').replace('}', '');

// Counts, while `on`: video frames the editor was told of, video frames sent to the graphics card (= pictures painted), and the screen's own frames.
const probe = () => page(`(() => {
  window.__vpErrors = window.__vpErrors || []; addEventListener('error', (e) => __vpErrors.push(String(e.message)));
  if (window.__vp) return;
  const P = window.__vp = { told: 0, paints: 0, raf: 0, long: 0, worst: 0, on: false, video: null, last: 0 };
  const told = HTMLVideoElement.prototype.requestVideoFrameCallback;
  if (told) HTMLVideoElement.prototype.requestVideoFrameCallback = function (cb) { P.video = this; return told.call(this, (now, meta) => { if (P.on) P.told++; cb(now, meta); }); };
  for (const C of [window.WebGL2RenderingContext, window.WebGLRenderingContext]) {
    if (!C) continue;
    const send = C.prototype.texImage2D;
    C.prototype.texImage2D = function (...a) { if (P.on && a[a.length - 1] instanceof HTMLVideoElement) P.paints++; return send.apply(this, a); };
  }
  const tick = (now) => { if (P.on && P.last) { const d = now - P.last; P.raf++; if (d > 50) P.long++; P.worst = Math.max(P.worst, d); } P.last = now; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
})()`);
await probe();
/** What happens in the next `ms`: per second, pictures painted, clip frames decoded, screen frames; how fast the clip runs (1 = normal). */
const sample = (ms) => page(`(async () => {
  const P = window.__vp, v = P.video, q0 = v?.getVideoPlaybackQuality?.(), c0 = v?.currentTime, t0 = performance.now();
  Object.assign(P, { told: 0, paints: 0, raf: 0, long: 0, worst: 0, on: true });
  await new Promise((r) => setTimeout(r, ${ms}));
  P.on = false;
  const s = (performance.now() - t0) / 1000, q1 = v?.getVideoPlaybackQuality?.();
  return { paints: P.paints / s, told: P.told / s, raf: P.raf / s, long: P.long, worst: Math.round(P.worst), speed: v ? (v.currentTime - c0) / s : 0, decoded: q1 ? (q1.totalVideoFrames - q0.totalVideoFrames) / s : 0, dropped: q1 ? q1.droppedVideoFrames - q0.droppedVideoFrames : 0 };
})()`);
const fps = (s) => `${s.paints.toFixed(1)} pictures a second painted for ${s.decoded.toFixed(1)} frames a second of the clip (screen ${s.raf.toFixed(0)} a second, ${s.long} slow frames, the slowest ${s.worst} ms)`;
/** Tap 编辑 in the viewer. → ms until the editor shows the clip */
async function openFromViewer() {
  const opened = page(`new Promise((ok) => document.getElementById('r-edit').addEventListener('click', () => { const t0 = performance.now(), tick = () => { const bar = document.querySelector('.ed-vbar'); if (bar && !bar.hidden && document.getElementById('edit').classList.contains('active')) ok(Math.round(performance.now() - t0)); else if (performance.now() - t0 > 20000) ok(-1); else requestAnimationFrame(tick); }; tick(); }, { once: true, capture: true }))`);
  await sleep(200);
  await tap('#r-edit', { pause: 0 });
  const ms = await opened;
  await sleep(700);
  return ms;
}
/** Drag 曝光 to the right while the clip runs. → what happened meanwhile */
async function dragExposure(by = 50) {
  const tr = await rect('.ed-slider[data-key="Exposure2012"] .ed-track'), during = sample(1700);
  await sleep(200);
  swipe(tr.x + tr.w / 2, tr.y + tr.h / 2, tr.x + tr.w / 2 + by, tr.y + tr.h / 2, 1200);
  return during;
}
/** Tap 分享 on the top bar and wait for the export. → seconds it took, or 0 when it never finished */
async function exportNow(ms = 40000) {
  const t0 = Date.now();
  await tap('[data-act=share]', { pause: 600 });
  if (!(await until(`document.querySelector('.ed-sheet h2')?.textContent === '正在导出视频'`, 5000))) return 0;
  shot('device-video-export');
  return await until(`document.querySelector('.ed-sheet h2')?.textContent === '导出好了'`, ms) ? (Date.now() - t0) / 1000 : 0;
}

const made = [];
let before = 0;
try {
  console.log('设备和版本');
  const info = await page(`({ build: document.querySelector('meta[name=build]')?.content, hidden: document.hidden, chrome: navigator.userAgent.match(/Chrome\\/[\\d.]+/)?.[0], w: innerWidth, h: innerHeight })`);
  check(!info.hidden, `the app is in front with the screen on (${frontWindow()})`);
  if (info.hidden) throw new Error('wake the phone and bring the app to the front first');
  note(`网页内核 ${info.build}，WebView ${info.chrome}，页面 ${info.w}×${info.h} 点，每点 ${dpr.toFixed(2)} 像素`);
  await quiet(probe); // a reload takes the counters with it
  for (let i = 0; i < 4 && !['camera', 'album', 'gallery'].includes(await view()); i++) { await page('window.__paidaoBack()'); await sleep(700); }
  await openAlbum(); // the camera is off while the clips are recorded
  before = await page(`import('./album.js').then((m) => m.listItems()).then((all) => all.length)`);
  const stale = await page(`import('./album.js').then((m) => m.listItems()).then((all) => all.filter((x) => String(x.name).startsWith(${q(NAME)})).length)`);
  if (stale) throw new Error(`${stale} test clips of an earlier run are still in the album: remove them first`);

  console.log('录测试视频');
  const a = await run(makeClip, { name: `${NAME}-a`, w: 1280, h: 720, seconds: 6.3, tone: true });
  made.push(a.id);
  const b = await run(makeClip, { name: `${NAME}-b`, w: 1440, h: 1920, seconds: 6, tone: false });
  made.push(b.id);
  note(`A：横的 1280×720，6.3 秒，${a.toned ? '有声' : '没录到声音（页面还没被点过）'}，${a.mime}，${Math.round(a.size / 1024)} KB；B：竖的 1440×1920，6 秒，无声，${Math.round(b.size / 1024)} KB`);
  await openAlbum();

  console.log('打开');
  await tap(`.aitem[data-id="${a.id}"]`);
  check(await until(`document.getElementById('result').classList.contains('active') && !document.getElementById('r-edit').hidden`, 6000), 'a video that was never edited opens in the viewer, with 编辑');
  check(await page('document.documentElement.scrollWidth - innerWidth') <= 0, 'the buttons under it fit the screen');
  const openA = await openFromViewer();
  const first = await run(look);
  check(openA > 0 && first.size === '1280x720' && first.part === 'red' && Math.abs(first.grey - 128) < 10, `编辑 opens it in ${openA} ms, the first frame is there with its colours untouched (${JSON.stringify(first)})`);
  const tools = await page(`[...document.querySelectorAll('.ed-tools button')].map((x) => x.dataset.tool).join()`);
  check(tools === 'presets,trim,edit' && /^0:00 \/ 0:0[56]$/.test(await time()), `预设 / 剪辑 / 编辑 only, and the clip knows how long it is (${tools}, ${await time()})`);

  console.log('播放和调色');
  await tap('.ed-vbar .glyph', { pause: 300 });
  const runA = await sample(3000), mid = await run(look);
  check(await playing() && runA.speed > 0.9 && runA.speed < 1.1 && mid.part !== 'red', `it plays at its own speed (${runA.speed.toFixed(2)}×, now in the ${mid.part} part, ${await time()})`);
  check(runA.paints >= 20, `720p: ${fps(runA)}`);
  await tap('.ed-tools [data-tool=edit]', { pause: 500 });
  const dragA = await dragExposure(), lit = await run(look);
  check(lit.grey > 150 && await playing(), `曝光 dragged while it plays: the picture gets brighter and goes on playing (grey ${mid.grey} → ${lit.grey})`);
  // A slider dragged while it plays: the Pixel XL (2016) paints 19–24 a second. 17 was the picture read back for every frame (fixed), so the line is 18.
  check(dragA.paints >= 18, `while dragging: ${fps(dragA)}`);
  await tap('.ed-tools [data-tool=presets]', { pause: 600 });
  const tiles = await page(`document.querySelectorAll('#edit .ed-preset').length`);
  const pick = await page(`(() => { const t = [...document.querySelectorAll('#edit .ed-preset')].find((x) => { const r = x.getBoundingClientRect(); return !x.classList.contains('on') && r.width > 0 && r.left >= 0 && r.right <= innerWidth; }); return t ? t.dataset.preset : ''; })()`);
  if (pick) {
    const was = (await run(look)).grey;
    await tap(`#edit .ed-preset[data-preset=${q(pick)}]`, { pause: 900 });
    check(await playing() && await page(`document.querySelector('#edit .ed-preset.on')?.dataset.preset`) === pick, `a preset tapped while it plays is on, and it goes on playing (${tiles} presets here; grey ${was} → ${(await run(look)).grey})`);
    await tap('[data-act=undo]', { pause: 500 });
  } else note(`这台手机上没有可套给视频的预设（面板里 ${tiles} 个）`);
  await tap('.ed-vbar .glyph', { pause: 400 });
  const held = await time(); await sleep(700);
  check(!(await playing()) && await time() === held, 'pause holds the frame');
  shot('device-video-edit');

  console.log('剪辑');
  await tap('.ed-tools [data-tool=trim]', { pause: 500 });
  check(!!(await rect('.ed-vend.from')) && !!(await rect('.ed-vend.to')) && /保留整段/.test(await keptLine()), `剪辑 shows a handle at each end (${await keptLine()})`);
  await moveEnd(0, 2.5, -9);
  // the frame is looked up when the finger lets go: on a slow phone that takes a moment
  const t0cut = Date.now(); let cutA = await run(look);
  while (cutA.part !== 'green' && Date.now() - t0cut < 5000) { await sleep(300); cutA = await run(look); }
  check(/保留 0:02\.[3-7] – /.test(await keptLine()) && cutA.part === 'green', `the start dragged to 2.5 s with a finger that lands 9px outside the line: the picture shows that frame (${await keptLine()}, ${cutA.part}${Date.now() - t0cut > 400 ? `, after ${((Date.now() - t0cut + 600) / 1000).toFixed(1)} s` : ''})`);
  await moveEnd((await trackX(0)).d, 4.5, 9);
  const cutB = await run(look);
  check(/– 0:04\.[3-7]，共 [12]\.\d 秒/.test(await keptLine()) && cutB.part === 'blue', `the end dragged to 4.5 s, taken from outside too (${await keptLine()}, ${cutB.part})`);
  shot('device-video-trim');
  await tap('.ed-tools [data-tool=trim]', { pause: 500 });
  await tap('.ed-vbar .glyph', { pause: 0 });
  const seen = new Set();
  for (let i = 0; i < 14; i++) { await sleep(250); seen.add((await run(look)).part); }
  await tap('.ed-vbar .glyph', { pause: 400 });
  check(!seen.has('red') && seen.has('green') && seen.has('blue'), `playing goes round inside the kept part only (${[...seen].join()})`);

  console.log('返回键离开，再打开');
  const presses = await backToAlbum(), kept = await run(itemFacts, a.id);
  check(presses === 1, `the back key leaves the editor for the album (${presses} presses)`);
  check(kept.edited && kept.stale && kept.trim && !kept.raw && Math.abs(kept.seconds - 2) < 0.4 && kept.exposure > 0, `leaving keeps numbers only: no new file yet (${JSON.stringify(kept)})`);
  await tap(`.aitem[data-id="${a.id}"]`);
  await inEditor();
  const again = await run(look);
  check(await view() === 'edit' && again.grey > 150 && again.part === 'green' && /^0:00 \/ 0:0[12]$/.test(await time()), `an edited video opens in the editor, as it was left (${JSON.stringify(again)}, ${await time()})`);

  console.log('导出和分享');
  const tookA = await exportNow();
  check(tookA > 0 && tookA < 12, `the export of ${kept.seconds.toFixed(1)} s finishes in ${tookA.toFixed(1)} s`);
  const said = await text('.ed-sheet .ed-sheet-note'), exported = await run(itemFacts, a.id), file = await run(playedBack, a.id);
  check(!exported.stale && exported.raw === a.size && exported.blob !== exported.raw, `the new file sits in front, the recording is kept (${JSON.stringify(exported)})`);
  check(file.dur > 1.5 && file.dur < 2.8 && file.w === 1280 && file.h === 720, `the file is the kept part, full size (${file.dur.toFixed(2)} s, ${file.w}×${file.h}, ${file.kb} KB, ${file.mime})`);
  check(!/跟不上/.test(said), 'the phone kept up: the app says nothing about a picture that stood still');
  check(file.a.part === 'green' && file.b.part === 'blue' && file.a.grey > 150, `with the edit in the picture (${JSON.stringify(file.a)} … ${JSON.stringify(file.b)})`);
  check(file.lengths, 'the file says how long its tracks are');
  if (a.toned) check(file.loud > 0.02 && !/没有声音/.test(said), `and the clip's sound (loudness ${file.loud.toFixed(3)})`);
  else note(`声音没法验：测试视频本身没录到声音（导出文件的响度 ${file.loud}）`);
  shot('device-video-exported');
  await tap('.ed-sheet .actions .btn.solid', { pause: 0 });
  const chooser = await (async () => { for (let i = 0; i < 24; i++) { await sleep(250); const f = front(); if (/Window\{/.test(f) && !f.includes(PKG)) return frontWindow(); } return ''; })();
  check(!!chooser, `分享 brings up the phone's own share sheet (${chooser || frontWindow()})`);
  await sleep(600); shot('device-video-share');
  if (chooser) await key(4, 1200);
  check(front().includes(PKG), 'the back key closes it and the app is there again');
  const shared = await run(itemFacts, a.id);
  check(!!shared.gallery && shared.copies >= 1, `the exported video went into the phone's gallery first (${shared.gallery})`);
  if (shared.gallery) {
    const row = adb('shell', 'content', 'query', '--uri', shared.gallery, '--projection', '_display_name:duration:_size:mime_type:relative_path');
    const f = (k) => new RegExp(`${k}=([^,]*)`).exec(row)?.[1] || '';
    check(f('_display_name').startsWith(`${NAME}-a`) && Math.abs(Number(f('duration')) / 1000 - file.dur) < 0.3, `the phone's gallery knows it as a video of ${(Number(f('duration')) / 1000).toFixed(1)} s (${f('_display_name')}, ${f('mime_type')}, ${Math.round(Number(f('_size')) / 1024)} KB, in ${f('relative_path')})`);
    const dir = out || mkdtempSync(join(tmpdir(), 'paidao-device-')), copy = join(dir, 'device-video-exported.mp4');
    try { // the file as the phone has it, read by ffprobe (with --shots it stays there to be looked at)
      adb('pull', `/sdcard/${f('relative_path')}${f('_display_name')}`, copy);
      const streams = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height:format=duration', '-of', 'compact', copy], { encoding: 'utf8' });
      check(/codec_type=video/.test(streams) && (!a.toned || /codec_type=audio/.test(streams)), `the file in the gallery: ${streams.trim().replace(/\n/g, '  ')}`);
    } catch (e) { note(`手机相册里的文件没能拿出来看（${String(e.message).split('\n')[0]}）`); } finally { if (!out) rmSync(dir, { recursive: true, force: true }); }
  }

  console.log('竖的大视频（1440×1920，画成 1408×1878）');
  if (!(await backToAlbum())) throw new Error('the album does not come back');
  await tap(`.aitem[data-id="${b.id}"]`);
  const openB = await openFromViewer(), firstB = await run(look);
  check(openB > 0 && firstB.part === 'red' && Math.abs(firstB.grey - 128) < 10 && firstB.size === '1408x1878', `编辑 opens it in ${openB} ms, drawn 1408 wide: a width this phone's graphics card hands back quickly (${JSON.stringify(firstB)})`);
  const fits = await page(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(), c = r('.ed-canvas'), bar = r('.ed-vbar'), t = r('.ed-tools'); return { over: document.documentElement.scrollWidth - innerWidth, canvas: Math.round(c.height), under: bar.top >= c.bottom - 1, tools: t.bottom <= innerHeight + 1 }; })()`);
  check(fits.over <= 0 && fits.under && fits.tools && fits.canvas > 200, `a tall clip fits: the picture, the timeline under it, the tools at the bottom (${JSON.stringify(fits)})`);
  await tap('.ed-vbar .glyph', { pause: 300 });
  const runB = await sample(3000);
  check(await playing() && runB.speed > 0.9 && runB.speed < 1.1, `it plays at its own speed (${runB.speed.toFixed(2)}×)`);
  check(runB.paints >= 20, `1440×1920: ${fps(runB)}`);
  await tap('.ed-tools [data-tool=edit]', { pause: 500 });
  const dragB = await dragExposure();
  check(dragB.paints >= 18 && await playing(), `while dragging: ${fps(dragB)}`);
  shot('device-video-tall');
  await tap('.ed-vbar .glyph', { pause: 400 });
  // the largest video the app records: a phone that cannot play and record it at once takes longer, but the file has to be as long as the clip
  const tookB = await exportNow(90000);
  const fileB = tookB ? await run(playedBack, b.id) : null, saidB = await text('.ed-sheet .ed-sheet-note');
  check(!!fileB && fileB.dur > 5.2 && fileB.dur < 6.8 && fileB.w === 1408 && fileB.h === 1878 && fileB.a.grey > 150, `the whole 6 s exports, and the file is as long as the clip (${fileB ? `${fileB.dur.toFixed(2)} s, ${fileB.w}×${fileB.h}, ${fileB.kb} KB, grey ${fileB.a.grey}` : `no file: ${await text('#toast')}`})`);
  check(!!fileB && tookB < 20, `it takes ${tookB.toFixed(1)} s`);
  check(!!fileB && fileB.b.part === 'blue' && !/跟不上/.test(saidB), `its picture kept up: the end of the file shows the end of the clip (${fileB ? fileB.b.part : '-'}), and the app does not say otherwise`);
  check(!!fileB && fileB.loud <= 0.001, `a clip without sound exports without sound, and the app says: ${saidB}`);
  if (await rect('.ed-sheet .actions .btn.line')) await tap('.ed-sheet .actions .btn.line', { pause: 500 });

  console.log('导出到一半切走');
  await tap('.ed-tools [data-tool=edit]', { pause: 500 });
  const tc = await rect('.ed-slider[data-key="Contrast2012"] .ed-track');
  swipe(tc.x + tc.w / 2, tc.y + tc.h / 2, tc.x + tc.w / 2 + 40, tc.y + tc.h / 2, 500); await sleep(500);
  const sizeB = (await run(itemFacts, b.id)).blob;
  await tap('[data-act=share]', { pause: 1500 });
  const began = await text('.ed-sheet h2');
  await key(3, 1500); // the home key
  adb('shell', 'monkey', '-p', PKG, '-c', 'android.intent.category.LAUNCHER', '1');
  await until('!document.hidden', 8000); await sleep(800);
  const cut = await run(itemFacts, b.id), told = await page(`document.getElementById('toast').classList.contains('on') ? document.getElementById('toast').textContent : ''`);
  check(began === '正在导出视频' && !(await rect('.ed-sheet')) && await view() === 'edit' && cut.stale && cut.blob === sizeB, `leaving the app stops the export; back in the app the edit and the last export are both still there (${told || 'the message is gone already'})`);
  await tap('.ed-vbar .glyph', { pause: 900 });
  check(await playing(), 'and the clip plays again');
  await tap('.ed-vbar .glyph', { pause: 400 });

  console.log('复位');
  if (!(await backToAlbum())) throw new Error('the album does not come back');
  await tap(`.aitem[data-id="${a.id}"]`);
  await inEditor();
  await tap('[data-act=more]', { pause: 500 });
  await tap('.ed-sheet-item', { text: '复位', pause: 500 });
  await tap('.ed-sheet-item', { text: '全部', pause: 700 });
  check(/ \/ 0:0[56]$/.test(await time()) && Math.abs((await run(look)).grey - 128) < 10, `复位全部: the whole clip, colours untouched (${await time()})`);
  await backToAlbum();
  const back = await run(itemFacts, a.id);
  check(!back.edited && !back.stale && !back.raw && !back.clip && back.blob === a.size && back.name === a.name, `the item is the recording again, the export is gone (${JSON.stringify(back)})`);
  await tap(`.aitem[data-id="${a.id}"]`);
  check(await until(`document.getElementById('result').classList.contains('active')`, 6000), 'and it opens in the viewer again');
  // the recording itself, shared from the viewer: the phone's gallery has to know how long it is (the file comes in
  // pieces of about 3 s, and its header used to know the first of them only)
  await sleep(600);
  await tap('#r-save', { pause: 0 });
  const chooser2 = await (async () => { for (let i = 0; i < 24; i++) { await sleep(250); const f = front(); if (/Window\{/.test(f) && !f.includes(PKG)) return frontWindow(); } return ''; })();
  if (chooser2) await key(4, 1200);
  const whole = await run(itemFacts, a.id);
  const rowA = whole.gallery ? adb('shell', 'content', 'query', '--uri', whole.gallery, '--projection', '_display_name:duration') : '';
  const knownA = Number(/duration=(\d+)/.exec(rowA)?.[1] || 0) / 1000;
  check(!!chooser2 && Math.abs(knownA - a.seconds) < 0.4, `the recording of ${a.seconds} s, shared from the viewer, is a video of ${knownA.toFixed(1)} s in the phone's gallery`);
  const errors = await page('window.__vpErrors');
  check(!errors.length, `no page errors ${errors.join(' | ')}`);
} catch (e) { check(false, `stopped: ${e.message}`); shot('device-video-stopped'); } finally {
  // Take the test clips out again, with their copies in the phone's gallery. Only what this run made, and only under the test name.
  if (!flag('--keep') && made.length) {
    const gone = await page(`(async () => { const { getItem, deleteItem } = await import('./album.js'), { trashInGallery } = await import('./native.js'); let n = 0; for (const id of ${JSON.stringify(made)}) { const it = await getItem(id); if (!it || !String(it.name).startsWith(${q(NAME)})) continue; for (const u of new Set([...(it.galleryUris || []), it.galleryUri].filter(Boolean))) trashInGallery(u); await deleteItem(id); n++; } return n; })()`).catch((e) => `failed: ${e.message}`);
    for (let i = 0; i < 4 && !['camera', 'album', 'gallery'].includes(await view().catch(() => 'camera')); i++) { await page('window.__paidaoBack()').catch(() => {}); await sleep(700); }
    await openAlbum().catch(() => {});
    const left = await page(`import('./album.js').then((m) => m.listItems()).then((all) => all.length)`).catch(() => -1);
    const rows = adb('shell', 'content', 'query', '--uri', 'content://media/external/video/media', '--projection', '_display_name', '--where', `"_display_name LIKE '${NAME}%'"`);
    check(gone === made.length && left === before && /No result/.test(rows), `the test clips are gone again: ${gone} taken out, the album has its ${before} items as before, nothing of them left in the phone's gallery (${rows.split('\n')[0]})`);
  }
  await loud();
  close();
}
done();

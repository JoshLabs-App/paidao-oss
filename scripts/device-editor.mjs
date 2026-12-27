#!/usr/bin/env node
// 用途：在真机上核对修图页后加的功能：几何（自动拉正四种、引导式、手动）、光学、模糊、移除（拖一条、点一下）、
// 蒙版（多块选区、纹理和细节）、选片。用真的点按和拖动（adb input），拖的时候量屏幕每秒几帧。
// Checks the editor's later additions in the app on a real phone (a debug build: see
// device-nativecam.mjs for how to make one). It makes its own test photo, a drawn building that
// leans (scripts/editor-probe.mjs says what it shows), and reads the result off the editor's picture.
//   node scripts/device-editor.mjs [--serial <adb serial>] [--shots <dir>] [--keep]
// The app must be in front with the screen on, and nobody else may be using the phone. The test
// photo (paidao-device-test-*) is removed at the end (not with --keep); nothing else in the album
// is touched: before every change the script makes sure the editor still shows its own photo.
// Exits 1 on a failure.
import { mkdirSync } from 'node:fs';
import { arg, flag, sleep, check, note, done, connect, device } from './device-lib.mjs';
import { fingers } from './device-touch.mjs';
import { makeBuilding, edges, pixelAt } from './editor-probe.mjs';

const NAME = 'paidao-device-test', out = arg('--shots'), serial = arg('--serial');
if (out) mkdirSync(out, { recursive: true });
const { page, close } = await connect().catch((e) => { console.error(e.message); process.exit(1); });
console.log(`device: ${device()}`);
const { q, run, dpr, rect, tap, tapAt, swipe, key, text, until, view, shot, openAlbum, quiet, loud } = await fingers({ page, serial, shots: out });

// Counts, while `on`: the screen's own frames (and how long the longest took) and the editor's draw calls.
const probe = () => page(`(() => {
  if (window.__ep) return;
  window.__epErrors = []; addEventListener('error', (e) => __epErrors.push(String(e.message)));
  const P = window.__ep = { raf: 0, long: 0, worst: 0, draws: 0, on: false, last: 0 };
  for (const C of [window.WebGL2RenderingContext, window.WebGLRenderingContext]) {
    if (!C) continue;
    for (const n of ['drawArrays', 'drawElements']) { const d = C.prototype[n]; C.prototype[n] = function (...a) { if (P.on) P.draws++; return d.apply(this, a); }; }
  }
  const tick = (now) => { if (P.on && P.last) { const d = now - P.last; P.raf++; if (d > 50) P.long++; P.worst = Math.max(P.worst, d); } P.last = now; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
})()`);
await probe();
/** What happens in the next `ms`. */
const sample = (ms) => page(`(async () => { const P = window.__ep, t0 = performance.now(); Object.assign(P, { raf: 0, long: 0, worst: 0, draws: 0, on: true }); await new Promise((r) => setTimeout(r, ${ms})); P.on = false; const s = (performance.now() - t0) / 1000; return { raf: P.raf / s, long: P.long, worst: Math.round(P.worst), draws: P.draws / s }; })()`);
const smooth = (s) => `the screen keeps ${s.raf.toFixed(0)} frames a second, ${s.draws.toFixed(0)} draw calls a second, ${s.long} frames over 50 ms, the slowest ${s.worst} ms`;
const FLUID = 24; // frames a second of the screen while a finger drags: under this it stutters

const count = (sel) => page(`[...document.querySelectorAll(${q(sel)})].filter((e) => e.getClientRects().length).length`);
const toast = () => page(`(() => { const t = document.getElementById('toast'); return t && t.classList.contains('on') ? t.textContent.trim() : ''; })()`);
const saved = (id) => page(`import('./album.js').then((m) => m.getItem(${id})).then((x) => x ? { edit: x.edit || null, flag: x.flag || '', edited: !!x.edited } : null)`);
const settle = () => sleep(1700); // an edit is written to the album 1.2 s after the last step
const isSky = (p) => p.b - p.r > 40 && p.b > 150;
const light = (p) => p.r + p.g + p.b;
const lean = ([a, b]) => { const l = a.l - b.l, r = a.r - b.r; return { conv: l - r, tilt: (l + r) / 2, ok: a.l >= 0 && b.l >= 0 && a.r > 0 && b.r > 0 }; };
const pct = (x) => `${(x * 100).toFixed(1)} %`;
const picks = () => page(`[...document.querySelectorAll('.tabs.picks [role=tab]')].map((t) => t.textContent.trim()).join(' ')`);
const UPRIGHT = '#edit .ed-chips[aria-label="Upright"] button';
const chipOn = (label) => page(`(() => { const b = [...document.querySelectorAll(${q(UPRIGHT)})].find((x) => x.textContent.trim() === ${q(label)}); return !!b && b.classList.contains('on'); })()`);

let place = ''; // where the test photo is in the album, as the editor says it ("1 / 58")
/** Before anything is changed: the editor still shows the test photo, not one of the owner's. */
async function still() {
  if (await view() !== 'edit') throw new Error('修图页不在最前面，停下');
  const now = (await text('.ed-status')).trim();
  if (/^\d+\s*\/\s*\d+$/.test(now) && place && now !== place) throw new Error(`修图页换到了别的照片（${now}，本来是 ${place}），停下：不改主人的照片`);
}
/** Open a tool unless its panel is there already (a tap on the open tool would close it). */
async function tool(name, panel) { await still(); if (!(await rect(panel))) await tap(`.ed-tools [data-tool=${name}]`); if (!(await until(`!!document.querySelector(${q(panel)})`, 5000))) throw new Error(`the ${name} panel does not open`); await sleep(300); }
/** A place on the picture (fractions of it) → page points. True while it is not zoomed. */
const onPhoto = async (fx, fy) => { const c = await rect('.ed-canvas'); return [c.x + c.w * fx, c.y + c.h * fy]; };
/** A real drag over the picture, from one place on it to another. → what the screen did meanwhile */
async function drawOn(a, b, ms = 700) {
  await still();
  const [x0, y0] = await onPhoto(...a), [x1, y1] = await onPhoto(...b), during = sample(ms + 500);
  await sleep(200);
  swipe(x0, y0, x1, y1, ms);
  const s = await during; await sleep(400);
  return s;
}
/** Drag a slider to the right by `by` points. → what the screen did meanwhile, and its value before and after */
async function dragSlider(row, by = 60, ms = 1200) {
  await still();
  if (!(await page(`(() => { const e = document.querySelector(${q(row)}); if (!e) return false; e.scrollIntoView({ block: 'center' }); return true; })()`))) throw new Error(`no slider: ${row}`);
  await sleep(350);
  const value = () => page(`Number(document.querySelector(${q(`${row} .ed-track`)}).getAttribute('aria-valuenow'))`);
  const tr = await rect(`${row} .ed-track`), from = await value(), during = sample(ms + 500);
  await sleep(200);
  swipe(tr.x + tr.w / 2, tr.y + tr.h / 2, tr.x + tr.w / 2 + by, tr.y + tr.h / 2, ms);
  const s = await during; await sleep(300);
  return { ...s, from, to: await value() };
}
const moved = (s) => s.to !== s.from && s.raf >= FLUID;
const backToAlbum = async () => {
  for (let n = 1; n <= 4 && (await view()) === 'edit'; n++) { await key(4, 300); if (await until(`document.getElementById('album').classList.contains('active')`, 6000)) { await sleep(600); return n; } }
  return 0;
};

const made = [];
let before = 0;
try {
  console.log('设备和版本');
  const info = await page(`({ build: document.querySelector('meta[name=build]')?.content, hidden: document.hidden, chrome: navigator.userAgent.match(/Chrome\\/[\\d.]+/)?.[0], w: innerWidth, h: innerHeight })`);
  check(!info.hidden, 'the app is in front with the screen on');
  if (info.hidden) throw new Error('wake the phone and bring the app to the front first');
  note(`网页内核 ${info.build}，WebView ${info.chrome}，页面 ${info.w}×${info.h} 点，每点 ${dpr.toFixed(2)} 像素`);
  await quiet(probe); // a reload takes the counters with it
  for (let i = 0; i < 4 && !['camera', 'album', 'gallery'].includes(await view()); i++) { await page('window.__paidaoBack()'); await sleep(700); }
  await openAlbum();
  before = await page(`import('./album.js').then((m) => m.listItems()).then((all) => all.length)`);
  const stale = await page(`import('./album.js').then((m) => m.listItems()).then((all) => all.filter((x) => String(x.name).startsWith(${q(NAME)})).length)`);
  if (stale) throw new Error(`${stale} test items of an earlier run are still in the album: remove them first`);
  const photo = await run(makeBuilding, { name: `${NAME}-building` });
  made.push(photo.id);
  const id = photo.id;
  await openAlbum();
  const picks0 = await picks();
  note(`测试照片：画出来的一栋楼，${photo.w}×${photo.h}，${Math.round(photo.size / 1024)} KB，两边向里收、整体顺时针歪 2.5°；相册里的标记：${picks0}`);

  console.log('打开');
  const t0 = Date.now();
  await tap(`.aitem[data-id="${id}"]`, { pause: 100 });
  const open = await until(`document.getElementById('edit').classList.contains('active') && document.querySelector('.ed-canvas')?.width > 0 && document.querySelector('[data-act=undo]')?.disabled === true`, 15000);
  const openMs = Date.now() - t0;
  await sleep(900);
  place = (await text('.ed-status')).trim();
  const tools = await page(`[...document.querySelectorAll('.ed-tools button')].map((b) => b.dataset.tool).join()`);
  check(open && tools === 'presets,crop,edit,portrait,masks,heal,text,frame,ai', `a tap on the photo opens it in the editor within ${openMs} ms, with a photo's tools (${tools})`);
  if (!open) throw new Error('the editor does not open');
  if (!/^\d+\s*\/\s*\d+$/.test(place)) { note(`修图页没有显示第几张（${place}）：没法核对是不是换了照片，只在这一张上做`); place = ''; } else note(`这一张在相册里是 ${place}`);
  const e0 = lean(await run(edges));
  check(e0.ok && e0.conv > 0.05 && Math.abs(e0.tilt) > 0.008, `the picture shows the building as drawn: its sides lean in by ${pct(e0.conv)} of the width between two heights, the whole leans ${pct(e0.tilt)}`);
  shot('device-editor-open');

  console.log('几何：自动拉正');
  await tool('edit', '#edit .ed-tabs [data-tab=light]');
  await tap('#edit .ed-tabs [data-tab=geometry]');
  check(await count(UPRIGHT) === 6, `几何 has the six Upright buttons (${await page(`[...document.querySelectorAll(${q(UPRIGHT)})].map((b) => b.textContent.trim()).join(' ')`)})`);
  for (const [label, mode, level, upright] of [['水平', 'level', true, false], ['垂直', 'vertical', false, true], ['自动', 'auto', true, true], ['完全', 'full', true, true]]) {
    await still();
    const t1 = Date.now();
    await tap(UPRIGHT, { text: label, pause: 50 });
    await until(`(() => { const b = [...document.querySelectorAll(${q(UPRIGHT)})].find((x) => x.textContent.trim() === ${q(label)}); return !!b && b.classList.contains('on'); })() || document.getElementById('toast').classList.contains('on')`, 8000);
    const ms = Date.now() - t1, said = await toast(), on = await chipOn(label);
    await settle();
    const e = lean(await run(edges)), s = await saved(id);
    check(on && !said && s?.edit?.up?.mode === mode, `${label}: on ${ms} ms after the tap${said ? `; the app says: ${said}` : ''}`);
    const flat = Math.abs(e.tilt) < Math.abs(e0.tilt) / 3, straight = Math.abs(e.conv) < e0.conv / 3;
    check(e.ok && (!level || flat) && (!upright || straight), `${label}: ${[level && 'the building stands level', upright && 'its sides stand upright'].filter(Boolean).join(' and ')} (sides lean in ${pct(e.conv)}, was ${pct(e0.conv)}; the whole leans ${pct(e.tilt)}, was ${pct(e0.tilt)})`);
    shot(`device-editor-upright-${mode}`);
  }

  console.log('几何：引导式和手动');
  await tap(UPRIGHT, { text: '关闭' });
  await settle();
  const off = lean(await run(edges));
  check(!(await saved(id))?.edit?.up && Math.abs(off.conv - e0.conv) < 0.01, `关闭 puts the picture back as it was (sides lean in ${pct(off.conv)})`);
  await tap(UPRIGHT, { text: '引导式' });
  check(await chipOn('引导式'), '引导式 is on');
  const guides = () => count('svg.ed-overlay line.guide');
  // one line down each side of the building: where the sides are is read off the picture
  let rows = await run(edges, [0.3, 0.7]);
  const g1 = await drawOn([rows[0].l, 0.3], [rows[1].l, 0.7]);
  const n1 = await guides(), said1 = await toast();
  check(n1 === 1 && !said1, `a finger drawn down the left side leaves one guide line (${n1})${said1 ? `; the app says: ${said1}` : ''}; while drawing ${smooth(g1)}`);
  rows = await run(edges, [0.3, 0.7]); // the first line has turned the picture
  const g2 = await drawOn([rows[0].r, 0.3], [rows[1].r, 0.7]);
  const n2 = await guides(), said2 = await toast();
  await settle();
  const eg = lean(await run(edges)), sg = await saved(id);
  check(n2 === 2 && !said2 && g2.raf >= FLUID, `a second one down the right side: two lines (${n2})${said2 ? `; the app says: ${said2}` : ''}; while drawing ${smooth(g2)}`);
  check(sg?.edit?.up?.mode === 'guided' && sg.edit.up.lines?.length === 2 && Math.abs(eg.conv) < e0.conv / 3, `the two lines stand the sides upright (lean in ${pct(eg.conv)}, was ${pct(e0.conv)}) and are kept with the photo`);
  shot('device-editor-guided');
  await tap('#edit .ed-text', { text: '删除选中的' });
  const n3 = await guides();
  await tap('#edit .ed-text', { text: '全部清除' });
  check(n3 === 1 && await guides() === 0, `删除选中的 takes one line away (${n3}), 全部清除 the rest (${await guides()})`);
  await tap(UPRIGHT, { text: '关闭' });
  const pv = await dragSlider('#edit .ed-slider[data-key="PerspectiveVertical"]', 60);
  check(moved(pv), `垂直 (手动) follows the finger: ${pv.from} → ${pv.to}; ${smooth(pv)}`);
  // back to the photo as it was, for what follows
  await tap('[data-act=more]');
  await tap('.ed-sheet .ed-sheet-item', { text: '复位' });
  await tap('.ed-sheet .ed-sheet-item', { text: '全部' });
  await settle();
  const cleared = await saved(id), e1 = lean(await run(edges));
  check(!cleared?.edit?.up && !cleared?.edit?.s?.PerspectiveVertical && Math.abs(e1.conv - e0.conv) < 0.01, `更多 → 复位 → 全部 clears it (sides lean in ${pct(e1.conv)} again)`);

  console.log('光学');
  await tool('edit', '#edit .ed-tabs [data-tab=light]');
  await tap('#edit .ed-tabs [data-tab=optics]');
  await tap('#edit .ed-toggle', { text: '移除色差' });
  await settle();
  const ca = await saved(id), caNote = (await text('#edit .ed-panel .ed-note')).trim();
  check(ca?.edit?.s?.AutoLateralCA === 1, `移除色差 switches on${caNote ? `; the app says: ${caNote}` : ''}`);
  const purple = await dragSlider('#edit .ed-slider[data-key="DefringePurpleAmount"]', 80);
  check(moved(purple), `去紫边 follows the finger: ${purple.from} → ${purple.to}; ${smooth(purple)}`);

  console.log('模糊');
  await tap('#edit .ed-tabs [data-tab=blur]');
  await still();
  const t2 = Date.now();
  await tap('#edit .ed-toggle', { text: '虚化背景', pause: 200 });
  let blurSaid = '';
  const blurDone = await until(`!!document.querySelector('#edit .ed-slider[data-key="blur-amount"]') || document.getElementById('toast').classList.contains('on')`, 90000);
  blurSaid = await toast();
  const blurS = ((Date.now() - t2) / 1000).toFixed(1), hasBlur = !!(await rect('#edit .ed-slider[data-key="blur-amount"]'));
  check(blurDone && (hasBlur || /没在这张照片里找到人/.test(blurSaid)), `虚化背景 answers after ${blurS} s: ${hasBlur ? 'it found somebody (in a drawn building?)' : blurSaid || 'nothing'}`);
  await sleep(4500); // its message goes away

  console.log('移除');
  await tool('heal', '.ed-heal');
  const m0 = await run(pixelAt, 0.27, 0.07), m1 = await run(pixelAt, 0.73, 0.07);
  check(!isSky(m0) && !isSky(m1), `the two marks in the sky are there (${JSON.stringify(m0)}, ${JSON.stringify(m1)})`);
  const stroke = await drawOn([0.21, 0.07], [0.33, 0.07]);
  await settle();
  const h1 = await saved(id), a0 = await run(pixelAt, 0.27, 0.07);
  check(h1?.edit?.spots?.length === 1 && h1.edit.spots[0].path?.length >= 4 && isSky(a0), `a finger dragged across the left mark removes it: one stroke of ${(h1?.edit?.spots?.[0]?.path?.length || 0) / 2} points, sky where the mark was (${JSON.stringify(a0)}); ${smooth(stroke)}`);
  await still();
  await tapAt(...await onPhoto(0.73, 0.07));
  await settle();
  const h2 = await saved(id), a1 = await run(pixelAt, 0.73, 0.07);
  check(h2?.edit?.spots?.length === 2 && !h2.edit.spots[1].path && isSky(a1), `a tap on the right mark removes it with a round spot (${h2?.edit?.spots?.length} spots, ${JSON.stringify(a1)})`);
  shot('device-editor-heal');
  const size = await dragSlider('.ed-heal .ed-slider[data-key="size"]', 40);
  // 去紫边 is still on from 光学: the whole picture would have to be worked out at every step (12–13 frames over 50 ms on an S23 Ultra, 2026-12-23).
  // The picture waits for the finger to rest or lift; the slider and the circle do not.
  check(moved(size) && size.long <= 4, `大小 follows the finger without stutter: ${size.from} → ${size.to}; ${smooth(size)}`);
  await tap('.ed-heal .ed-text', { text: '删除' });
  await settle();
  const h3 = await saved(id);
  check(h3?.edit?.spots?.length === 1 && !isSky(await run(pixelAt, 0.73, 0.07)), `删除 takes the chosen spot away again (${h3?.edit?.spots?.length} left, the right mark is back)`);

  console.log('蒙版');
  await tool('masks', '.ed-maskchips');
  await tap('.ed-maskchips .ed-add');
  await tap('.ed-sheet .ed-sheet-item', { text: '径向渐变' });
  const inside = [0.461, 0.483], p0 = await run(pixelAt, ...inside);
  check(await count('.ed-maskchips button:not(.ed-add)') === 1 && await count('svg.ed-overlay .handle') > 0, `新建 → 径向渐变 adds a mask with its handles on the picture (${await count('svg.ed-overlay .handle')})`);
  await tap('.ed-mask .ed-tabs [data-tab=light]');
  const ex = await dragSlider('.ed-mask .ed-slider[data-key="LocalExposure2012"]', 30);
  const p1 = await run(pixelAt, ...inside);
  check(moved(ex) && light(p1) > light(p0) + 15, `its 曝光度 brightens the middle of the picture (${JSON.stringify(p0)} → ${JSON.stringify(p1)}): ${ex.from} → ${ex.to}; ${smooth(ex)}`);
  await tap('.ed-mask .ed-tabs [data-tab=effects]');
  const tx = await dragSlider('.ed-mask .ed-slider[data-key="LocalTexture"]', 70);
  check(moved(tx), `纹理 follows the finger: ${tx.from} → ${tx.to}; ${smooth(tx)}`);
  await tap('.ed-mask .ed-tabs [data-tab=detail]');
  const sh = await dragSlider('.ed-mask .ed-slider[data-key="LocalSharpness"]', 70);
  check(moved(sh), `锐化 follows the finger: ${sh.from} → ${sh.to}; ${smooth(sh)}`);
  // 多块选区: a brushed piece added, a gradient taken away
  await tap('.ed-mask .ed-tabs [data-tab=shape]');
  await tap('.ed-parts .ed-add', { text: '添加' });
  await tap('.ed-sheet .ed-sheet-item', { text: '画笔' });
  const brushed = [0.12, 0.035], b0 = await run(pixelAt, ...brushed);
  const paint = await drawOn([0.05, 0.035], [0.2, 0.035], 900);
  const b1 = await run(pixelAt, ...brushed); // on 选区 the picture shows the selection in red
  check(await count('.ed-parts button:not(.ed-add)') === 2 && b1.r - b0.r > 30 && paint.raf >= FLUID, `添加 → 画笔: a finger painted across the sky is shown as selected (${JSON.stringify(b0)} → ${JSON.stringify(b1)}); ${smooth(paint)}`);
  await tap('.ed-mask .ed-tabs [data-tab=light]');
  const b2 = await run(pixelAt, ...brushed);
  check(light(b2) > light(b0) + 8, `and takes the mask's 曝光度 (${JSON.stringify(b0)} → ${JSON.stringify(b2)})`);
  await tap('.ed-mask .ed-tabs [data-tab=shape]');
  await tap('.ed-parts .ed-add', { text: '减去' });
  await tap('.ed-sheet .ed-sheet-item', { text: '线性渐变' });
  await settle();
  const mk = (await saved(id))?.edit?.masks || [];
  check(await count('.ed-parts button:not(.ed-add)') === 3 && mk.length === 1 && mk[0].more?.length === 2 && mk[0].more[0].type === 'brush' && mk[0].more[0].g?.strokes?.length >= 1 && mk[0].more[1].op === 'sub' && mk[0].v?.LocalTexture > 0 && mk[0].v?.LocalSharpness > 0,
    `减去 → 线性渐变: three pieces in one mask, kept with the photo (${mk.length} mask, ${mk[0]?.type} + ${(mk[0]?.more || []).map((m) => `${m.op} ${m.type}`).join(' + ')}, ${JSON.stringify(mk[0]?.v)})`);
  shot('device-editor-masks');

  console.log('选片，回相册');
  await still();
  await tap('.ed-tools [data-tool=masks]'); // a tap on the open tool closes it: the flags show
  check(await until(`!!document.querySelector('#edit .flagbar [data-flag=pick]')?.getClientRects().length`, 5000), 'with no tool open, 留用 and 排除 are under the picture');
  await still();
  await tap('#edit .flagbar [data-flag=pick]');
  check((await saved(id))?.flag === 'pick', 'a tap on 留用 marks the photo at once');
  const presses = await backToAlbum();
  const kept = await saved(id), picks1 = await picks();
  const num = (s, name) => Number(new RegExp(`${name}\\s*(\\d+)`).exec(s)?.[1] ?? -1);
  check(presses > 0 && kept?.edited && await count(`.aitem[data-id="${id}"] .ebadge`) === 1, `the back key (${presses}) saves and returns to the album; the photo carries its edit mark`);
  check(num(picks1, '留用') === num(picks0, '留用') + 1, `the album counts it under 留用 (${picks1})`);
  await tap('.tabs.picks [role=tab]', { text: '留用' });
  const shown = await page(`[...document.querySelectorAll('.aitem')].filter((e) => !e.hidden && e.getClientRects().length).map((e) => Number(e.dataset.id))`);
  check(shown.includes(id) && shown.length === num(picks1, '留用'), `留用 shows the kept ones only (${shown.length}), the test photo among them`);
  shot('device-editor-picks');
  await tap('.tabs.picks [role=tab]', { text: '全部' });
  const errors = await page('window.__epErrors || []');
  check(!errors.length, `no page errors ${errors.join(' | ')}`);
} catch (e) { check(false, `stopped: ${e.message}`); shot('device-editor-stopped'); } finally {
  // Take the test photo out again. Only what this run made, and only under the test name.
  if (!flag('--keep') && made.length) {
    for (let i = 0; i < 5 && !['camera', 'album', 'gallery'].includes(await view().catch(() => 'camera')); i++) { await page('window.__paidaoBack()').catch(() => {}); await sleep(900); }
    const gone = await page(`(async () => { const { getItem, deleteItem } = await import('./album.js'); let n = 0; for (const id of ${JSON.stringify(made)}) { const x = await getItem(id); if (x && String(x.name).startsWith(${q(NAME)})) { await deleteItem(id); n++; } } return n; })()`).catch(() => -1);
    await openAlbum().catch(() => {});
    const left = await page(`import('./album.js').then((m) => m.listItems()).then((all) => all.length)`).catch(() => -1);
    check(gone === made.length && left === before, `the test photo is gone again: ${gone} taken out, the album has its ${before} items as before`);
  }
  await loud();
  close();
}
done();

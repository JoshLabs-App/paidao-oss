// 蒙版 put together from several selections, 径向渐变 turned, 蒙版's 纹理 / 锐化 / 减少杂色, and 移除 along a stroke.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PARTS, PART_OPS, LOCAL_KEYS, LOCAL_PANELS, isRange, cleanMasks, newMask, maskWith, partsOf, partWith, withPart, withoutPart, maskAlpha, maskPlan, maskTexture, maskTextureKey, applyMasks, localAdjust,
} from '../core/lrmask.js';
import { MAX_PATH, cleanSpots, spotWith, spotPiece, patchSide, applySpots, findSource, healPiece } from '../core/lrheal.js';
import { newEdit, sameEdit } from '../core/lredit.js';
import { renderEdit, localBands } from '../core/lrextra.js';
import { rng } from './synth.js';

const ID = [1, 0, 0, 1, 0, 0];
const flat = (w, h, rgb) => { const px = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) px.set([...rgb, 255], i * 4); return px; };
const W = 400, H = 400;
const circle = (cx, cy, r, o = {}) => ({ cx, cy, rx: r, ry: r, feather: 0, ...o });
const A = circle(0.4, 0.5, 0.2), B = circle(0.6, 0.5, 0.2), C = circle(0.5, 0.5, 0.04);
const built = (type, g, more, o = {}) => cleanMasks([{ type, g, more, v: { LocalExposure2012: 1 }, ...o }])[0];
const read = (a, which, u, v) => (a[which] ? a[which][Math.floor(v * a.h) * a.w + Math.floor(u * a.w)] : null);
const ONLY_A = [0.25, 0.5], BOTH = [0.5, 0.5], ONLY_B = [0.75, 0.5], NONE = [0.5, 0.1], OVERLAP_EDGE = [0.5, 0.58];

// ---------- the model ----------
test('a mask is put together from selections: tidied, one range at most, a limit, plain data', () => {
  const m = cleanMasks([{ type: 'linear', more: [{ type: 'brush', op: 'sub' }, { type: 'lum', op: 'and' }, { type: 'color' }, { type: 'nope', op: 'x' }, null, 7] }])[0];
  assert.deepEqual(m.more.map((p) => [p.type, p.op]), [['brush', 'sub'], ['lum', 'and'], ['brush', 'add']], 'a second range is dropped, an unknown one is an added brush');
  assert.deepEqual(partsOf(m).map((p) => [p.type, p.op]), [['linear', 'add'], ['brush', 'sub'], ['lum', 'and'], ['brush', 'add']]);
  assert.equal(cleanMasks([m])[0], m, 'a clean mask is not made again');
  assert.deepEqual([cleanMasks([{ type: 'radial' }])[0].more, cleanMasks([{ type: 'radial', more: 'x' }])[0].more], [[], []], 'a mask from before has one selection');
  assert.deepEqual(cleanMasks([{ type: 'lum', more: [{ type: 'color' }, { type: 'radial' }] }])[0].more.map((p) => p.type), ['radial'], 'a range mask takes no second range');
  assert.equal(cleanMasks([{ type: 'brush', more: Array.from({ length: 20 }, () => ({ type: 'radial' })) }])[0].more.length, MAX_PARTS - 1);
  assert.deepEqual([PART_OPS.map((o) => o.id), isRange('lum'), isRange('color'), isRange('brush'), isRange('subject')], [['add', 'sub', 'and'], true, true, false, false]);
  const e = newEdit({ masks: [m] });
  assert.ok(sameEdit(e, newEdit(JSON.parse(JSON.stringify(e)))), 'saved and opened again: the same edit');
  assert.ok(!sameEdit(e, newEdit({ masks: [partWith(m, 1, { op: 'add' })] })), 'how a selection joins is part of the edit');
});
test('withPart, partWith, withoutPart: one selection changes, the others stay the very same', () => {
  const a = newMask('radial', []), b = withPart(a, 'brush', 'sub'), c = withPart(b, 'lum', 'and', { lo: 50, hi: 100 });
  assert.deepEqual(c.more.map((p) => [p.type, p.op]), [['brush', 'sub'], ['lum', 'and']]);
  assert.deepEqual([c.id, c.name, c.g, a.more.length], [a.id, a.name, a.g, 0], 'the mask itself is not touched');
  assert.equal(withPart(c, 'color', 'add'), null, 'no second range');
  let full = a;
  for (let i = 1; i < MAX_PARTS; i++) full = withPart(full, 'radial', 'add');
  assert.equal(withPart(full, 'radial', 'add'), null, 'full');
  const d = partWith(c, 2, { g: { lo: 20 } });
  assert.deepEqual([d.more[1].g.lo, d.more[1].g.hi, d.more[1].op], [20, 100, 'and']);
  assert.ok(d.more[0] === c.more[0] && d.g === c.g, 'the others are the same objects: their pictures are kept');
  const turned = partWith(c, 1, { op: 'add' });
  assert.ok(turned.more[0].op === 'add' && turned.more[0].g === c.more[0].g);
  const moved = partWith(c, 0, { g: { cx: 0.2 } });
  assert.ok(moved.g.cx === 0.2 && moved.more === c.more);
  assert.equal(maskWith(c, { v: { LocalContrast2012: 30 } }).more, c.more, 'a slider leaves the selections alone');
  assert.deepEqual(withoutPart(c, 1).more.map((p) => p.type), ['lum']);
  const first = withoutPart(c, 0);
  assert.deepEqual([first.type, first.g, first.more.map((p) => p.type), first.id], ['brush', c.more[0].g, ['lum'], c.id], 'the next one moves up');
  assert.equal(withoutPart(a, 0), a, 'the only selection stays');
});

// ---------- how the selections are put together ----------
test('shapes: 添加 joins, 减去 takes away, 相交 keeps what both have, in the order given', () => {
  const at = (more, p) => read(maskAlpha(built('radial', A, more), W, H), 'data', ...p);
  const add = [{ type: 'radial', g: B, op: 'add' }], sub = [{ type: 'radial', g: B, op: 'sub' }], and = [{ type: 'radial', g: B, op: 'and' }];
  assert.deepEqual([ONLY_A, BOTH, ONLY_B, NONE].map((p) => at(add, p)), [255, 255, 255, 0]);
  assert.deepEqual([ONLY_A, BOTH, ONLY_B, NONE].map((p) => at(sub, p)), [255, 0, 0, 0]);
  assert.deepEqual([ONLY_A, BOTH, ONLY_B, NONE].map((p) => at(and, p)), [0, 255, 0, 0]);
  assert.deepEqual([BOTH, OVERLAP_EDGE].map((p) => at([...sub, { type: 'radial', g: C, op: 'add' }], p)), [255, 0], 'taken away, then a little added back');
  assert.deepEqual([BOTH, ONLY_A].map((p) => at([{ type: 'radial', g: C, op: 'add' }, ...sub], p)), [0, 255], 'the other way round the taking away comes last');
  const m = built('radial', A, sub), a = maskAlpha(m, W, H);
  assert.ok(a.p === null && maskAlpha(m, W, H) === a, 'no range: one picture, made once');
  assert.notEqual(maskAlpha(partWith(m, 1, { g: { cx: 0.7 } }), W, H), a);
  assert.equal(maskAlpha(maskWith(m, { v: { LocalExposure2012: 2 } }), W, H), a, 'sliders do not draw the shapes again');
  const soft = maskAlpha(built('radial', { ...A, feather: 100 }, [{ type: 'radial', g: { ...B, feather: 100 }, op: 'add' }]), W, H), one = maskAlpha(built('radial', { ...A, feather: 100 }), W, H);
  assert.ok(read(soft, 'data', 0.5, 0.5) > read(one, 'data', 0.5, 0.5) && read(soft, 'data', 0.5, 0.5) < 255, 'two soft shapes add up without going over');
});
test('a range among the shapes: a pixel is inside by  data + p × range', () => {
  const lum = (op) => ({ type: 'lum', op, g: { lo: 50, hi: 100, soft: 2 } });
  const px = () => { const p = flat(W, H, [40, 40, 40]); for (let y = 0; y < H / 2; y++) for (let x = 0; x < W; x++) p.set([210, 210, 210], (y * W + x) * 4); return p; }; // bright above, dark below
  const changed = (m) => { const before = px(), after = applyMasks(px(), W, H, [m], ID, W, H); return [[0.4, 0.4], [0.4, 0.6], [0.9, 0.1], [0.9, 0.9]].map(([u, v]) => { const j = (Math.floor(v * H) * W + Math.floor(u * W)) * 4; return after[j] !== before[j]; }); };
  // in A and bright, in A and dark, outside A and bright, outside A and dark
  assert.deepEqual(changed(built('radial', A, [lum('and')])), [true, false, false, false], '相交: only the bright part of the circle');
  assert.deepEqual(changed(built('radial', A, [lum('sub')])), [false, true, false, false], '减去: the circle without its bright part');
  assert.deepEqual(changed(built('radial', A, [lum('add')])), [true, true, true, false], '添加: the circle and everything bright');
  assert.deepEqual(changed(built('lum', lum().g, [{ type: 'radial', g: A, op: 'sub' }])), [false, false, true, false], 'a range first, a shape taken away');
  assert.deepEqual(changed(built('lum', lum().g, [{ type: 'radial', g: A, op: 'add' }])), [true, true, true, false]);
  assert.deepEqual(changed(built('lum', lum().g, [{ type: 'radial', g: A, op: 'and' }])), [true, false, false, false]);
  assert.deepEqual(changed(built('lum', lum().g, [{ type: 'radial', g: A, op: 'sub' }, { type: 'radial', g: circle(0.4, 0.6, 0.05), op: 'add' }])), [false, true, true, false], 'a range, less a shape, plus a small one');
  assert.deepEqual(changed(built('radial', A, [lum('and')], { invert: true })), [false, true, true, true], '反相 turns the whole mask over');
  const both = maskAlpha(built('radial', A, [lum('add')]), W, H), cut = maskAlpha(built('radial', A, [lum('sub')]), W, H);
  assert.deepEqual([read(both, 'data', ...ONLY_A), read(both, 'p', ...ONLY_A), read(both, 'data', ...NONE), read(both, 'p', ...NONE)], [255, 0, 0, 255]);
  assert.deepEqual([read(cut, 'data', ...ONLY_A), read(cut, 'p', ...ONLY_A), read(cut, 'p', ...NONE)], [0, 255, 0]);
  const plan = maskPlan([built('radial', A, [lum('sub')]), built('radial', A, [lum('and')], { id: 'b' }), built('radial', A, [], { id: 'c' }), built('color', {}, [], { id: 'd' })]);
  assert.deepEqual([plan.r[0], plan.r[8], plan.r[16], plan.r[24]], [-1, 1, 0, 2], 'the kind of range a mask has; below zero = taken away');
  assert.deepEqual([+plan.r[2].toFixed(2), +plan.r[3].toFixed(2)], [0.5, 1]);
});
test('what the live view is given: two pictures a mask, made again only when a shape in the mask changes', () => {
  const m = built('radial', A, [{ type: 'lum', op: 'add', g: {} }]), n = built('lum', {}, [], { id: 'n' }), plan = maskPlan([m, n]);
  const t = maskTexture(plan, 0, W, H), j = (Math.floor(0.5 * H) * W + Math.floor(0.25 * W)) * 4, k = (Math.floor(0.1 * H) * W + Math.floor(0.5 * W)) * 4;
  assert.deepEqual([t.data[j], t.data[j + 1], t.data[j + 2], t.data[j + 3]], [255, 0, 0, 255], 'inside the circle: the first mask by its shape, the range mask by its range');
  assert.deepEqual([t.data[k], t.data[k + 1]], [0, 255], 'outside it: by the range');
  const key = maskTextureKey(plan, 0);
  assert.equal(maskTextureKey(maskPlan([maskWith(m, { amount: 40 }), maskWith(n, { g: { lo: 30 } })]), 0), key, 'sliders and a range of its own do not');
  assert.notEqual(maskTextureKey(maskPlan([partWith(m, 0, { g: { cx: 0.6 } }), n]), 0), key);
  assert.notEqual(maskTextureKey(maskPlan([withPart(m, 'radial', 'sub', B), n]), 0), key);
  assert.deepEqual([maskTextureKey(plan, 1), maskTextureKey(maskPlan([m, n, n, n].map((x, i) => maskWith(x, { id: `k${i}` }))), 1)], ['', 'r,r']);
});

// ---------- 径向渐变 turned ----------
test('径向渐变 turns in the photo\'s own pixels: a long ring stands up, a circle stays a circle', () => {
  const w = 400, h = 200, g = { cx: 0.5, cy: 0.5, rx: 0.25, ry: 0.1, feather: 0 }; // 100 px wide, 20 px high
  const at = (angle, dx, dy) => read(maskAlpha(built('radial', { ...g, angle }), w, h), 'data', 0.5 + dx / 400, 0.5 + dy / 200);
  assert.deepEqual([at(0, 60, 0), at(0, 0, 60), at(90, 60, 0), at(90, 0, 60), at(-90, 0, -60)], [255, 0, 0, 255, 255]);
  assert.deepEqual([at(45, 45, 45), at(45, 45, -45), at(-45, 45, -45)], [255, 0, 255]);
  const round = { cx: 0.5, cy: 0.5, rx: 0.1, ry: 0.2, feather: 60 }, a0 = maskAlpha(built('radial', round), w, h).data, a1 = maskAlpha(built('radial', { ...round, angle: 37 }), w, h).data;
  let worst = 0;
  for (let i = 0; i < a0.length; i++) worst = Math.max(worst, Math.abs(a0[i] - a1[i]));
  assert.ok(worst <= 1, `a circle looks the same however it is turned (${worst})`);
  assert.deepEqual([built('radial', {}).g.angle, built('radial', { angle: 500 }).g.angle, built('radial', { angle: -33.333 }).g.angle, built('radial', { angle: 'x' }).g.angle], [0, 180, -33.3, 0]);
});

// ---------- 纹理, 锐化, 减少杂色 in a mask ----------
function noisy(w, h, seed = 7) { const r = rng(seed), px = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) { const v = 128 + Math.round((r() - 0.5) * 40); px.set([v, v, v, 255], i * 4); } return px; }
const spread = (px, w, x0, x1, y0, y1) => { let s = 0, s2 = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const v = px[(y * w + x) * 4]; s += v; s2 += v * v; n++; } return Math.sqrt(s2 / n - (s / n) ** 2); };
test('the sliders of a mask keep their places in the numbers, the three new ones come after', () => {
  assert.deepEqual(LOCAL_KEYS.slice(0, 11), ['LocalExposure2012', 'LocalContrast2012', 'LocalHighlights2012', 'LocalShadows2012', 'LocalWhites2012', 'LocalBlacks2012', 'LocalTemperature', 'LocalTint', 'LocalSaturation', 'LocalClarity2012', 'LocalDehaze']);
  assert.deepEqual(LOCAL_KEYS.slice(11), ['LocalTexture', 'LocalSharpness', 'LocalLuminanceNoise']);
  assert.deepEqual(LOCAL_PANELS.map((p) => p.id), ['light', 'color', 'effects', 'detail']);
  assert.deepEqual([...LOCAL_KEYS].sort(), LOCAL_PANELS.flatMap((p) => p.sliders.map((s) => s.key)).sort());
  const plan = maskPlan(cleanMasks([{ type: 'radial', v: { LocalTexture: 50 } }, { id: 'b', type: 'radial', v: { LocalLuminanceNoise: -40, LocalSharpness: 100 }, amount: 50 }]));
  assert.deepEqual([plan.det, +plan.v[11].toFixed(2), +plan.v[16 + 12].toFixed(2), +plan.v[16 + 13].toFixed(2), plan.any], [[true, true, true], 0.5, 0.5, -0.2, true]);
  assert.deepEqual(maskPlan(cleanMasks([{ type: 'radial', v: { LocalExposure2012: 1 } }])).det, [false, false, false]);
});
test('localBands: nothing on a flat picture, something on a busy one, only what is asked for', () => {
  const none = localBands(flat(40, 30, [90, 120, 60]), 40, 30);
  assert.ok(none.tex.every((v) => v === 128) && none.sharp.every((v) => v === 128) && none.noise.every((v) => v === 128));
  const busy = localBands(noisy(60, 40), 60, 40, 1, [true, false, true]);
  assert.ok(busy.sharp === null && busy.tex.some((v) => v !== 128) && busy.noise.some((v) => v !== 128));
  assert.equal(localBands(noisy(60, 40), 60, 40, 0.3).sharp, null, 'sharpening is too fine to show on a small copy');
});
test('纹理 and 锐化 in a mask bring the fine detail out, 减少杂色 calms it, and only where the mask is', () => {
  const w = 120, h = 80, photo = [w, h], left = { type: 'linear', g: { x1: 0.45, y1: 0.5, x2: 0.55, y2: 0.5 } }; // the left half, a soft edge in the middle
  const run = (v, scale = 1) => renderEdit(noisy(w, h), w, h, newEdit({ masks: [{ ...left, v }] }), { photo, scale });
  const plain = renderEdit(noisy(w, h), w, h, newEdit(), { photo });
  const inside = (px) => spread(px, w, 5, 45, 5, 75), outside = (px) => spread(px, w, 75, 115, 5, 75);
  for (const [v, more] of [[{ LocalTexture: 100 }, true], [{ LocalSharpness: 100 }, true], [{ LocalLuminanceNoise: 100 }, false], [{ LocalTexture: -100 }, false]]) {
    const out = run(v);
    assert.ok(more ? inside(out) > inside(plain) * 1.15 : inside(out) < inside(plain) * 0.85, `${JSON.stringify(v)}: ${inside(plain).toFixed(2)} → ${inside(out).toFixed(2)}`);
    assert.equal(outside(out), outside(plain), 'the other half is not touched');
  }
  assert.equal(inside(run({ LocalSharpness: 100 }, 0.3)), inside(plain), 'no sharpening on a small copy, as with 锐化 itself');
  const bare = applyMasks(noisy(w, h), w, h, cleanMasks([{ ...left, v: { LocalTexture: 100 } }]), ID, w, h);
  assert.deepEqual([...bare], [...noisy(w, h)], 'without the picture\'s fine detail the three do nothing');
  const c = [0.5, 0.4, 0.3], p = new Float32Array(16); p[11] = 1; localAdjust(c, p, 0.5, [0.1, 0, 0]);
  assert.deepEqual(c.map((x) => +x.toFixed(3)), [0.57, 0.47, 0.37]);
});

// ---------- 移除 along a stroke ----------
function wire(w, h, y0) { const px = flat(w, h, [150, 170, 200]); for (let y = y0 - 1; y <= y0 + 1; y++) for (let x = 0; x < w; x++) px.set([30, 30, 30], (y * w + x) * 4); return px; }
test('a spot may be a stroke: tidied, and a round spot is stored as before', () => {
  const [s] = cleanSpots([{ x: 0.2, y: 0.5, r: 0.02, path: [0, 0, 0, 0, 0.1, 0, 0.1, 0, 0.2, 0.05, 9, -9, 'x'] }]);
  assert.deepEqual(s.path, [0, 0, 0.1, 0, 0.2, 0.05, 1, -1], 'points said twice are dropped, steps are kept inside the photo');
  assert.ok(Object.isFrozen(s.path) && cleanSpots([s])[0] === s);
  for (const path of [undefined, null, [], [0, 0], [0.1, 0.1, 0.1, 0.1], 'x']) assert.ok(!('path' in cleanSpots([{ x: 0.5, y: 0.5, path }])[0]), `no stroke: ${JSON.stringify(path)}`);
  assert.equal(cleanSpots([{ path: Array.from({ length: 1000 }, (_, i) => i / 5000) }])[0].path.length, MAX_PATH * 2);
  assert.deepEqual(spotWith(s, { x: 0.3 }).path, s.path, 'a stroke moves with its spot');
  const round = spotPiece(cleanSpots([{ x: 0.5, y: 0.25, r: 0.05, sx: 0.75, sy: 0.25 }])[0], 400, 200), n = patchSide(20);
  assert.deepEqual([round.pw, round.ph, round.x0, round.y0, round.pts, round.R, round.ox, round.oy], [n, n, 200 - (n - 1) / 2, 50 - (n - 1) / 2, [(n - 1) / 2, (n - 1) / 2], 20, 100, 0]);
  const long = spotPiece(cleanSpots([{ x: 0.2, y: 0.5, r: 0.02, path: [0, 0, 0.1, 0, 0.2, 0.05], sx: 0.2, sy: 0.75 }])[0], 400, 200), pad = (patchSide(8) - 1) / 2;
  assert.deepEqual([long.x0, long.y0, long.pw, long.ph, long.pts, long.ox, long.oy], [80 - pad, 100 - pad, 80 + 2 * pad + 1, 10 + 2 * pad + 1, [pad, pad, 40 + pad, pad, 80 + pad, 10 + pad], 0, 50], 'a stroke: the box round all its points');
});
test('a stroke along a wire takes the wire away where it was drawn, and nothing else', () => {
  const w = 300, h = 200, px = wire(w, h, 100), spot = { x: 0.2, y: 0.5, r: 6 / 300, path: [0, 0, 0.2, 0, 0.4, 0, 0.6, 0], sx: 0.2, sy: 0.7, feather: 30 };
  const row = (p, x) => p[(100 * w + x) * 4];
  for (const mode of ['heal', 'clone']) {
    const out = applySpots(px.slice(), w, h, cleanSpots([{ ...spot, mode }]));
    for (const x of [60, 90, 150, 210, 240]) assert.ok(row(out, x) > 140, `${mode}: the wire is gone at ${x} (${row(out, x)})`);
    for (const x of [20, 40, 262, 290]) assert.equal(row(out, x), 30, `${mode}: and still there at ${x}, beyond the stroke`);
    let far = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (Math.abs(y - 100) > 9 && out[(y * w + x) * 4] !== px[(y * w + x) * 4]) far++;
    assert.equal(far, 0, 'nothing away from the stroke changes');
  }
  const bent = applySpots(px.slice(), w, h, cleanSpots([{ x: 0.5, y: 0.2, r: 6 / 300, path: [0, 0, 0, 0.3, 0.2, 0.3], sx: 0.5, sy: 0.45, mode: 'clone', feather: 0 }]));
  assert.deepEqual([row(bent, 150), row(bent, 190), row(bent, 120)], [150, 150, 30], 'a stroke with a corner covers what both its legs cross');
  const off = applySpots(px.slice(), w, h, cleanSpots([{ x: 0.9, y: 0.5, r: 0.03, path: [0, 0, 0.1, 0], sx: 0.9, sy: 0.9 }]));
  assert.ok(row(off, 280) > 140, 'a stroke at the edge of the photo works too');
});
test('healPiece: a stroke bends the copy to what surrounds it (修复), or copies it as it is (仿制)', () => {
  const pw = 80, ph = 30, dst = flat(pw, ph, [100, 100, 100]), src = flat(pw, ph, [180, 180, 180]), o = { R: 6, pts: [15, 15, 40, 15, 65, 15], feather: 0, opacity: 100 };
  const heal = healPiece(dst.slice(), src, pw, ph, { ...o, mode: 'heal' }), clone = healPiece(dst.slice(), src, pw, ph, { ...o, mode: 'clone' });
  const mid = (p, x, y) => p[(y * pw + x) * 4];
  assert.deepEqual([mid(clone, 40, 15), mid(clone, 20, 12), mid(clone, 40, 24), mid(clone, 5, 15)], [180, 180, 100, 100]);
  assert.ok(Math.abs(mid(heal, 40, 15) - 100) <= 1 && Math.abs(mid(heal, 20, 12) - 100) <= 1, 'a brighter source is brought down to its new surroundings');
  const half = healPiece(dst.slice(), src, pw, ph, { ...o, mode: 'clone', opacity: 50 });
  assert.equal(mid(half, 40, 15), 140);
});
test('findSource for a stroke: beside it, in the photo, not on the stroke itself, where it looks alike', () => {
  const w = 240, h = 160, px = wire(w, h, 60);
  for (let y = 110; y < h; y++) for (let x = 0; x < w; x++) px.set([60, 120, 40], (y * w + x) * 4); // grass below
  const path = [0, 0, 0.25, 0, 0.5, 0], r = 5 / 240, s = findSource(px, w, h, 0.25, 60 / 160, r, path), dy = (s.sy - 60 / 160) * h, dx = (s.sx - 0.25) * w;
  assert.ok(Math.abs(dy) >= 9.5 || Math.abs(dx) >= 120 + 9.5, `the source is off the stroke (${dx.toFixed(1)}, ${dy.toFixed(1)})`);
  assert.ok(s.sx * w - 5 >= 0 && s.sx * w + 120 + 5 <= w && s.sy * h - 5 >= 0 && s.sy * h + 5 <= h, 'the whole source lies in the photo');
  assert.ok(s.sy * h + 5 < 110 && Math.abs(s.sy * h - 60) > 6, `it copies sky, not grass and not the wire (${(s.sy * h).toFixed(1)})`);
  const out = applySpots(px.slice(), w, h, cleanSpots([{ x: 0.25, y: 60 / 160, r, path, ...s }]));
  assert.ok(out[(60 * w + 100) * 4] > 140 && out[(60 * w + 100) * 4 + 2] > 180, 'and mends the wire with it');
  const round = findSource(px, w, h, 0.5, 0.2, r);
  assert.ok(Math.hypot((round.sx - 0.5) * w, (round.sy - 0.2) * h) >= 2 * 5, 'a round spot as before');
});

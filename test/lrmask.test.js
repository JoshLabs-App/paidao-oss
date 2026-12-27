// 蒙版 (core/lrmask.js), 移除 (core/lrheal.js), where a finished pixel lies in the photo
// (core/lrgeom.js cropMatrix), and how the edit model carries them (core/lredit.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_MASKS, MASK_TYPES, LOCAL_PANELS, LOCAL_KEYS, MASK_GLSL, cleanMasks, newMask, maskWith, maskValue, maskEdited, maskAlpha, atlasSize, maskPlan, maskTextureKey, maskTexture, localAdjust, applyMasks,
  SUBJECT_MIN, packAlpha, unpackAlpha, subjectShape,
} from '../core/lrmask.js';
import { MAX_SPOTS, cleanSpots, newSpot, spotWith, sizeToRadius, radiusToSize, healPatch, cutPatch, patchSide, applySpots, findSource } from '../core/lrheal.js';
import { DEFAULT_CROP, normCrop, cropTransform, cropMatrix, applyAffine, invertAffine } from '../core/lrgeom.js';
import { newEdit, editKey, sameEdit, isEdited, groupEdited, resetGroup, resetAdjustments, GROUPS, COPY_DEFAULT, copySettings, pasteSettings, applyPreset, matchingPreset, withValue } from '../core/lredit.js';
import { renderEdit } from '../core/lrextra.js';

const ID = [1, 0, 0, 1, 0, 0]; // the finished picture is the whole photo
const flat = (w, h, rgb) => { const px = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) px.set([...rgb, 255], i * 4); return px; };
const at = (px, w, x, y) => [...px.subarray((y * w + x) * 4, (y * w + x) * 4 + 3)];
const mask = (type, g, v = { LocalExposure2012: 1 }, o = {}) => cleanMasks([{ type, g, v, ...o }])[0];

// ---------- the model ----------
test('masks are tidied: defaults, limits, unknown sliders dropped, clean ones pass through', () => {
  const [m] = cleanMasks([{ type: 'radial', g: { rx: 99, feather: 500 }, v: { LocalExposure2012: 9, LocalContrast2012: 0, Nonsense: 5 }, amount: 250 }]);
  assert.deepEqual([m.id, m.type, m.on, m.invert, m.amount], ['m1', 'radial', true, false, 100]);
  assert.deepEqual(m.v, { LocalExposure2012: 4 }, 'clamped to the slider; zero and unknown values leave no trace');
  assert.deepEqual([m.g.cx, m.g.cy, m.g.rx, m.g.feather], [0.5, 0.5, 3, 100]);
  assert.equal(cleanMasks([m])[0], m, 'a clean mask is not made again');
  assert.equal(cleanMasks([{ type: 'nope' }])[0].type, 'brush', 'an unknown type is a brush');
  assert.equal(cleanMasks(Array.from({ length: 20 }, () => ({ type: 'lum' }))).length, MAX_MASKS);
  assert.deepEqual(cleanMasks([{ id: 'a', type: 'lum' }, { id: 'a', type: 'lum' }, null, 7]).map((x) => x.id), ['a'], 'one mask an id');
  assert.deepEqual([cleanMasks(), cleanMasks(null), cleanMasks('x')], [[], [], []]);
  const lum = mask('lum', { lo: 80, hi: 20 });
  assert.deepEqual([lum.g.lo, lum.g.hi], [20, 80], 'the range is kept in order');
  for (const t of MASK_TYPES) assert.equal(newMask(t.id, []).type, t.id);
  assert.equal(LOCAL_KEYS.length, LOCAL_PANELS.flatMap((p) => p.sliders).length);
});

test('newMask numbers itself, maskWith merges shape and sliders and leaves its input alone', () => {
  const a = newMask('linear', []), b = newMask('radial', [a]), c = newMask('brush', [b]);
  assert.deepEqual([a.id, b.id, c.id, b.name, newMask('lum', [a, c]).id], ['m1', 'm2', 'm3', '径向渐变 2', 'm4'], 'never an id that is in use');
  const d = maskWith(b, { g: { feather: 10 }, v: { LocalSaturation: -30 } }), e = maskWith(d, { v: { LocalSaturation: 0, LocalDehaze: 20 } });
  assert.deepEqual([b.g.feather, d.g.feather, d.g.cx, maskValue(d, 'LocalSaturation'), maskValue(b, 'LocalSaturation')], [50, 10, 0.5, -30, 0]);
  assert.deepEqual(e.v, { LocalDehaze: 20 }, 'a slider set back to 0 is gone');
  assert.equal(maskWith(d, { amount: 40 }).g, d.g, 'a change that is not about the shape keeps the shape as it is');
  assert.deepEqual([maskEdited(b), maskEdited(d), maskEdited(maskWith(d, { on: false })), maskEdited(maskWith(d, { amount: 0 }))], [false, true, false, false]);
});

// ---------- shapes ----------
test('the shapes: linear fades from its first point to its second, radial is full inside, range masks have none', () => {
  const lin = maskAlpha(mask('linear', { x1: 0.5, y1: 0.2, x2: 0.5, y2: 0.8 }), 400, 400), a = (m, x, y) => m.data[Math.floor(y * m.h) * m.w + Math.floor(x * m.w)];
  assert.deepEqual([lin.w, lin.h], [400, 400]);
  assert.deepEqual([a(lin, 0.5, 0.05), a(lin, 0.1, 0.19), a(lin, 0.5, 0.95)], [255, 255, 0], 'full before the first point, nothing past the second');
  assert.ok(Math.abs(a(lin, 0.3, 0.5) - 128) <= 3 && a(lin, 0.5, 0.35) > a(lin, 0.5, 0.65), 'half way in the middle, falling all the way');
  const rad = maskAlpha(mask('radial', { cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.4, feather: 0 }), 400, 400);
  assert.deepEqual([a(rad, 0.5, 0.5), a(rad, 0.68, 0.5), a(rad, 0.72, 0.5), a(rad, 0.5, 0.88), a(rad, 0.5, 0.92)], [255, 255, 0, 255, 0], 'an ellipse with a hard rim');
  const soft = maskAlpha(mask('radial', { cx: 0.5, cy: 0.5, rx: 0.4, ry: 0.4, feather: 100 }), 400, 400);
  assert.ok(a(soft, 0.5, 0.5) === 255 && a(soft, 0.7, 0.5) > 60 && a(soft, 0.7, 0.5) < 200 && a(soft, 0.95, 0.5) === 0, 'feathered');
  for (const type of ['lum', 'color']) assert.equal(maskAlpha(mask(type, {}), 400, 400).data, null);
  assert.deepEqual(atlasSize(4000, 3000), { w: 640, h: 480 });
  const m = mask('radial', {});
  assert.equal(maskAlpha(m, 800, 600), maskAlpha(m, 800, 600), 'a shape is drawn once');
});

test('the brush paints, erases, and painting one more stroke gives the same as painting all of them again', () => {
  const s1 = { r: 0.05, feather: 0, pts: [0.2, 0.5, 0.8, 0.5] }, s2 = { r: 0.05, feather: 0, erase: true, pts: [0.5, 0.3, 0.5, 0.7] }, s3 = { r: 0.03, feather: 50, flow: 50, pts: [0.5, 0.5] };
  const a = (m, x, y) => m.data[Math.floor(y * m.h) * m.w + Math.floor(x * m.w)];
  const one = mask('brush', { strokes: [s1] }), two = maskWith(one, { g: { strokes: [...one.g.strokes, s2] } }), three = maskWith(two, { g: { strokes: [...two.g.strokes, s3] } });
  const A1 = maskAlpha(one, 400, 400), A2 = maskAlpha(two, 400, 400), A3 = maskAlpha(three, 400, 400);
  assert.deepEqual([a(A1, 0.5, 0.5), a(A1, 0.3, 0.5), a(A1, 0.5, 0.6), a(A1, 0.1, 0.5)], [255, 255, 0, 0], 'a line as wide as the brush');
  assert.deepEqual([a(A2, 0.5, 0.5), a(A2, 0.3, 0.5)], [0, 255], 'erased where the second stroke crossed');
  assert.ok(a(A3, 0.5, 0.5) > 100 && a(A3, 0.5, 0.5) < 140, `half flow lays on half: ${a(A3, 0.5, 0.5)}`);
  const again = maskAlpha(mask('brush', { strokes: [s1, s2, s3] }), 400, 400); // from nothing, in one go
  assert.deepEqual([...A3.data], [...again.data]);
  assert.equal(two.g.strokes[0], one.g.strokes[0], 'finished strokes are kept as they are');
  assert.equal(mask('brush', { strokes: [{ pts: [0.5] }, { r: 9, pts: [0.1, 0.1] }] }).g.strokes.length, 1, 'a stroke needs a point');
});

// ---------- drawing ----------
test('a mask changes only where it is; hidden, emptied or zero-amount masks change nothing', () => {
  const w = 60, h = 40, src = flat(w, h, [100, 110, 120]);
  const run = (masks) => applyMasks(src.slice(), w, h, masks, ID, 600, 400);
  const rad = mask('radial', { cx: 0.25, cy: 0.5, rx: 0.15, ry: 0.2, feather: 0 });
  const out = run([rad]);
  assert.ok(at(out, w, 15, 20)[0] > 130 && at(out, w, 15, 20)[1] > at(out, w, 15, 20)[0], 'brighter inside, hue kept');
  assert.deepEqual(at(out, w, 45, 20), [100, 110, 120], 'untouched outside');
  const inv = run([maskWith(rad, { invert: true })]);
  assert.deepEqual([at(inv, w, 15, 20), at(inv, w, 45, 20)[0] > 130], [[100, 110, 120], true], '反相');
  for (const m of [maskWith(rad, { on: false }), maskWith(rad, { amount: 0 }), maskWith(rad, { v: { LocalExposure2012: 0 } })]) assert.deepEqual([...run([m])], [...src]);
  assert.deepEqual([...run([])], [...src]);
  const half = maskWith(rad, { v: { LocalExposure2012: 0.5 } });
  assert.deepEqual(at(run([half, maskWith(half, { id: 'm9' })]), w, 15, 20), at(out, w, 15, 20), 'masks that overlap add up');
  assert.deepEqual(at(run([maskWith(rad, { amount: 50 })]), w, 15, 20), at(run([half]), w, 15, 20), '数量 scales the sliders');
});

test('range masks pick by brightness and by colour', () => {
  const w = 4, h = 1, src = new Uint8ClampedArray([20, 20, 20, 255, 128, 128, 128, 255, 240, 240, 240, 255, 60, 110, 200, 255]);
  const run = (m) => applyMasks(src.slice(), w, h, [m], ID, 400, 100);
  const bright = run(mask('lum', { lo: 80, hi: 100, soft: 10 }, { LocalExposure2012: -1 }));
  assert.deepEqual([at(bright, w, 0, 0), at(bright, w, 1, 0), at(bright, w, 3, 0)], [[20, 20, 20], [128, 128, 128], [60, 110, 200]], 'only the bright pixel');
  assert.ok(at(bright, w, 2, 0)[0] < 200);
  const all = run(mask('lum', { lo: 0, hi: 100 }, { LocalExposure2012: -1 }));
  for (let x = 0; x < 4; x++) assert.ok(at(all, w, x, 0)[1] < at(src, w, x, 0)[1], 'the whole range is every pixel');
  const blue = run(mask('color', { rgb: [60, 110, 200], tol: 40 }, { LocalSaturation: -100 }));
  assert.deepEqual([at(blue, w, 0, 0), at(blue, w, 1, 0), at(blue, w, 2, 0)], [[20, 20, 20], [128, 128, 128], [240, 240, 240]], 'greys are not blue');
  const b = at(blue, w, 3, 0);
  assert.ok(b[0] === b[1] && b[1] === b[2], `the blue pixel lost its colour: ${b}`);
});

test('the sliders of a mask keep the tone scale in order and stay inside 0..1', () => {
  const ramp = (p) => Array.from({ length: 101 }, (_, i) => { const c = [i / 100, i / 100, i / 100]; localAdjust(c, p, 0.5); return c[0]; });
  const P = (o) => { const p = new Float32Array(16); for (const [k, v] of Object.entries(o)) p[LOCAL_KEYS.indexOf(k)] = k === 'LocalExposure2012' ? v : v / 100; return p; };
  for (const o of [{ LocalHighlights2012: -100 }, { LocalHighlights2012: 100 }, { LocalShadows2012: -100 }, { LocalShadows2012: 100 }, { LocalWhites2012: -100 }, { LocalBlacks2012: 100 }, { LocalContrast2012: 100 }, { LocalContrast2012: -100 }, { LocalExposure2012: 2 }, { LocalExposure2012: -3 }, { LocalDehaze: 100 }, { LocalDehaze: -100 },
    { LocalExposure2012: 4, LocalWhites2012: 100, LocalHighlights2012: 100, LocalContrast2012: 100 }]) {
    const r = ramp(P(o));
    for (let i = 0; i <= 100; i++) assert.ok(r[i] >= 0 && r[i] <= 1 && (i === 0 || r[i] >= r[i - 1] - 1e-9), `${JSON.stringify(o)} at ${i}: ${r[i - 1]} → ${r[i]}`);
  }
  const up = ramp(P({ LocalShadows2012: 100 })), down = ramp(P({ LocalHighlights2012: -100 }));
  assert.ok(up[15] > 0.25 && Math.abs(up[90] - 0.9) < 0.01 && down[90] < 0.8 && Math.abs(down[15] - 0.15) < 0.01, '阴影 moves the dark end, 高光 the bright end');
  const c = [0.6, 0.4, 0.2]; localAdjust(c, P({ LocalSaturation: -100 }), 0.5);
  assert.ok(Math.abs(c[0] - c[1]) < 1e-9 && Math.abs(c[1] - c[2]) < 1e-9);
  const warm = [0.5, 0.5, 0.5]; localAdjust(warm, P({ LocalTemperature: 100 }), 0.5);
  assert.ok(warm[0] > 0.5 && warm[2] < 0.5, '色温 up is warmer');
  const hi = [0.5, 0.5, 0.5], lo = [0.5, 0.5, 0.5]; localAdjust(hi, P({ LocalClarity2012: 100 }), 0.3); localAdjust(lo, P({ LocalClarity2012: 100 }), 0.7);
  assert.ok(hi[0] > 0.5 && lo[0] < 0.5, '清晰度 pushes a pixel away from the brightness around it');
});

test('what the live view is given: numbers in slider order, shape pictures that are remade only when a shape changes', () => {
  const a = mask('radial', {}, { LocalExposure2012: 2, LocalContrast2012: 40 }, { amount: 50 }), b = mask('lum', { lo: 10, hi: 90, soft: 20 }, { LocalDehaze: -20 }, { id: 'b', invert: true });
  const plan = maskPlan([a, maskWith(a, { id: 'off', on: false }), b]);
  assert.deepEqual([plan.n, plan.list.map((m) => m.id), plan.any, plan.base], [2, ['m1', 'b'], true, false]);
  assert.deepEqual([plan.v[0], +plan.v[1].toFixed(4), +plan.v[16 + 10].toFixed(4)], [1, 0.2, -0.2], '曝光度 in stops, the rest as fractions, both scaled by 数量');
  assert.deepEqual([...plan.r.slice(0, 2), ...plan.r.slice(8, 13)].map((x) => +x.toFixed(4)), [0, 0, 1, 1, 0.1, 0.9, 0.1]);
  assert.equal(maskPlan([maskWith(a, { v: { LocalClarity2012: 10 } })]).base, true);
  assert.deepEqual([maskPlan([]), maskPlan(null), maskPlan([maskWith(a, { on: false })])], [null, null, null]);
  const key = maskTextureKey(plan, 0);
  assert.equal(maskTextureKey(maskPlan([maskWith(a, { v: { LocalExposure2012: -1 }, amount: 80 }), b]), 0), key, 'sliders do not touch the shapes');
  assert.notEqual(maskTextureKey(maskPlan([maskWith(a, { g: { cx: 0.6 } }), b]), 0), key);
  assert.equal(maskTextureKey(plan, 1), '');
  const t = maskTexture(plan, 0, 800, 600), mid = (300 * 640 + 320) * 4 * (480 / 600) | 0;
  assert.deepEqual([t.w, t.h, t.data.length, t.data[(240 * 640 + 320) * 4], t.data[1], t.data[2], t.data[3]], [640, 480, 640 * 480 * 4, 255, 0, 0, 255], 'two channels a mask: a shape in its first, a range alone is everywhere in its second');
  assert.equal(t.data[0], 0, 'the ring does not reach the corner');
  assert.ok(mid > 0 && MASK_GLSL.includes(`u_mk_v[${MAX_MASKS * 4}]`) && MASK_GLSL.includes(`u_mk_r[${MAX_MASKS * 2}]`));
});

// ---------- where a finished pixel lies in the photo ----------
test('cropMatrix: whole photo, quarter turns, flip, a straightened crop, and back again', () => {
  const close = (a, b, msg) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-6, `${msg}: ${a} vs ${b}`));
  close(cropMatrix(DEFAULT_CROP, 4000, 3000), ID, 'no crop');
  const r1 = cropMatrix(normCrop({ rot: 1 }), 4000, 3000);
  close(applyAffine(r1, 0, 0), [0, 1], 'turned right: the top left shows the photo\'s bottom left');
  close(applyAffine(r1, 1, 0), [0, 0], 'turned right: top right');
  close(applyAffine(cropMatrix(normCrop({ flipH: true }), 4000, 3000), 0.2, 0.3), [0.8, 0.3], 'mirrored');
  close(applyAffine(cropMatrix(normCrop({ rot: 2 }), 4000, 3000), 0.2, 0.3), [0.8, 0.7], 'upside down');
  const c = normCrop({ cx: 0.4, cy: 0.6, w: 0.5, h: 0.4, angle: 12, rot: 1, flipH: true }), m = cropMatrix(c, 4000, 3000, 2048), t = cropTransform(c, 4000, 3000, 2048);
  close(applyAffine(invertAffine(m), ...applyAffine(m, 0.3, 0.7)), [0.3, 0.7], 'there and back');
  // the canvas matrix and the fractions matrix say the same thing
  const [u, v] = applyAffine(m, 0.3, 0.7), [x, y] = applyAffine(t.m, u * 4000, v * 3000);
  close([x / t.w, y / t.h], [0.3, 0.7], 'cropTransform agrees');
  const plain = normCrop({ cx: 0.4, cy: 0.6, w: 0.5, h: 0.4 });
  close(applyAffine(cropMatrix(plain, 4000, 3000), 0.5, 0.5), [0.4, 0.6], 'the middle of the crop');
  close(applyAffine(cropMatrix(plain, 4000, 3000), 0, 0), [0.15, 0.4], 'its corner');
});

test('the finished photo carries the masks, and turning the photo does not move them', () => {
  const w = 40, h = 30, px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set([60 + x * 3, 90 + y * 4, 140, 255], (y * w + x) * 4);
  const e = newEdit({ masks: [{ type: 'radial', g: { cx: 0.25, cy: 0.3, rx: 0.15, ry: 0.2 }, v: { LocalExposure2012: 1.5 } }] });
  const up = renderEdit(px.slice(), w, h, e, { photo: [w, h] }), none = renderEdit(px.slice(), w, h, e), plain = renderEdit(px.slice(), w, h, newEdit(), { photo: [w, h] });
  assert.deepEqual([...none], [...plain], 'without the photo\'s size the masks are left out');
  assert.ok(at(up, w, 10, 9)[0] > at(plain, w, 10, 9)[0] + 20 && at(up, w, 32, 22).join() === at(plain, w, 32, 22).join());
  // the same photo turned right by hand: pixel (x, y) of the turned picture is photo pixel (y, h - 1 - x)
  const tw = h, th = w, turned = new Uint8ClampedArray(tw * th * 4);
  for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) turned.set(px.subarray(((h - 1 - x) * w + y) * 4, ((h - 1 - x) * w + y) * 4 + 4), (y * tw + x) * 4);
  const et = newEdit({ ...e, crop: { rot: 1 } }), out = renderEdit(turned, tw, th, et, { photo: [w, h] });
  for (const [x, y] of [[10, 9], [32, 22], [5, 5], [14, 12], [20, 8]]) assert.deepEqual(at(out, tw, h - 1 - y, x), at(up, w, x, y), `photo pixel ${x},${y}`);
});

// ---------- 选择主体 ----------
const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
/** What a person-finding model gives for one person: sure inside a box (fractions of the picture), unsure elsewhere. */
const person = (w, h, x0, y0, x1, y1, sure = 0.97) => {
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = x >= x0 * w && x < x1 * w && y >= y0 * h && y < y1 * h ? sure : 0.02;
  return { w, h, data };
};

test('选择主体: a small picture packs into short text and comes back as it was', () => {
  const w = 640, h = 480, d = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[y * w + x] = Math.round(255 * Math.min(1, Math.max(0, (1 - Math.hypot((x - 320) / 150, (y - 240) / 200)) * 20))); // an ellipse with a soft rim
  const g = packAlpha(d, w, h);
  assert.deepEqual([g.w, g.h, typeof g.rle, Object.keys(g).length], [w, h, 'string', 3]);
  assert.ok(g.rle.length < 20000, `640 × 480 pixels are kept in ${g.rle.length} characters`);
  assert.ok(sameBytes(unpackAlpha(g), d), 'nothing is lost');
  assert.ok(sameBytes(unpackAlpha(JSON.parse(JSON.stringify(g))), d), 'it is plain text: saved and read again, the same picture');
  const none = packAlpha(new Uint8Array(w * h), w, h), all = packAlpha(new Uint8Array(w * h).fill(255), w, h);
  assert.ok(none.rle.length <= 8 && all.rle.length <= 8, 'an empty or a full picture is a few characters');
  assert.ok(unpackAlpha(none).every((v) => v === 0) && unpackAlpha(all).every((v) => v === 255));
  const runs = new Uint8Array(127 + 128 + 16383 + 16384 + 2); // run lengths on both sides of where one more byte is needed
  runs.fill(255, 0, 127); runs.fill(255, 255, 255 + 16383); runs[runs.length - 2] = 7; runs[runs.length - 1] = 255;
  assert.ok(sameBytes(unpackAlpha(packAlpha(runs, runs.length, 1)), runs));
  // text that is damaged, cut short or meant for a larger picture: no error, never more than w × h pixels
  assert.ok(unpackAlpha({ w: 4, h: 4, rle: '*not base64*' }).every((v) => v === 0));
  assert.equal(unpackAlpha({ w: 4, h: 4, rle: '' }).length, 16);
  const cut = unpackAlpha({ w, h, rle: g.rle.slice(0, 400) });
  assert.ok(cut.length === w * h && cut[cut.length - 1] === 0 && cut.some((v) => v > 0));
  assert.equal(unpackAlpha({ w: 10, h: 10, rle: all.rle }).length, 100);
});

test('选择主体: the people a model found become one shape; nobody, or next to nothing, gives none', () => {
  const a = (m, x, y) => m.data[Math.floor(y * m.h) * m.w + Math.floor(x * m.w)];
  const one = subjectShape([person(256, 192, 0.3, 0.2, 0.5, 0.9)], 4000, 3000);
  assert.deepEqual([one.w, one.h], [640, 480], 'kept at the size shapes are drawn in');
  const A = maskAlpha(mask('subject', one), 4000, 3000);
  assert.deepEqual([A.w, A.h, a(A, 0.4, 0.5), a(A, 0.1, 0.5), a(A, 0.4, 0.05), a(A, 0.8, 0.5)], [640, 480, 255, 0, 0, 0], 'where the model is sure is in, where it is not is out');
  const two = maskAlpha(mask('subject', subjectShape([person(256, 192, 0.1, 0.2, 0.3, 0.9), person(128, 96, 0.6, 0.3, 0.8, 0.9)], 4000, 3000)), 4000, 3000);
  assert.deepEqual([a(two, 0.2, 0.5), a(two, 0.7, 0.5), a(two, 0.45, 0.5)], [255, 255, 0], 'two people, whatever size their pictures are: both, and not what is between them');
  const speck = person(256, 192, 0.5, 0.5, 0.52, 0.53), unsure = person(256, 192, 0.3, 0.2, 0.5, 0.9, 0.2);
  assert.ok(0.02 * 0.03 < SUBJECT_MIN);
  assert.deepEqual([subjectShape([], 4000, 3000), subjectShape(null, 4000, 3000), subjectShape([speck], 4000, 3000), subjectShape([unsure], 4000, 3000)], [null, null, null, null]);
  assert.equal(subjectShape([{ w: 10, h: 10, data: new Float32Array(5) }, null, {}], 400, 300), null, 'a broken answer is skipped');
  const far = maskAlpha(mask('subject', subjectShape([speck, person(64, 48, 0.1, 0.2, 0.3, 0.9)], 4000, 3000)), 4000, 3000);
  assert.deepEqual([a(far, 0.2, 0.5), a(far, 0.51, 0.515)], [255, 255], 'someone small and far away beside someone near is still someone');
});

test('选择主体: the mask is plain data, is drawn and saved like the others, and stays on the person when the photo is turned', () => {
  assert.equal(MASK_TYPES[0].id, 'subject', 'first in the list, as in Lightroom');
  const w = 40, h = 30, g = subjectShape([person(w, h, 0.1, 0.1, 0.4, 0.5)], w, h), a = (m, x, y) => m.data[y * m.w + x];
  const made = newMask('subject', [], g);
  assert.deepEqual([made.name, made.type, made.invert, Object.isFrozen(made.g)], ['选择主体 1', 'subject', false, true]);
  const e = newEdit({ masks: [maskWith(made, { v: { LocalExposure2012: 1.5 } })] }), m = e.masks[0], again = newEdit(JSON.parse(JSON.stringify(e)));
  assert.equal(m.g, made.g, 'moving a slider does not make the shape again');
  assert.ok(sameEdit(e, again) && sameBytes(maskAlpha(again.masks[0], w, h).data, maskAlpha(m, w, h).data), 'saved and opened again: the same mask');
  assert.ok(!sameEdit(e, newEdit({ masks: [maskWith(m, { g: subjectShape([person(w, h, 0.5, 0.1, 0.9, 0.5)], w, h) })] })), 'another shape is another edit');
  const A = maskAlpha(m, w, h), plan = maskPlan(e.masks), t = maskTexture(plan, 0, w, h);
  assert.equal(maskAlpha(m, w, h), A, 'the shape is unpacked once');
  const small = maskAlpha(m, 20, 15);
  assert.deepEqual([a(A, 10, 9), a(A, 32, 22), small.w, small.h, a(small, 5, 4), a(small, 16, 11)], [255, 0, 20, 15, 255, 0], 'and fitted to the size it is asked for');
  assert.deepEqual([plan.r[0], t.data[(9 * w + 10) * 4], t.data[(22 * w + 32) * 4], t.data[1]], [0, 255, 0, 0], 'for the live view it is a shape like a brush stroke');
  assert.notEqual(maskTextureKey(maskPlan([maskWith(m, { g: packAlpha(new Uint8Array(w * h), w, h) })]), 0), maskTextureKey(plan, 0));
  const bad = cleanMasks([{ type: 'subject', g: { w: 9999, h: -3, rle: 5 } }, { id: 'x', type: 'subject' }]);
  assert.deepEqual([bad[0].g, bad[1].g], [{ w: 640, h: 1, rle: '' }, { w: 1, h: 1, rle: '' }]);
  assert.ok(maskAlpha(bad[0], 800, 600).data.every((v) => v === 0), 'a shape that cannot be read selects nothing');

  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set([60 + x * 3, 90 + y * 4, 140, 255], (y * w + x) * 4);
  const up = renderEdit(px.slice(), w, h, e, { photo: [w, h] }), plain = renderEdit(px.slice(), w, h, newEdit(), { photo: [w, h] });
  const inv = renderEdit(px.slice(), w, h, newEdit({ masks: [maskWith(m, { invert: true })] }), { photo: [w, h] });
  assert.ok(at(up, w, 10, 9)[0] > at(plain, w, 10, 9)[0] + 20 && at(up, w, 32, 22).join() === at(plain, w, 32, 22).join(), 'brighter on the person, untouched beside');
  assert.ok(at(inv, w, 10, 9).join() === at(plain, w, 10, 9).join() && at(inv, w, 32, 22)[0] > at(plain, w, 32, 22)[0] + 20, '反相: everything but the person');
  // the same photo turned right by hand: pixel (x, y) of the turned picture is photo pixel (y, h - 1 - x)
  const tw = h, th = w, turned = new Uint8ClampedArray(tw * th * 4);
  for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) turned.set(px.subarray(((h - 1 - x) * w + y) * 4, ((h - 1 - x) * w + y) * 4 + 4), (y * tw + x) * 4);
  const out = renderEdit(turned, tw, th, newEdit({ ...e, crop: { rot: 1 } }), { photo: [w, h] });
  for (const [x, y] of [[10, 9], [32, 22], [5, 5], [14, 12], [20, 8]]) assert.deepEqual(at(out, tw, h - 1 - y, x), at(up, w, x, y), `photo pixel ${x},${y}`);
  // cropped to its right half, the person (on the left) is out of the picture: nothing changes
  const half = renderEdit(px.slice(), w, h, newEdit({ ...e, crop: { cx: 0.75, cy: 0.5, w: 0.5, h: 1 } }), { photo: [w, h] }), halfPlain = renderEdit(px.slice(), w, h, newEdit({ crop: { cx: 0.75, cy: 0.5, w: 0.5, h: 1 } }), { photo: [w, h] });
  assert.deepEqual([...half], [...halfPlain], 'the mask belongs to the photo, not to the crop');
});

// ---------- 移除 ----------
test('spots are tidied, and the size slider goes there and back', () => {
  const [s] = cleanSpots([{ x: 2, y: -1, r: 9, feather: 300, opacity: 0, mode: 'x' }]);
  assert.deepEqual([s.id, s.x, s.y, s.r, s.feather, s.opacity, s.mode], ['s1', 1, 0, 0.15, 100, 1, 'heal']);
  assert.equal(cleanSpots([s])[0], s);
  assert.equal(cleanSpots(Array.from({ length: 99 }, () => ({}))).length, MAX_SPOTS);
  assert.deepEqual([cleanSpots(), cleanSpots(null)], [[], []]);
  const a = newSpot([], { x: 0.3, y: 0.4, mode: 'clone' }), b = newSpot([a], { x: 0.5, y: 0.5 }), c = spotWith(b, { sx: 0.9, opacity: 60 });
  assert.deepEqual([a.id, a.mode, b.id, c.id, c.sx, c.opacity, b.opacity], ['s1', 'clone', 's2', 's2', 0.9, 60, 100]);
  for (const size of [1, 20, 37, 64, 100]) assert.equal(radiusToSize(sizeToRadius(size)), size);
  assert.ok(sizeToRadius(1) < sizeToRadius(50) && sizeToRadius(50) < sizeToRadius(100) && sizeToRadius(100) <= 0.15 + 1e-9);
});

test('修复 takes the texture from the source and the colour from around the spot; 仿制 copies', () => {
  // a sky that gets brighter to the right, with a dark blob at (100, 100)
  const w = 400, h = 300, px = new Uint8ClampedArray(w * h * 4), sky = (x, y) => 80 + x * 0.3 + ((x * 7 + y * 13) % 5);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const blob = Math.hypot(x - 100, y - 100) < 10, v = blob ? 20 : sky(x, y); px.set([v, v + 10, v + 60, 255], (y * w + x) * 4); }
  const spot = { x: 100 / w, y: 100 / h, r: 14 / 400, sx: 0.7, sy: 0.6, feather: 50 };
  const heal = applySpots(px.slice(), w, h, cleanSpots([spot])), clone = applySpots(px.slice(), w, h, cleanSpots([{ ...spot, mode: 'clone' }]));
  const want = sky(100, 100);
  assert.ok(Math.abs(at(heal, w, 100, 100)[0] - want) <= 4 && Math.abs(at(heal, w, 100, 100)[2] - want - 60) <= 4, `mended to the sky around it: ${at(heal, w, 100, 100)} vs ${want}`);
  assert.ok(Math.abs(at(clone, w, 100, 100)[0] - sky(280, 180)) <= 3, `copied as it is: ${at(clone, w, 100, 100)}`);
  for (const out of [heal, clone]) {
    assert.deepEqual(at(out, w, 100, 120), at(px, w, 100, 120), 'nothing outside the ring');
    assert.deepEqual(at(out, w, 280, 180), at(px, w, 280, 180), 'the source is left alone');
  }
  const halfway = applySpots(px.slice(), w, h, cleanSpots([{ ...spot, mode: 'clone', opacity: 50, feather: 0 }]));
  assert.ok(Math.abs(at(halfway, w, 100, 100)[0] - (20 + sky(280, 180)) / 2) <= 2, '不透明度');
  // a later spot may copy from where an earlier one has mended
  const two = applySpots(px.slice(), w, h, cleanSpots([{ ...spot }, { id: 'b', x: 0.75, y: 0.3, r: 14 / 400, sx: 100 / w, sy: 100 / h, mode: 'clone', feather: 0 }]));
  assert.ok(at(two, w, 300, 90)[0] > 90, `copied the mended sky, not the blob: ${at(two, w, 300, 90)}`);
  // at the edge of the photo nothing is read or written outside it
  const edge = applySpots(px.slice(), w, h, cleanSpots([{ x: 0, y: 0, r: 0.05, sx: 1, sy: 1 }, { id: 'c', x: 1, y: 1, r: 0.05, sx: 0.5, sy: 0.5 }]));
  assert.equal(edge.length, px.length);
  const n = patchSide(14), dst = cutPatch(px, w, h, 0, 0, n);
  assert.deepEqual([n % 2, dst[3], dst[(((n - 1) / 2) * n + (n - 1) / 2) * 4 + 3]], [1, 0, 255], 'outside the photo a patch has no alpha');
  const same = dst.slice();
  healPatch(dst, new Uint8ClampedArray(n * n * 4), n, { R: 14, feather: 50, opacity: 100, mode: 'heal' });
  assert.deepEqual([...dst], [...same], 'a source that lies outside the photo mends nothing');
});

test('findSource picks a place nearby, in the photo, that does not overlap the spot and looks like its surroundings', () => {
  const w = 200, h = 150, px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set(x < 100 ? [200, 180, 160, 255] : [40, 60, 90, 255], (y * w + x) * 4); // skin on the left, something dark on the right
  const r = 0.04, R = r * 200;
  for (const [x, y] of [[0.4, 0.5], [0.25, 0.3], [0.05, 0.05], [0.45, 0.95]]) {
    const s = findSource(px, w, h, x, y, r), d = Math.hypot((s.sx - x) * w, (s.sy - y) * h);
    assert.ok(s.sx >= 0 && s.sx <= 1 && s.sy >= 0 && s.sy <= 1 && d >= 2 * R - 1, `${x},${y} → ${s.sx},${s.sy}`);
    assert.ok(s.sx * w + R < 100, `stays on the skin: ${s.sx}`);
  }
  const tiny = findSource(flat(8, 8, [9, 9, 9]), 8, 8, 0.5, 0.5, 0.15);
  assert.ok(Number.isFinite(tiny.sx) && Number.isFinite(tiny.sy), 'no room around the spot: still an answer');
});

// ---------- in the edit ----------
test('an edit carries masks and spots: groups, 复位, copy and paste, presets', () => {
  const plain = newEdit({ s: { Exposure2012: 1 } });
  const e = newEdit({ ...plain, masks: [{ type: 'radial', v: { LocalExposure2012: 1 } }], spots: [{ x: 0.3, y: 0.3 }] });
  assert.deepEqual(JSON.parse(editKey(plain)).length, 5, 'an edit without masks reads as it always did');
  assert.ok(!sameEdit(e, plain) && sameEdit(e, newEdit(JSON.parse(JSON.stringify(e)))), 'saved and opened again: the same edit');
  assert.ok(!sameEdit(e, newEdit({ ...e, masks: [maskWith(e.masks[0], { amount: 90 })] })) && !sameEdit(e, newEdit({ ...e, spots: [spotWith(e.spots[0], { sx: 0.9 })] })));
  assert.equal(newEdit(e).masks[0], e.masks[0], 'clean masks are not made again');
  assert.deepEqual(withValue(e, 'Contrast2012', 10).masks, e.masks);
  assert.deepEqual([isEdited(newEdit({ masks: [{ type: 'lum' }] })), groupEdited(e, 'masks'), groupEdited(e, 'heal'), groupEdited(plain, 'masks'), groupEdited(plain, 'heal')], [true, true, true, false, false]);
  const noMasks = resetGroup(e, 'masks'), noSpots = resetGroup(e, 'heal'), adj = resetAdjustments(e);
  assert.deepEqual([noMasks.masks.length, noMasks.spots.length, noSpots.masks.length, noSpots.spots.length, adj.masks.length, adj.spots.length], [0, 1, 1, 0, 0, 0]);
  assert.ok(GROUPS.some((g) => g.id === 'masks') && GROUPS.some((g) => g.id === 'heal') && !COPY_DEFAULT.includes('masks') && !COPY_DEFAULT.includes('heal'));
  const byDefault = pasteSettings(newEdit(), copySettings(e)), withMasks = pasteSettings(newEdit(), JSON.parse(JSON.stringify(copySettings(e, ['masks', 'heal']))));
  assert.deepEqual([byDefault.masks.length, byDefault.spots.length, byDefault.s], [0, 0, { Exposure2012: 1 }], 'masks and spots belong to one photo: not copied unless asked');
  assert.deepEqual([withMasks.masks, withMasks.spots, withMasks.s], [e.masks, e.spots, {}]);
  assert.deepEqual(pasteSettings(e, copySettings(plain)).masks, e.masks, 'pasting sliders leaves the masks of the photo');
  const preset = { settings: { Contrast2012: 30 } }, on = applyPreset(e, preset);
  assert.deepEqual([on.masks, on.spots, on.s], [e.masks, e.spots, { Contrast2012: 30 }], 'a preset keeps them');
  assert.equal(matchingPreset(on, [{ id: 'p', ...preset }]), 'p', 'and is still recognised');
});

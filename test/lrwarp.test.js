// 几何: the photo pulled straight (core/lrwarp.js), and what the rest of an edit does about it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GEOMETRY_DEFAULTS, WARP_KEYS, UPRIGHT_MODES, cleanUpright, warpOf, warpPoint, unwarpPoint, warpUniforms, warpPixels, WARP_GLSL,
  cropShowsPhoto, biggestCrop, constrainCrop,
} from '../core/lrwarp.js';
import { DEFAULT_CROP, normCrop, cropMatrix, cropInside, withAngle, rotate90, withAspect } from '../core/lrgeom.js';
import {
  newEdit, withValue, withValues, withUpright, sameEdit, editKey, groupEdited, resetGroup, resetAdjustments, copySettings, pasteSettings, COPY_DEFAULT,
  applyPreset, matchingPreset, toXmp, frameOf, PANELS, EDIT_DEFAULTS, valueOf,
} from '../core/lredit.js';
import { applyMasks, cleanMasks, MASK_GLSL } from '../core/lrmask.js';
import { renderEdit } from '../core/lrextra.js';

const W = 400, H = 300;
const geo = (s, up) => warpOf({ s, up }, W, H);
const near = (a, b, e = 1e-6) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= e);
const px = (wp, x, y) => { const [u, v] = warpPoint(wp, x / W, y / H); return [u * W, v * H]; }; // a place on the sheet → the photo, in pixels
const back = (wp, x, y) => { const [u, v] = unwarpPoint(wp, x / W, y / H); return [u * W, v * H]; };
const flat = (w, h, rgb) => { const p = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) p.set([...rgb, 255], i * 4); return p; };

test('no 几何 is no work at all; every slider has a place in the panel and in the edit', () => {
  assert.equal(warpOf(newEdit(), W, H), null);
  assert.equal(warpOf(newEdit({ s: { CropConstrainToWarp: 1, Exposure2012: 1 } }), W, H), null, '锁定裁剪 moves no pixel');
  assert.deepEqual(warpPoint(null, 0.3, 0.7), [0.3, 0.7]);
  assert.deepEqual(unwarpPoint(null, 0.3, 0.7), [0.3, 0.7]);
  const panel = PANELS.find((p) => p.id === 'geometry');
  assert.deepEqual(panel.sliders.map((s) => s.key), WARP_KEYS);
  assert.deepEqual(panel.sliders.map((s) => [s.name, s.min, s.max, s.def]), [
    ['扭曲度', -100, 100, 0], ['垂直', -100, 100, 0], ['水平', -100, 100, 0], ['旋转', -10, 10, 0], ['长宽比', -100, 100, 0], ['缩放', 50, 150, 100], ['X 轴偏移', -100, 100, 0], ['Y 轴偏移', -100, 100, 0],
  ]);
  for (const k of Object.keys(GEOMETRY_DEFAULTS)) assert.equal(EDIT_DEFAULTS[k], GEOMETRY_DEFAULTS[k], k);
  for (const k of WARP_KEYS) assert.ok(warpOf(withValue(newEdit(), k, GEOMETRY_DEFAULTS[k] + 7), W, H), `${k} moves pixels`);
  assert.deepEqual(withValue(withValue(newEdit(), 'PerspectiveScale', 120), 'PerspectiveScale', 100).s, {}, 'back at 100 leaves no trace');
});

test('the middle stays where it is; what the sheet shows comes from where the sliders say', () => {
  const mid = [W / 2, H / 2];
  for (const s of [{ PerspectiveVertical: -60 }, { PerspectiveHorizontal: 45 }, { PerspectiveRotate: 7 }, { PerspectiveAspect: -50 }, { PerspectiveScale: 130 }, { LensManualDistortionAmount: 80 }, { PerspectiveVertical: 30, PerspectiveHorizontal: -30, PerspectiveRotate: -4, LensManualDistortionAmount: -50 }]) {
    assert.ok(near(px(geo(s), ...mid), mid, 1e-6), `the middle under ${JSON.stringify(s)}`);
  }
  // 缩放 130: the sheet shows a smaller part of the photo, bigger
  assert.ok(near(px(geo({ PerspectiveScale: 130 }), 0, 0), [W / 2 - W / 2 / 1.3, H / 2 - H / 2 / 1.3], 1e-6));
  // offsets: +X moves the picture right, +Y down; 100 is half the photo
  assert.ok(near(px(geo({ PerspectiveX: 100 }), W / 2, H / 2), [0, H / 2], 1e-6));
  assert.ok(near(px(geo({ PerspectiveY: 50 }), W / 2, H / 2), [W / 2, H / 4], 1e-6));
  // 旋转 +: the picture turns clockwise, so the sheet's right middle shows what was above it
  const [rx, ry] = px(geo({ PerspectiveRotate: 10 }), W, H / 2);
  assert.ok(ry < H / 2 - 20 && rx < W, `(${rx}, ${ry})`);
  assert.ok(near([Math.hypot(rx - W / 2, ry - H / 2)], [W / 2], 1e-6), 'a turn keeps distances');
  // 长宽比 +: narrower (white at the sides); −: lower (white above and below)
  assert.ok(near(px(geo({ PerspectiveAspect: 100 }), W / 4, H / 4), [0, H / 4], 1e-6));
  assert.ok(near(px(geo({ PerspectiveAspect: -100 }), W / 4, H / 4), [W / 4, 0], 1e-6));
});

test('垂直 −: the top of the picture gets wider, as when straightening a building shot from below; 水平 likewise sideways', () => {
  const wide = (wp, y) => back(wp, W, y)[0] - back(wp, 0, y)[0]; // how wide the photo's row y is drawn
  const v = geo({ PerspectiveVertical: -100 });
  assert.ok(wide(v, 0) > W * 1.25 && wide(v, H) < W * 0.9, `${wide(v, 0).toFixed(1)} above, ${wide(v, H).toFixed(1)} below`);
  assert.ok(near([wide(v, H / 2)], [W], 1e-6), 'the middle row keeps its width');
  const up = geo({ PerspectiveVertical: 100 });
  assert.ok(near([wide(up, 0), wide(up, H)], [wide(v, H), wide(v, 0)], 1e-6), '+ is the same, upside down');
  // two lines that lean towards each other going up (a tower) come out upright at the right amount
  const lean = (wp) => { const a = back(wp, 150, 50), b = back(wp, 120, 250); return a[0] - b[0]; };
  assert.ok(lean(null) > 0 && Math.abs(lean(geo({ PerspectiveVertical: -100 }))) < Math.abs(lean(null)) && lean(geo({ PerspectiveVertical: 100 })) > lean(null));
  const high = (wp, x) => back(wp, x, H)[1] - back(wp, x, 0)[1], hz = geo({ PerspectiveHorizontal: 100 });
  assert.ok(high(hz, W) > H * 1.15 && high(hz, 0) < H * 0.92, '水平 +: the right side gets taller');
  // straight lines stay straight under the tilts
  const p = [[40, 30], [200, 110], [360, 190]].map(([x, y]) => back(geo({ PerspectiveVertical: -70, PerspectiveHorizontal: 40, PerspectiveRotate: 3 }), x, y));
  assert.ok(Math.abs((p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[1][1] - p[0][1]) * (p[2][0] - p[0][0])) < 1e-6);
});

test('扭曲度: the corners stay, the sides bow; + pulls them in (white shows), − pushes them out', () => {
  const plus = geo({ LensManualDistortionAmount: 100 }), minus = geo({ LensManualDistortionAmount: -100 });
  for (const wp of [plus, minus]) for (const c of [[0, 0], [W, 0], [0, H], [W, H]]) assert.ok(near(px(wp, ...c), c, 1e-6), 'a corner');
  assert.ok(px(plus, W / 2, 0)[1] < -5 && px(plus, 0, H / 2)[0] < -5, 'the middle of a side shows nothing of the photo: white');
  assert.ok(px(minus, W / 2, 0)[1] > 5 && px(minus, 0, H / 2)[0] > 5, 'the other way the photo runs off the sheet there');
  assert.ok(cropShowsPhoto(DEFAULT_CROP, W, H, minus) && !cropShowsPhoto(DEFAULT_CROP, W, H, plus));
});

test('there and back: unwarpPoint undoes warpPoint, with every slider at once', () => {
  const wp = geo({ LensManualDistortionAmount: -70, PerspectiveVertical: -40, PerspectiveHorizontal: 25, PerspectiveRotate: 6.5, PerspectiveAspect: 30, PerspectiveScale: 90, PerspectiveX: 12, PerspectiveY: -8 });
  for (const [u, v] of [[0.5, 0.5], [0.1, 0.2], [0.9, 0.15], [0.3, 0.95], [0.77, 0.61], [0, 0], [1, 1]]) {
    const [a, b] = warpPoint(wp, u, v), [c, d] = unwarpPoint(wp, a, b);
    assert.ok(near([c, d], [u, v], 1e-6), `(${u}, ${v}) → (${a.toFixed(4)}, ${b.toFixed(4)}) → (${c.toFixed(6)}, ${d.toFixed(6)})`);
  }
  const strong = geo({ LensManualDistortionAmount: 100 });
  for (const [u, v] of [[0.02, 0.03], [0.5, 0.01], [0.98, 0.97]]) assert.ok(near(unwarpPoint(strong, ...warpPoint(strong, u, v)), [u, v], 1e-6));
  assert.equal(geo({ PerspectiveRotate: 3 }).key, geo({ PerspectiveRotate: 3 }).key);
  assert.notEqual(geo({ PerspectiveRotate: 3 }).key, geo({ PerspectiveRotate: 3.1 }).key);
  assert.notEqual(geo({ LensManualDistortionAmount: 3 }).key, geo({ LensManualDistortionAmount: 4 }).key);
});

test('the same numbers do the same to a small copy of the photo', () => {
  const s = { LensManualDistortionAmount: 40, PerspectiveVertical: -55, PerspectiveHorizontal: 20, PerspectiveRotate: -3, PerspectiveX: 30 };
  const big = warpOf({ s }, 4000, 3000), small = warpOf({ s }, 400, 300);
  for (const [u, v] of [[0.1, 0.1], [0.9, 0.4], [0.5, 0.99]]) assert.ok(near(warpPoint(big, u, v), warpPoint(small, u, v), 1e-9));
  const tall = warpOf({ s: { PerspectiveVertical: -55 } }, 300, 400), wide = warpOf({ s: { PerspectiveVertical: -55 } }, 400, 300);
  assert.ok(Math.abs(warpPoint(tall, 0, 0)[0] - warpPoint(wide, 0, 0)[0]) > 0.01, 'a tall photo is tilted over its own height');
});

test('Upright is one more tilt, kept with the edit', () => {
  assert.deepEqual([cleanUpright(null), cleanUpright({}), cleanUpright({ mode: 'auto' }), cleanUpright({ mode: 'x', h: [1, 0, 0, 0, 1, 0, 0, 0] }), cleanUpright({ mode: 'auto', h: [1, 0, 0, 0, 1, 0, 0, NaN] })], [null, null, null, null, null]);
  const up = cleanUpright({ mode: 'vertical', h: [1, 0, 0, 0, 1, 0, 0, 0.2, 1, 'more'], lines: [[0, 0, 1, 1]] });
  assert.deepEqual(up, { mode: 'vertical', h: [1, 0, 0, 0, 1, 0, 0, 0.2] }, 'only 引导式 keeps lines');
  assert.ok(Object.isFrozen(up) && cleanUpright(up) === up);
  const guided = cleanUpright({ mode: 'guided', h: [1, 0, 0, 0, 1, 0, 0, 0], lines: [[0.1, 0.1, 0.1, 0.9], [2, -1, 0.5, 0.5], 'x', [1, 2], [0, 0, 0, 1], [0, 0, 1, 0], [0, 0, 1, 1]] });
  assert.deepEqual(guided.lines, [[0.1, 0.1, 0.1, 0.9], [1, 0, 0.5, 0.5], [0, 0, 0, 1], [0, 0, 1, 0]], 'four guides at most, inside the photo');
  assert.deepEqual(UPRIGHT_MODES.map((m) => m.id), ['guided', 'auto', 'level', 'vertical', 'full']);
  assert.equal(warpOf({ s: {}, up: guided }, W, H), null, 'a tilt of nothing is no 几何');
  const e = withUpright(newEdit(), up), same = warpOf(e, W, H), tilt = geo({ PerspectiveVertical: -100 });
  assert.ok(same && Math.sign(back(same, W, 0)[0] - back(same, 0, 0)[0] - W) === Math.sign(back(tilt, W, 0)[0] - back(tilt, 0, 0)[0] - W), 'h tilts the way 垂直 does');
  assert.ok(!sameEdit(e, newEdit()) && sameEdit(e, newEdit(JSON.parse(JSON.stringify(e)))) && newEdit(JSON.parse(JSON.stringify(e))).up.mode === 'vertical');
  assert.ok(!sameEdit(e, withUpright(e, { ...up, h: [1, 0, 0, 0, 1, 0, 0, 0.21] })) && sameEdit(withUpright(e, null), newEdit()) && !('up' in withUpright(e, null)));
  assert.equal(JSON.parse(editKey(newEdit())).length, 5, 'an edit without Upright reads as it always did');
  assert.ok(withValue(e, 'Exposure2012', 1).up === up, 'a slider keeps it');
});

test('几何 belongs to the photo: its own group, kept by presets, not copied unless asked, left out of preset files', () => {
  const up = { mode: 'auto', h: [1, 0, 0, 0, 1, 0, 0.1, 0] };
  const e = withUpright(newEdit({ s: { Exposure2012: 1, PerspectiveVertical: -30, CropConstrainToWarp: 1 } }), up);
  assert.ok(groupEdited(e, 'geometry') && !groupEdited(newEdit({ s: { Exposure2012: 1 } }), 'geometry') && groupEdited(withUpright(newEdit(), up), 'geometry'));
  const r = resetGroup(e, 'geometry');
  assert.deepEqual([r.s, 'up' in r], [{ Exposure2012: 1 }, false]);
  assert.ok(resetGroup(e, 'light').up && resetGroup(e, 'light').s.PerspectiveVertical === -30);
  assert.deepEqual([resetAdjustments(e).s, 'up' in resetAdjustments(e)], [{}, false], '复位 → 调整 straightens nothing any more');
  assert.ok(!COPY_DEFAULT.includes('geometry'));
  const other = newEdit({ s: { PerspectiveRotate: 2 } }), all = pasteSettings(other, copySettings(e)), withGeo = pasteSettings(other, JSON.parse(JSON.stringify(copySettings(e, ['geometry']))));
  assert.deepEqual([all.s, 'up' in all], [{ Exposure2012: 1, PerspectiveRotate: 2 }, false], 'by default 几何 stays as the other photo has it');
  assert.deepEqual([withGeo.s, withGeo.up.h], [{ PerspectiveVertical: -30, CropConstrainToWarp: 1 }, up.h], 'asked for, it comes whole: sliders, 锁定裁剪 and Upright');
  assert.ok(!('up' in pasteSettings(e, copySettings(other, ['geometry']))), 'and takes Upright away where the source had none');
  const preset = { id: 'p', settings: { Contrast2012: 40 } }, on = applyPreset(e, preset);
  assert.deepEqual([on.s, on.up.h], [{ Contrast2012: 40, PerspectiveVertical: -30, CropConstrainToWarp: 1 }, up.h]);
  assert.equal(matchingPreset(on, [preset]), 'p', 'the preset is still seen under the 几何');
  const xmp = toXmp(e);
  assert.ok(!/Perspective|LensManual|CropConstrain/.test(xmp) && /crs:Exposure2012="\+1\.00"/.test(xmp));
  const f = frameOf(newEdit({ ...e, crop: { w: 0.5 } }));
  assert.deepEqual([f.s, f.up.h, f.crop.w, f.profile], [{ PerspectiveVertical: -30, CropConstrainToWarp: 1 }, up.h, 0.5, 'natural']);
  assert.equal(valueOf(e, 'PerspectiveScale'), 100);
});

test('warpPixels: without 几何 it is a plain copy; with it the picture moves and white shows where there is none', () => {
  const w = 40, h = 30, src = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) src.set([x * 6, y * 8, 100, 255], (y * w + x) * 4);
  const whole = cropMatrix(DEFAULT_CROP, w, h);
  assert.deepEqual([...warpPixels(src, w, h, w, h, whole, null)], [...src]);
  const at = (p, x, y) => [...p.slice((y * w + x) * 4, (y * w + x) * 4 + 4)];
  const moved = warpPixels(src, w, h, w, h, whole, warpOf({ s: { PerspectiveX: 50 } }, w, h)); // the picture 10 pixels to the right
  assert.deepEqual([at(moved, 25, 12), at(moved, 10, 12), at(moved, 4, 12), at(moved, 39, 29)], [at(src, 15, 12), at(src, 0, 12), [255, 255, 255, 255], at(src, 29, 29)]);
  const small = warpPixels(src, w, h, w, h, whole, warpOf({ s: { PerspectiveScale: 50 } }, w, h));
  assert.deepEqual([at(small, 2, 2), at(small, 37, 27), at(small, 20, 2)], [[255, 255, 255, 255], [255, 255, 255, 255], [255, 255, 255, 255]]);
  assert.ok(Math.abs(at(small, 20, 15)[0] - 120) <= 6 && Math.abs(at(small, 12, 10)[0] - 4 * 6) <= 8, 'the photo at half size in the middle');
  const half = warpPixels(src, w, h, 20, 15, whole, warpOf({ s: { PerspectiveX: 50 } }, w, h));
  assert.equal(half.length, 20 * 15 * 4);
  assert.ok(Math.abs(half[(6 * 20 + 12) * 4] - at(moved, 24, 12)[0]) <= 6, 'a smaller finished picture shows the same thing');
  const cut = warpPixels(src, w, h, 20, 15, cropMatrix(normCrop({ w: 0.5, h: 0.5 }), w, h), null);
  assert.deepEqual(at(src, 20, 15).slice(0, 2).map((v, i) => Math.abs(v - [...cut.slice((7 * 20 + 10) * 4, (7 * 20 + 10) * 4 + 2)][i]) <= 6), [true, true], 'and the crop is cut from the sheet');
});

test('masks stay on the photo: what was masked is still what changes after the photo is pulled straight', () => {
  const w = 120, h = 90, photo = [w, h], spot = { type: 'radial', g: { cx: 0.25, cy: 0.5, rx: 0.08, ry: 0.08, feather: 0 }, v: { LocalExposure2012: -2 } };
  const s = { PerspectiveX: 60 }; // the picture moves right by 30% of its width: the spot is at 0.55 now
  const plain = renderEdit(flat(w, h, [150, 150, 150]), w, h, newEdit({ masks: [spot] }), { photo });
  const moved = renderEdit(flat(w, h, [150, 150, 150]), w, h, newEdit({ masks: [spot], s }), { photo });
  const at = (p, u, v) => p[(Math.floor(v * h) * w + Math.floor(u * w)) * 4];
  assert.ok(at(plain, 0.25, 0.5) < 100 && at(plain, 0.55, 0.5) === at(plain, 0.9, 0.9));
  assert.ok(at(moved, 0.55, 0.5) === at(plain, 0.25, 0.5) && at(moved, 0.25, 0.5) === at(plain, 0.9, 0.9), 'the dark spot went with the picture');
  const direct = applyMasks(flat(w, h, [150, 150, 150]), w, h, cleanMasks([spot]), cropMatrix(DEFAULT_CROP, w, h), w, h, null, warpOf({ s }, w, h));
  assert.equal(at(direct, 0.55, 0.5), at(direct, 0.55, 0.5) < 150 ? at(direct, 0.55, 0.5) : -1);
  assert.ok(MASK_GLSL.includes(WARP_GLSL) && /vec2 q = wpPoint\(/.test(MASK_GLSL), 'the live view takes the same step');
  const u = warpUniforms(warpOf({ s: { PerspectiveVertical: -50 } }, w, h)), m = warpOf({ s: { PerspectiveVertical: -50 } }, w, h).m;
  assert.deepEqual([[...u.m].map((x) => +x.toFixed(5)), u.k.length], [[m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]].map((x) => +Math.fround(x).toFixed(5)), 3], 'the table goes to the shader by columns');
  assert.deepEqual([[...warpUniforms(null).m], warpUniforms(null).k], [[1, 0, 0, 0, 1, 0, 0, 0, 1], [0, 0, 0]], 'sx = 0 tells the shader there is no 几何');
});

test('锁定裁剪: the crop never shows white; a crop that was as big as it could be stays as big as it can be', () => {
  const full = normCrop({}), wp = geo({ PerspectiveVertical: -60 });
  assert.ok(cropShowsPhoto(full, W, H, null) && !cropShowsPhoto(full, W, H, wp));
  const big = biggestCrop(full, W, H, wp);
  assert.ok(cropShowsPhoto(big, W, H, wp) && cropInside(big, W, H) && big.w < 1 && big.w > 0.5, `w = ${big.w}`);
  assert.ok(Math.abs(big.w * W / (big.h * H) - W / H) < 1e-3, 'it keeps its shape');
  for (const grow of [1.04, 1.1]) assert.ok(!cropShowsPhoto({ ...big, w: big.w * grow, h: big.h * grow }, W, H, wp), 'and could not be bigger');
  assert.deepEqual(biggestCrop(normCrop({ w: 0.4, h: 0.4, cx: 0.3 }), W, H, null), full, 'without 几何 the biggest crop is the whole picture');
  // sliders moving: the full crop follows, a hand-made crop stays until it would show white
  const less = geo({ PerspectiveVertical: -20 }), step1 = constrainCrop(full, W, H, null, less), step2 = constrainCrop(step1, W, H, less, wp), step3 = constrainCrop(step2, W, H, wp, null);
  assert.ok(step1.w > step2.w && Math.abs(step2.w - big.w) < 0.01 && Math.abs(step3.w - 1) < 1e-6 && Math.abs(step3.h - 1) < 1e-6, `${step1.w} → ${step2.w} → ${step3.w}`);
  const mine = normCrop({ cx: 0.5, cy: 0.6, w: 0.3, h: 0.3 });
  assert.equal(constrainCrop(mine, W, H, null, less), mine, 'a small crop in the middle is left alone');
  const edge = normCrop({ cx: 0.12, cy: 0.12, w: 0.2, h: 0.2 }), fixed = constrainCrop(edge, W, H, null, geo({ PerspectiveVertical: 100 }));
  assert.ok(fixed !== edge && cropShowsPhoto(fixed, W, H, geo({ PerspectiveVertical: 100 })) && fixed.w <= edge.w + 1e-9, 'one in a corner that went white is pulled in');
  // with 拉直, a quarter turn and another shape
  for (const c of [withAngle(full, 8, W, H), rotate90(full), withAspect(full, '1:1', W, H), { ...rotate90(withAspect(full, '4:5', W, H)), flipH: true }]) {
    const b = biggestCrop(c, W, H, geo({ PerspectiveVertical: -40, PerspectiveHorizontal: 30, LensManualDistortionAmount: 50 }));
    assert.ok(cropShowsPhoto(b, W, H, geo({ PerspectiveVertical: -40, PerspectiveHorizontal: 30, LensManualDistortionAmount: 50 })) && cropInside(b, W, H) && b.w > 0.2, JSON.stringify(b));
    assert.deepEqual([b.rot, b.flipH, b.angle, b.aspect], [c.rot, c.flipH, c.angle, c.aspect]);
  }
  const off = biggestCrop(full, W, H, geo({ PerspectiveX: 60, PerspectiveScale: 70 }));
  assert.ok(off.cx > 0.6 && cropShowsPhoto(off, W, H, geo({ PerspectiveX: 60, PerspectiveScale: 70 })), 'the crop goes where the picture went');
});

test('人像 under 几何: the retouching is laid where the face went', async () => {
  const { addDelta, coverOf } = await import('../core/lrportrait.js');
  const box = { x: 10, y: 10, pw: 20, ph: 20, mw: 20, mh: 20 }, sum = new Float32Array(20 * 20 * 3).fill(50), ID = [1, 0, 0, 1, 0, 0];
  const bend = (x, y) => [x - 12, y], unbend = (x, y) => [x + 12, y]; // the straightened photo shows everything 12 pixels further right
  const plain = coverOf(box, ID, 64, 64), on = coverOf(box, ID, 64, 64, unbend);
  assert.deepEqual([plain.x, plain.y, plain.w, plain.h], [10, 10, 20, 20]);
  assert.ok(on.x <= 22 && on.x >= 18 && on.x + on.w >= 42 && on.x + on.w <= 46 && on.y <= 10 && on.y + on.h >= 30, JSON.stringify(on));
  const px = new Uint8ClampedArray(on.w * on.h * 4).fill(100), at = (x, y) => px[((y - on.y) * on.w + (x - on.x)) * 4];
  addDelta(px, on.w, on.h, on.x, on.y, ID, sum, box, bend);
  assert.equal(at(32, 20), 150, 'the middle of the face, where it is now');
  assert.equal(at(on.x, 20), 100, 'beside it nothing changes');
  const still = new Uint8ClampedArray(20 * 20 * 4).fill(100);
  addDelta(still, 20, 20, 10, 10, ID, sum, box);
  assert.equal(still[(10 * 20 + 10) * 4], 150, 'and without 几何 it stays where it was');
});

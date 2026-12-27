// 瘦脸 and 大眼 (core/lrshape.js): how far they go, what they leave alone, and that everything on the photo follows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shapeOf, shiftGrid, reshape, SLIM } from '../core/lrshape.js';
import { faceShape, cleanPortrait, SHAPE_SLIDERS } from '../core/lrportrait.js';
import { maskPlan, maskTexture, maskTextureKey, newMask, maskWith, applyMasks } from '../core/lrmask.js';
import { cropTransform, invertAffine, applyAffine, normCrop } from '../core/lrgeom.js';
import { warpOf, warpPoint, unwarpPoint } from '../core/lrwarp.js';
import { newEdit, editKey } from '../core/lredit.js';
import { facePoints } from './synth.js';

const W = 600, H = 600, G = cleanPortrait([{ g: faceShape(facePoints()), v: { slim: 1 } }])[0].g;
const field = (v, amount = 100, g = G, w = W, h = H) => shapeOf(cleanPortrait([{ g, v, amount }]), w, h);
const edgeAt = (shape, t, dir) => { // where the face's outline (an ellipse, 0.3 by 0.4) is seen after reshaping, at a height
  const v = 0.5 + t, half = 0.3 * Math.sqrt(1 - (t / 0.4) ** 2);
  return Math.abs(shape.back(0.5 + dir * half, v)[0] - 0.5) / half;
};

test('nothing to do = no field; 整体强度 weighs it; the key says when it changes', () => {
  assert.equal(shapeOf([], W, H), null);
  assert.equal(field({ smooth: 50 }), null);
  assert.equal(field({ slim: 50 }, 0), null);
  assert.equal(field({ slim: 100 }, 50).at(0.75, 0.7)[0], field({ slim: 50 }).at(0.75, 0.7)[0]);
  assert.notEqual(field({ slim: 10 }).key, field({ slim: 11 }).key);
  assert.equal(field({ slim: 10 }).key, field({ slim: 10, smooth: 80 }).key, 'the skin sliders do not touch it');
  assert.deepEqual(SHAPE_SLIDERS.map((s) => [s.min, s.max, s.def]), [[0, 100, 0], [0, 100, 0]]);
});

test('瘦脸 narrows the jaw evenly, within its cap, and leaves the middle and the surroundings', () => {
  const s = field({ slim: 100 });
  for (const t of [0.15, 0.2, 0.25]) {
    const l = edgeAt(s, t, -1), r = edgeAt(s, t, 1);
    assert.ok(Math.abs(l - r) < 0.003 && r < 0.97 && r > 1 - SLIM * 1.6, `${t}: ${l} ${r}`);
  }
  for (const [u, v] of [[0.5, 0.5], [0.5, 0.7], [0.5, 0.9], [0.37, 0.2], [0.02, 0.7], [0.5, 0.05]]) assert.deepEqual(s.at(u, v), [u, v], `${u}, ${v}`);
  assert.ok(Math.abs(s.at(0.45, 0.58)[0] - 0.45) < 1e-9, 'the nose');
});

test('大眼 enlarges the eye about its middle and stops before the brow', () => {
  const s = field({ big: 100 }), edge = s.back(0.63 + 0.055, 0.41)[0] - 0.63;
  assert.ok(edge > 0.055 * 1.05 && edge < 0.055 * 1.16, String(edge));
  const mid = s.at(0.63, 0.41);
  assert.ok(Math.hypot(mid[0] - 0.63, mid[1] - 0.41) < 1e-6);
  assert.deepEqual(s.at(0.63, 0.31), [0.63, 0.31], 'the brow'); assert.deepEqual(s.at(0.5, 0.41), [0.5, 0.41], 'the bridge of the nose');
});

test('at full strength no place is seen twice, also on a tilted, a turned and a wide photo', () => {
  const tilt = facePoints().map((p) => ({ x: 0.5 + (p.x - 0.5) * 0.8 - (p.y - 0.5) * 0.6, y: 0.5 + (p.x - 0.5) * 0.6 + (p.y - 0.5) * 0.8 }));
  const turned = facePoints().map((p) => ({ x: p.x > 0.5 ? 0.5 + (p.x - 0.5) * 0.3 : p.x, y: p.y }));
  for (const [name, pts, w, h] of [['straight', facePoints(), W, H], ['tilted', tilt, W, H], ['turned', turned, W, H], ['wide', facePoints(), 1200, 600]]) {
    const s = field({ slim: 100, big: 100 }, 100, faceShape(pts), w, h), e = 1e-3;
    let least = 9;
    for (let y = 0; y <= 1; y += 0.01) for (let x = 0; x <= 1; x += 0.01) {
      const a = s.at(x, y), b = s.at(x + e, y), c = s.at(x, y + e);
      least = Math.min(least, ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / (e * e));
      const back = s.at(...s.back(x, y));
      assert.ok(Math.hypot(back[0] - x, back[1] - y) < 2e-3, `${name}: back at ${x}, ${y}`);
    }
    assert.ok(least > 0.3, `${name}: ${least}`);
  }
});

test('the hidden eye of a turned face is not enlarged', () => {
  const pts = facePoints(), g = faceShape(pts), thin = { ...g, eyeL: g.eyeL.map((v, i) => (i % 2 ? v : 0.63 + (v - 0.63) * 0.2)) }, s = field({ big: 100 }, 100, thin);
  assert.deepEqual(s.at(0.635, 0.412), [0.635, 0.412]);
  assert.notDeepEqual(s.at(0.38, 0.412), [0.38, 0.412]);
});

/** Move a picture whose colours say where on the photo each pixel is, and read them back. */
function moved(edit, crop, long, sharp) {
  const wp = warpOf(edit, W, H), s = shapeOf(edit.portrait, W, H), t = cropTransform(crop, W, H, long), back = invertAffine(t.m);
  const toPhoto = (X, Y) => { const p = applyAffine(back, X, Y); return warpPoint(wp, p[0] / W, p[1] / H); }, toPicture = (u, v) => { const p = unwarpPoint(wp, u, v); return applyAffine(t.m, p[0] * W, p[1] * H); };
  const px = new Uint8ClampedArray(t.w * t.h * 4);
  for (let y = 0; y < t.h; y++) for (let x = 0; x < t.w; x++) { const [u, v] = toPhoto(x + 0.5, y + 0.5); px.set([u * 255, v * 255, 0, 255], (y * t.w + x) * 4); }
  return { t, s, toPhoto, px, out: reshape(px, t.w, t.h, shiftGrid(s, toPhoto, toPicture, { x: 0, y: 0, w: t.w, h: t.h }, 6), sharp) };
}
test('the picture moves by the field, cropped, turned and pulled straight alike, sharp or not', () => {
  const portrait = [{ g: G, v: { slim: 100, big: 100 } }];
  for (const [edit, crop] of [[newEdit({ portrait }), normCrop({})], [newEdit({ portrait, s: { PerspectiveVertical: 20 } }), normCrop({ cx: 0.5, cy: 0.5, w: 0.95, h: 0.95, angle: 8, rot: 1, flipH: true })]]) for (const sharp of [false, true]) {
    const { t, s, toPhoto, px, out } = moved(edit, crop, 500, sharp);
    let worst = 0, most = 0;
    for (let y = 60; y < t.h - 60; y += 3) for (let x = 60; x < t.w - 60; x += 3) {
      const i = (y * t.w + x) * 4, [u, v] = s.at(...toPhoto(x + 0.5, y + 0.5));
      if (u < 0 || v < 0 || u > 1 || v > 1) continue;
      worst = Math.max(worst, Math.abs(out[i] - u * 255), Math.abs(out[i + 1] - v * 255)); most = Math.max(most, Math.abs(out[i] - px[i]));
    }
    assert.ok(worst < 2.1 && most > 4, `off by ${worst}, moved ${most}`);
  }
});

test('a crop through the cheek leaves the last row where it was', () => {
  const { t, px, out } = moved(newEdit({ portrait: [{ g: G, v: { slim: 100 } }] }), normCrop({ cx: 0.4, cy: 0.5, w: 0.7, h: 1 }), 500, false);
  for (let y = 0; y < t.h; y++) for (const x of [0, t.w - 1]) assert.equal(out[(y * t.w + x) * 4], px[(y * t.w + x) * 4]);
});

test('a mask on the jaw moves in with it, in the live view and in the saved photo', () => {
  const m = maskWith(newMask('radial'), { g: { cx: 0.76, cy: 0.68, rx: 0.02, ry: 0.02, feather: 0 }, v: { LocalExposure2012: 2 } }), masks = newEdit({ masks: [m] }).masks, plan = maskPlan(masks), s = field({ slim: 100 });
  const mid = (d, w, h, c) => { let n = 0, x = 0; for (let i = 0; i < w * h; i++) if (d[i * 4 + c] > 127) { n++; x += (i % w + 0.5) / w; } return x / n; };
  const a = maskTexture(plan, 0, W, H), b = maskTexture(plan, 0, W, H, s), want = s.back(0.76, 0.68)[0];
  assert.ok(want < 0.745 && Math.abs(mid(a.data, a.w, a.h, 0) - 0.76) < 0.003 && Math.abs(mid(b.data, b.w, b.h, 0) - want) < 0.004);
  const px = applyMasks(new Uint8ClampedArray(W * H * 4).fill(90), W, H, masks, [1, 0, 0, 1, 0, 0], W, H, null, null, s);
  assert.ok(Math.abs(mid(px, W, H, 0) - want) < 0.004);
  assert.notEqual(maskTextureKey(plan, 0, s), maskTextureKey(plan, 0));
});

test('kept with the edit; older edits keep their text', () => {
  const e = newEdit({ portrait: [{ g: G, v: { slim: 40, big: 200 } }] });
  assert.deepEqual(e.portrait[0].v, { slim: 40, big: 100 });
  assert.ok(!editKey(newEdit({ portrait: [{ g: G, v: { smooth: 40 } }] })).includes('slim'));
});

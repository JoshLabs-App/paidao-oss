// 人像 (core/lrportrait.js) on a made-up face: each slider changes what it should and nothing else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { faceShape, faceBox, faceLayers, mixLayers, addDelta, coverOf, cleanPortrait, sameFace, soften, NATURAL, SKIN_KEYS, FACE_W } from '../core/lrportrait.js';
import { cropTransform, invertAffine, normCrop, applyAffine } from '../core/lrgeom.js';
import { newEdit, editKey, sameEdit, isEdited, applyPreset, matchingPreset, pasteSettings, copySettings, COPY_GROUPS } from '../core/lredit.js';
import { facePoints, rng } from './synth.js';

const W = 500, H = 500, G = faceShape(facePoints()), SKIN = [205, 160, 138];
const PIMPLE = [160, 300], MOLE = [150, 262], LINE = [330, 330];
/** Skin with fine grain, slow blotches, a pimple, a dark line, hollows under the eyes, brows, eyes, lips and yellow teeth, on a green wall. */
function portrait() {
  const px = new Uint8ClampedArray(W * H * 4), r = rng(4);
  const within = (x, y, cx, cy, rx, ry) => ((x / W - 0.5 - cx) / rx) ** 2 + ((y / H - 0.5 - cy) / ry) ** 2 < 1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let c = [60, 110, 70];
    if (within(x, y, 0, 0, 0.3, 0.4)) {
      const n = (r() - 0.5) * 8 + 5 * Math.sin(x / 5) * Math.sin(y / 5);
      c = SKIN.map((v) => v + n);
      for (const s of [-1, 1]) if (within(x, y, s * 0.13, -0.045, 0.05, 0.02)) c = c.map((v, i) => v - [34, 30, 20][i]);
      if (Math.hypot(x - PIMPLE[0], y - PIMPLE[1]) < 4.5) c = [215, 75, 70]; // very red
      if (Math.hypot(x - MOLE[0], y - MOLE[1]) < 3.5) c = [95, 65, 55];
      if (Math.abs(x - LINE[0]) < 2 && Math.abs(y - LINE[1]) < 25) c = [150, 105, 90];
      for (const s of [-1, 1]) { if (within(x, y, s * 0.13, -0.18, 0.07, 0.015)) c = [50, 35, 30]; if (within(x, y, s * 0.13, -0.09, 0.055, 0.024)) c = Math.hypot(x / W - 0.5 - s * 0.13, y / H - 0.41) < 0.02 ? [75, 50, 35] : [190, 180, 165]; }
      if (within(x, y, 0, 0.2, 0.11, 0.055)) c = [180, 75, 80];
      if (within(x, y, 0, 0.2, 0.085, 0.032)) c = [205, 185, 135];
    }
    px.set([...c, 255], (y * W + x) * 4);
  }
  return px;
}
const PX = portrait(), BOX = faceBox(G, W, H);
const cut = (() => { const o = new Uint8ClampedArray(BOX.mw * BOX.mh * 4); for (let y = 0; y < BOX.mh; y++) o.set(PX.subarray(((y + BOX.y) * W + BOX.x) * 4, ((y + BOX.y) * W + BOX.x + BOX.mw) * 4), y * BOX.mw * 4); return o; })();
const LAYERS = faceLayers(cut, G, BOX, W, H);
const ID = [1, 0, 0, 1, 0, 0];
const draw = (v, amount = 100) => { const [f] = cleanPortrait([{ g: G, v, amount }]), out = PX.slice(), sum = f && mixLayers(LAYERS, f); return sum ? addDelta(out, W, H, 0, 0, ID, sum, BOX) : out; };
const at = (px, x, y) => [...px.subarray((Math.round(y) * W + Math.round(x)) * 4, (Math.round(y) * W + Math.round(x)) * 4 + 3)];
const mean = (px, x, y, n) => { const s = [0, 0, 0]; for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) at(px, x + i, y + j).forEach((v, c) => { s[c] += v; }); return s.map((v) => v / (2 * n + 1) ** 2); };
const lum = ([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b;
const changed = (px, x0, y0, x1, y1) => { let m = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) at(px, x, y).forEach((v, c) => { m = Math.max(m, Math.abs(v - PX[(y * W + x) * 4 + c])); }); return m; };

test('the box is worked on at its own size, and never larger than FACE_W', () => {
  assert.deepEqual([BOX.mw, BOX.mh], [BOX.pw, BOX.ph], 'a small face is not enlarged');
  const big = faceBox(G, 4000, 4000);
  assert.ok(Math.abs(big.F - FACE_W) < 1 && big.mw < FACE_W * 1.5, `${big.F} ${big.mw}`);
});

test('匀肤 evens out blotches, keeps the grain, and leaves wall, brows, eyes and lips alone', () => {
  const out = draw({ smooth: 100 });
  const parts = (px) => { // a flat stretch of cheek: the slow part and the fine part of its brightness
    const n = 48, a = new Float32Array(n * n); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) a[y * n + x] = lum(at(px, 285 + x, 243 + y));
    const s = soften(a, n, n, 2.2), dev = (l) => { const v = []; for (let y = 8; y < n - 8; y++) for (let x = 12; x < n - 8; x++) v.push(l[y * n + x]); const m = v.reduce((p, q) => p + q) / v.length; return Math.sqrt(v.reduce((p, q) => p + (q - m) ** 2, 0) / v.length); };
    return [dev(s), dev(a.map((v, i) => v - s[i]))];
  };
  const [slow0, fine0] = parts(PX), [slow1, fine1] = parts(out);
  assert.ok(slow1 < 0.55 * slow0, `blotches ${slow0} → ${slow1}`);
  assert.ok(fine1 > 0.6 * fine0, `grain ${fine0} → ${fine1}`);
  assert.equal(changed(out, 0, 0, 90, H), 0, 'the wall');
  for (const [what, x, y] of [['brow', 185, 160], ['eye', 185, 205], ['lips', 250, 326]]) assert.ok(changed(out, x - 5, y - 2, x + 5, y + 2) <= 1, what);
  assert.ok(Math.abs(lum(mean(out, 310, 270, 15)) - lum(mean(PX, 310, 270, 15))) < 1.5, 'the skin keeps its brightness');
});

test('祛痘 takes a pimple out and leaves a line and the nostrils', () => {
  const out = draw({ spots: 100 }), was = at(PX, ...PIMPLE), now = at(out, ...PIMPLE);
  assert.ok(was[0] - was[1] > 120 && Math.abs(now[0] - now[1] - 45) < 8 && Math.abs(lum(now) - lum(SKIN)) < 8, `${was} → ${now}`);
  assert.ok(changed(out, MOLE[0] - 4, MOLE[1] - 4, MOLE[0] + 4, MOLE[1] + 4) <= 1, 'a mole stays');
  assert.ok(changed(out, LINE[0] - 2, LINE[1] - 15, LINE[0] + 2, LINE[1] + 15) <= 2, 'a line is not a spot');
  assert.equal(changed(out, 235, 283, 265, 297), 0, 'the nostrils');
});

test('去黑眼圈 lifts the hollow part of the way to the cheek', () => {
  const out = draw({ circles: 100 }), spot = [185, 230], cheek = lum(mean(PX, 185, 270, 5)), was = lum(mean(PX, ...spot, 2)), now = lum(mean(out, ...spot, 2));
  assert.ok(now > was + 0.4 * (cheek - was) && now < cheek + 2, `${was} → ${now}, cheek ${cheek}`);
  assert.ok(changed(out, 170, 200, 200, 208) <= 1, 'not the eye itself');
});

test('亮眼 and 白牙: lighter, the teeth less yellow, the skin and lips as they were', () => {
  const eyes = draw({ eyes: 100 }), teeth = draw({ teeth: 100 }), t0 = mean(PX, 250, 350, 3), t1 = mean(teeth, 250, 350, 3);
  assert.ok(lum(at(eyes, 165, 205)) > lum(at(PX, 165, 205)) + 6);
  assert.ok(changed(eyes, 170, 260, 330, 400) === 0);
  assert.ok(lum(t1) > lum(t0) && t1[0] - t1[2] < 0.6 * (t0[0] - t0[2]), `${t0} → ${t1}`);
  assert.ok(changed(teeth, 240, 371, 260, 375) <= 2, 'the lower lip');
  assert.equal(changed(teeth, 170, 200, 200, 300), 0);
});

test('an outline with no eye in it (the hidden side of a turned face) is left alone', () => {
  const bald = cut.slice();
  for (let y = 0; y < BOX.mh; y++) for (let x = 0; x < BOX.mw; x++) { const X = x + BOX.x, Y = y + BOX.y; if (X > 280 && X < 350 && Y > 185 && Y < 225) bald.set(SKIN, (y * BOX.mw + x) * 4); }
  const L = faceLayers(bald, G, BOX, W, H).eyes, most = (x0, x1) => { let m = 0; for (let y = 190; y < 220; y++) for (let x = x0; x < x1; x++) m = Math.max(m, Math.abs(L[((y - BOX.y) * BOX.mw + x - BOX.x) * 3])); return m; };
  assert.ok(most(150, 220) > 5 && most(280, 350) === 0);
});

test('整体强度 scales everything; at 0 nothing happens', () => {
  const full = draw(NATURAL), half = draw(NATURAL, 50), i = (PIMPLE[1] * W + PIMPLE[0]) * 4 + 1;
  assert.ok(Math.abs((half[i] - PX[i]) * 2 - (full[i] - PX[i])) <= 2);
  assert.deepEqual(draw(NATURAL, 0), PX);
});

test('a crop, a turn and a smaller picture put it in the same place on the face', () => {
  const crop = normCrop({ cx: 0.5, cy: 0.5, w: 0.8, h: 0.9, angle: 12, rot: 1, flipH: true }), t = cropTransform(crop, W, H, 300), back = invertAffine(t.m);
  const flat = new Uint8ClampedArray(t.w * t.h * 4).fill(100), [f] = cleanPortrait([{ g: G, v: { spots: 100 } }]), on = coverOf(BOX, t.m, t.w, t.h);
  assert.ok(on.w <= t.w && on.h <= t.h);
  addDelta(flat, t.w, t.h, 0, 0, back, mixLayers(LAYERS, f), BOX);
  let best = 0, where = null;
  for (let i = 0; i < flat.length; i += 4) if (flat[i + 1] - 100 > best) { best = flat[i + 1] - 100; where = [(i / 4) % t.w + 0.5, Math.floor(i / 4 / t.w) + 0.5]; }
  const [x, y] = applyAffine(back, ...where);
  assert.ok(Math.hypot(x - PIMPLE[0], y - PIMPLE[1]) < 5, `${x}, ${y}`);
});

test('faces are tidied: nothing done = not kept, broken outlines dropped, saved and read back the same', () => {
  assert.deepEqual(cleanPortrait([{ g: G, v: {} }, { g: G, v: { smooth: 0 } }, { g: { oval: [1] }, v: { smooth: 5 } }, null]), []);
  const e = newEdit({ portrait: [{ g: G, v: { smooth: 300, nope: 4 }, amount: 'x' }] });
  assert.deepEqual([e.portrait[0].v, e.portrait[0].amount], [{ smooth: 100 }, 100]);
  assert.ok(sameEdit(e, newEdit(JSON.parse(JSON.stringify(e)))) && isEdited(e) && newEdit(e).portrait[0] === e.portrait[0]);
  assert.equal(editKey(newEdit({ s: { Contrast2012: 5 } })).includes('portrait'), false, 'edits without it keep their old text');
  assert.ok(JSON.stringify(e.portrait).length < 4000);
  assert.ok(sameFace(G, faceShape(facePoints(0.52, 0.51))) && !sameFace(G, faceShape(facePoints(0.9, 0.5, 0.5))));
  assert.deepEqual(Object.keys(NATURAL).sort(), [...SKIN_KEYS].sort());
});

test('a preset keeps 人像; it is not copied to another photo', () => {
  const e = newEdit({ portrait: [{ g: G, v: NATURAL }] }), p = { id: 'a', settings: { Contrast2012: 30 } };
  assert.equal(applyPreset(e, p).portrait.length, 1);
  assert.equal(matchingPreset(applyPreset(e, p), [p]), 'a');
  assert.ok(!COPY_GROUPS.some((g) => g.id === 'portrait') && pasteSettings(newEdit(), copySettings(e, COPY_GROUPS.map((g) => g.id))).portrait.length === 0);
});

test('soften leaves an even picture even, and keeps the total', () => {
  assert.ok(soften(new Float32Array(400).fill(90), 20, 20, 3).every((v) => Math.abs(v - 90) < 0.01));
  const dot = new Float32Array(1681); dot[840] = 100;
  assert.ok(Math.abs(soften(dot, 41, 41, 3).reduce((a, b) => a + b) - 100) < 0.01);
});

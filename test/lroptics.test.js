// 光学 (core/lroptics.js). 去边: the purple or green rim where dark meets very bright loses its colour, nothing else
// does. 移除色差: how much bigger a lens drew red and blue than green is found from the photo itself and put right.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defringe, defringePlan, measureFringe, OPTICS_DEFAULTS } from '../core/lroptics.js';
import { warpPixels } from '../core/lrwarp.js';
import { rng } from './synth.js';
import { newEdit, withValue, applyPreset, matchingPreset, toXmp, groupEdited, resetGroup, PANELS, GROUPS } from '../core/lredit.js';
import { prepKey, renderEdit } from '../core/lrextra.js';

const SKY = [236, 238, 244], BRANCH = [24, 22, 20], RIM = [150, 88, 205], GREEN_RIM = [70, 190, 120], FLOWER = [150, 88, 205], LEAF = [70, 190, 120], WALL = [128, 128, 128];
/**
 * 120 × 90 × k: left half sky with two dark branches, each with a rim `rim` pixels wide (the upper one
 * purple, the lower one green); right half an even grey wall with a purple flower and a green leaf on it.
 */
function scene(k = 1, rim = 3) {
  const w = 120 * k, h = 90 * k, px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const X = x / k, Y = y / k;
    let c = X < 60 ? SKY : WALL;
    if (X < 60) for (const [cy, col] of [[25, RIM], [65, GREEN_RIM]]) { const d = Math.abs(Y - cy); if (d < 4) c = BRANCH; else if (d < 4 + rim) c = col; }
    if (Math.hypot(X - 90, Y - 25) < 12) c = FLOWER;
    if (Math.hypot(X - 90, Y - 65) < 12) c = LEAF;
    px.set([...c, 255], (y * w + x) * 4);
  }
  return { px, w, h };
}
const at = (s, x, y, k = 1) => { const i = (Math.round(y * k) * s.w + Math.round(x * k)) * 4; return [s.px[i], s.px[i + 1], s.px[i + 2]]; };
const chroma = (c) => Math.max(...c) - Math.min(...c);
const run = (settings, k = 1, scale = 1) => { const s = scene(k); defringe(s.px, s.w, s.h, settings, scale); return s; };

test('去边 takes the colour out of the rim it is asked about, and leaves everything else exactly as it was', () => {
  const plain = scene(), purple = run({ DefringePurpleAmount: 8 }), green = run({ DefringeGreenAmount: 8 }), both = run({ DefringePurpleAmount: 8, DefringeGreenAmount: 8 });
  assert.equal(chroma(at(plain, 30, 30)), 117);
  assert.ok(chroma(at(purple, 30, 30)) < 12 && chroma(at(purple, 30, 20)) < 12, `the purple rim on both sides of the branch: ${at(purple, 30, 30)}`);
  assert.deepEqual(at(purple, 30, 70), GREEN_RIM, 'the green rim was not asked about');
  assert.ok(chroma(at(green, 30, 70)) < 12 && chroma(at(green, 30, 30)) === 117);
  assert.ok(chroma(at(both, 30, 30)) < 12 && chroma(at(both, 30, 70)) < 12);
  for (const s of [purple, green, both]) {
    assert.deepEqual(at(s, 90, 25), FLOWER, 'a purple flower on an even wall');
    assert.deepEqual(at(s, 90, 65), LEAF, 'a green leaf on an even wall');
    assert.deepEqual([at(s, 30, 25), at(s, 30, 45), at(s, 110, 45)], [BRANCH, SKY, WALL], 'what has no such colour');
  }
  const y0 = (c) => (77 * c[0] + 150 * c[1] + 29 * c[2]) / 256;
  assert.ok(Math.abs(y0(at(purple, 30, 30)) - y0(RIM)) < 2, 'only the colour goes: the rim is as bright as before');
});

test('去边: nothing at 0, more with more, the same at another size', () => {
  assert.equal(defringePlan({}), null);
  assert.equal(defringePlan(OPTICS_DEFAULTS), null);
  assert.deepEqual(defringePlan({ DefringePurpleAmount: 10, DefringeGreenAmount: 99 }), { purple: 0.5, green: 1 });
  const plain = scene(), same = run({});
  assert.deepEqual([...same.px], [...plain.px]);
  const left = [1, 2, 4, 8, 20].map((v) => chroma(at(run({ DefringePurpleAmount: v }), 30, 30)));
  assert.ok(left.every((v, i) => i === 0 || v <= left[i - 1]) && left[0] > 90 && left[0] < 117 && left[2] < 70 && left[4] === 0, `less colour left with more 数量: ${left}`);
  const big = run({ DefringePurpleAmount: 8 }, 3, 3), small = run({ DefringePurpleAmount: 8 }, 1, 1 / 3);
  assert.ok(chroma(at(big, 30, 30, 3)) < 12 && chroma(at(big, 30, 28.5, 3)) < 12 && chroma(at(small, 30, 30)) < 12, 'a wide rim on a big photo, a narrow one on its small copy');
  assert.deepEqual(at(big, 90, 25, 3), FLOWER);
});

test('光学 in an edit: its own tab and group, kept under a preset, written to .xmp, part of the finished photo', () => {
  assert.ok(PANELS.some((p) => p.id === 'optics') && GROUPS.some((g) => g.id === 'optics'));
  assert.deepEqual(PANELS.map((p) => p.id), ['light', 'color', 'effects', 'detail', 'optics', 'geometry']);
  const e = withValue(newEdit({ profile: 'film' }), 'DefringePurpleAmount', 8);
  assert.ok(groupEdited(e, 'optics') && !groupEdited(resetGroup(e, 'optics'), 'optics'));
  const on = applyPreset(e, { id: 'warm', profile: 'warm' });
  assert.equal(on.s.DefringePurpleAmount, 8, 'a preset leaves 光学 alone');
  assert.equal(matchingPreset(on, [{ id: 'warm', profile: 'warm' }]), 'warm', 'and it still counts as that preset');
  assert.ok(/DefringePurpleAmount="\+?8"/.test(toXmp(e)), 'Lightroom reads it back');
  assert.ok(prepKey(newEdit()) === '' && prepKey(withValue(newEdit(), 'DefringeGreenAmount', 3)) !== '' && prepKey(e) !== prepKey(withValue(e, 'DefringePurpleAmount', 9)));
  const a = scene(), b = scene();
  renderEdit(a.px, a.w, a.h, newEdit()); renderEdit(b.px, b.w, b.h, withValue(newEdit(), 'DefringePurpleAmount', 8));
  assert.ok(chroma(at(a, 30, 30)) > 80 && chroma(at(b, 30, 30)) < 20, `the finished photo: ${at(a, 30, 30)} → ${at(b, 30, 30)}`);
});

// ---------- 移除色差 ----------
/** A picture full of edges in every direction: overlapping boxes, each grey with a slight tint, softened as a lens would. */
function boxes(w, h, seed = 7) {
  const r = rng(seed), raw = new Float32Array(w * h * 3).fill(125);
  for (let t = 0; t < 1100; t++) {
    const bw = 10 + Math.floor(r() * 70), bh = 10 + Math.floor(r() * 70), x0 = Math.floor(r() * (w - bw)), y0 = Math.floor(r() * (h - bh)), grey = 35 + r() * 190;
    const col = [grey + (r() - 0.5) * 36, grey + (r() - 0.5) * 36, grey + (r() - 0.5) * 36];
    for (let y = y0; y < y0 + bh; y++) for (let x = x0; x < x0 + bw; x++) raw.set(col, (y * w + x) * 3);
  }
  const px = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
    let sum = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < w && Y < h) { sum += raw[(Y * w + X) * 3 + c]; n++; } }
    px[(y * w + x) * 4 + c] = sum / n;
  }
  return px;
}
const SAME = [1, 0, 0, 1, 0, 0];
/** The photo as a lens draws it that makes red `r` and blue `b` bigger than green. */
const throughLens = (px, w, h, r, b) => warpPixels(px, w, h, w, h, SAME, null, { r: 1 / (1 + r) - 1, b: 1 / (1 + b) - 1 });
const reader = (px, w) => (x, y, side) => { const d = new Uint8ClampedArray(side * side * 4); for (let j = 0; j < side; j++) d.set(px.subarray(((y + j) * w + x) * 4, ((y + j) * w + x + side) * 4), j * side * 4); return d; };
/** Average difference of red and blue between two pictures, away from the middle (where a lens shows nothing) and from the very edge. */
function off(a, b, w, h) {
  let sum = 0, n = 0;
  for (let y = 6; y < h - 6; y += 2) for (let x = 6; x < w - 6; x += 2) {
    if (Math.hypot(x - w / 2, y - h / 2) < 0.5 * Math.hypot(w, h) / 2) continue;
    const i = (y * w + x) * 4;
    sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 2] - b[i + 2]); n += 2;
  }
  return sum / n;
}

test('移除色差: the size of red and blue is found from the photo, and drawing with it brings the colours back in line', () => {
  const w = 1200, h = 900, truth = boxes(w, h);
  for (const [r, b] of [[0.0016, -0.0011], [-0.0008, 0.002], [0.0012, 0]]) {
    const shot = throughLens(truth, w, h, r, b), ca = measureFringe(w, h, reader(shot, w));
    assert.ok(ca && Math.abs(ca.r - r) < 0.00015 && Math.abs(ca.b - b) < 0.00015, `${r}, ${b} measured as ${JSON.stringify(ca)}`);
    const fixed = warpPixels(shot, w, h, w, h, SAME, null, ca), before = off(shot, truth, w, h), after = off(fixed, truth, w, h);
    assert.ok(before > 0.5 && after < before * 0.5, `off by ${before.toFixed(2)} before, ${after.toFixed(2)} after`); // what is left is the softening of drawing it twice
    for (let i = 1; i < fixed.length; i += 4 * 977) assert.equal(fixed[i], shot[i], 'green stays where it is');
  }
});

test('移除色差: a photo without it, an even picture and a tiny one are left alone', () => {
  const w = 1200, h = 900, truth = boxes(w, h, 11);
  assert.equal(measureFringe(w, h, reader(truth, w)), null, 'nothing to put right');
  assert.equal(measureFringe(w, h, reader(throughLens(truth, w, h, 0.0002, -0.0002), w)), null, 'a fifth of a pixel in the corner is not worth it');
  assert.equal(measureFringe(w, h, reader(new Uint8ClampedArray(w * h * 4).fill(128), w)), null);
  assert.equal(measureFringe(120, 90, () => { throw new Error('not read'); }), null);
  assert.equal(measureFringe(w, h, () => null), null, 'a photo that cannot be read');
  const plain = warpPixels(truth, w, h, 300, 225, SAME, null);
  assert.deepEqual([...warpPixels(truth, w, h, 300, 225, SAME, null, { r: 0, b: 0 })], [...plain], 'no difference in size: the plain drawing');
});

test('移除色差: what puts a colour off without being the lens is not taken for it', () => {
  const w = 1200, h = 900, truth = boxes(w, h, 3);
  // red one pixel to the right everywhere: a lens pushes outwards on every side, this does not
  const slid = new Uint8ClampedArray(truth);
  for (let y = 0; y < h; y++) for (let x = w - 1; x > 0; x--) slid[(y * w + x) * 4] = truth[(y * w + x - 1) * 4];
  assert.equal(measureFringe(w, h, reader(slid, w)), null, 'red slid sideways');
  // purple and green rims along dark branches (去边's own picture, ten times the size): each piece says something else
  const rims = scene(10, 3);
  assert.equal(measureFringe(rims.w, rims.h, reader(rims.px, rims.w)), null, 'rims of colour');
  // the lens on top of the slid red: still found, because most pieces agree about it
  const both = throughLens(slid, w, h, 0.002, 0), ca = measureFringe(w, h, reader(both, w));
  assert.ok(ca === null || Math.abs(ca.r - 0.002) < 0.0006, `a lens and a slide together: ${JSON.stringify(ca)}`);
});

test('移除色差 in an edit: a switch in 光学, written to .xmp as Lightroom does, kept under a preset', () => {
  const e = withValue(newEdit(), 'AutoLateralCA', 1);
  assert.ok(groupEdited(e, 'optics') && !groupEdited(resetGroup(e, 'optics'), 'optics'));
  assert.ok(toXmp(e).includes('crs:AutoLateralCA="1"') && toXmp(newEdit()).includes('crs:AutoLateralCA="0"'));
  assert.equal(applyPreset(e, { id: 'warm', profile: 'warm' }).s.AutoLateralCA, 1);
  assert.equal(prepKey(e), '', 'it is part of drawing the photo, not of the colour work');
});

// 模糊 (core/lrblur.js): the background behind the people out of focus, the people as they were.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lensBlur, cleanBlur, blurKey, BLUR_DEFAULTS, BLUR_SHAPES } from '../core/lrblur.js';
import { subjectShape } from '../core/lrmask.js';
import { cropMatrix, rotate90, normCrop } from '../core/lrgeom.js';
import {
  newEdit, withBlur, withValue, editKey, sameEdit, groupEdited, resetGroup, resetAdjustments, isEdited, copySettings, pasteSettings,
  COPY_GROUPS, COPY_DEFAULT, GROUPS, applyPreset, matchingPreset, toXmp,
} from '../core/lredit.js';
import { renderEdit } from '../core/lrextra.js';

const RED = [200, 40, 40];
/**
 * A photo: fine grey stripes all over (anything blurred loses them), a red box for the person
 * (x 0.4..0.6 of the width, from y 0.2 down to `feet`), and the shape a person finder gives for it.
 */
function shot(rw, rh, feet = 0.7) {
  const inBox = (u, v) => u >= 0.4 && u < 0.6 && v >= 0.2 && v < feet;
  const at = (u, v) => (inBox(u, v) ? RED : (Math.floor(u * rw / (rw / 80)) % 2 ? [205, 205, 205] : [55, 55, 55])); // 80 stripes across, whatever the size
  const mw = 200, mh = Math.round(200 * rh / rw), data = new Float32Array(mw * mh);
  for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) data[y * mw + x] = inBox((x + 0.5) / mw, (y + 0.5) / mh) ? 1 : 0;
  return { rw, rh, at, g: subjectShape([{ w: mw, h: mh, data }], rw, rh) };
}
/** The photo's pixels as a crop shows them, w × h. */
function drawn(s, w, h, crop = normCrop()) {
  const m = cropMatrix(crop, s.rw, s.rh), px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const fu = (x + 0.5) / w, fv = (y + 0.5) / h;
    px.set([...s.at(m[0] * fu + m[2] * fv + m[4], m[1] * fu + m[3] * fv + m[5]), 255], (y * w + x) * 4);
  }
  return px;
}
const pix = (px, w, x, y) => [...px.subarray((y * w + x) * 4, (y * w + x) * 4 + 3)];
/** How much of the stripes is left along a piece of a row: the difference between its brightest and its darkest pixel. */
const stripes = (px, w, y, x0, x1) => { let lo = 255, hi = 0; for (let x = x0; x < x1; x++) { const v = px[(y * w + x) * 4 + 1]; lo = Math.min(lo, v); hi = Math.max(hi, v); } return hi - lo; };
const blurred = (s, w, h, blur, o = {}) => { const e = newEdit({ blur: { ...BLUR_DEFAULTS, g: s.g, ...blur }, crop: o.crop }); return lensBlur(drawn(s, w, h, e.crop), w, h, e, { scale: w / s.rw, photo: [s.rw, s.rh], ...o }); };

test('模糊: the background loses its detail, the person is left exactly as it was, and its colour does not run into the background', () => {
  const s = shot(400, 300), w = 400, h = 300, plain = drawn(s, w, h), out = blurred(s, w, h, { amount: 60 });
  assert.equal(stripes(plain, w, 20, 20, 140), 150);
  assert.ok(stripes(out, w, 20, 20, 140) < 25, `far above the feet the stripes are gone: ${stripes(out, w, 20, 20, 140)}`);
  for (const [x, y] of [[200, 130], [170, 70], [230, 200]]) assert.deepEqual(pix(out, w, x, y), RED, 'inside the person');
  for (const [x, y] of [[150, 100], [250, 100], [200, 50]]) { const c = pix(out, w, x, y); assert.ok(Math.abs(c[0] - c[1]) < 14, `no red right next to the person: ${c}`); }
  // the ground at the feet is as far away as the person: it keeps most of its detail; further up less and less
  const near = stripes(out, w, 209, 20, 140), mid = stripes(out, w, 150, 20, 140), far = stripes(out, w, 20, 20, 140);
  assert.ok(near > 70 && near > mid && mid > far, `at the feet ${near}, half way up ${mid}, far up ${far}`);
  assert.ok(stripes(out, w, 290, 20, 140) < near, 'in front of the feet it gets blurred again');
});

test('模糊: nothing at 0, more with more; a person cut off by the bottom of the photo has the same blur everywhere behind', () => {
  const s = shot(400, 300), w = 400, h = 300, plain = drawn(s, w, h);
  assert.deepEqual([...blurred(s, w, h, { amount: 0 })], [...plain]);
  assert.deepEqual([...lensBlur(drawn(s, w, h), w, h, newEdit(), { photo: [400, 300] })], [...plain], 'no blur in the edit');
  assert.deepEqual([...lensBlur(drawn(s, w, h), w, h, newEdit({ blur: { amount: 60, g: s.g } }))], [...plain], 'without the photo\'s size nothing can be placed');
  const left = [10, 30, 60, 100].map((amount) => stripes(blurred(s, w, h, { amount }), w, 20, 20, 140));
  assert.ok(left.every((v, i) => v <= 150 && (i === 0 || v <= left[i - 1])) && left[1] < 150 && left[0] > left[3] + 40, `less of the stripes left with more 模糊量: ${left}`);
  const cut = shot(400, 300, 1), out = blurred(cut, w, h, { amount: 60 });
  assert.ok(stripes(out, w, 20, 20, 140) < 25 && stripes(out, w, 280, 20, 140) < 25 && stripes(out, w, 150, 20, 140) < 25, 'top, middle and bottom alike');
  assert.deepEqual(pix(out, w, 200, 290), RED);
});

test('模糊: the small preview and the full-size photo show the same picture; a crop and a turn keep the blur where it was', () => {
  const s = shot(800, 600), big = blurred(s, 800, 600, { amount: 50 }), small = blurred(s, 400, 300, { amount: 50 });
  let sum = 0, n = 0;
  for (let y = 0; y < 300; y += 3) for (let x = 0; x < 400; x += 3) {
    let g = 0;
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) g += big[((y * 2 + dy) * 800 + x * 2 + dx) * 4 + 1];
    if (Math.abs(x - 200) > 46 || y < 54 || y > 216) { sum += Math.abs(g / 4 - small[(y * 400 + x) * 4 + 1]); n++; } // away from the person's own edge
  }
  assert.ok(sum / n < 6, `half size and full size differ by ${(sum / n).toFixed(2)} on average`);
  // the upper left part of the photo, turned a quarter: what was far above the feet is still the most blurred, the person is still sharp
  const crop = rotate90(normCrop({ cx: 0.35, cy: 0.35, w: 0.6, h: 0.6 }), 800, 600), w = 360, h = 480, m = cropMatrix(crop, 800, 600);
  const out = blurred(s, w, h, { amount: 50 }, { crop, scale: 0.6 * 800 / 480 }), plain = drawn(s, w, h, crop);
  let inside = 0, kept = 0, sky = 0, skyChanged = 0;
  for (let y = 4; y < h - 4; y += 3) for (let x = 4; x < w - 4; x += 3) {
    const fu = (x + 0.5) / w, fv = (y + 0.5) / h, u = m[0] * fu + m[2] * fv + m[4], v = m[1] * fu + m[3] * fv + m[5], same = pix(out, w, x, y).join() === pix(plain, w, x, y).join();
    if (u > 0.43 && u < 0.57 && v > 0.24 && v < 0.6) { inside++; if (same) kept++; }
    if (v < 0.15 && (u < 0.3)) { sky++; if (!same) skyChanged++; }
  }
  assert.ok(inside > 50 && kept === inside, `the person under a crop and a turn: ${kept} of ${inside} pixels untouched`);
  assert.ok(sky > 50 && skyChanged > sky * 0.9, `the background far from the feet: ${skyChanged} of ${sky} blurred`);
});

test('模糊: 柔和 is another picture than 圆形, and 高光 makes a bright point in the background bigger', () => {
  const s = shot(400, 300), w = 400, h = 300;
  const disc = blurred(s, w, h, { amount: 40, shape: 'disc' }), soft = blurred(s, w, h, { amount: 40, shape: 'soft' });
  let differ = 0;
  for (let i = 0; i < disc.length; i += 4) if (Math.abs(disc[i] - soft[i]) > 1) differ++;
  assert.ok(differ > 2000 && stripes(soft, w, 20, 20, 140) < 60, `${differ} pixels differ`);
  assert.deepEqual(BLUR_SHAPES.map((x) => x.id), ['disc', 'soft']);
  // a lamp: a small white square on a dark wall, far above the person
  const lamp = { ...shot(400, 300), at: (u, v) => (u >= 0.4 && u < 0.6 && v >= 0.2 && v < 0.7 ? RED : Math.abs(u - 0.2) < 0.008 && Math.abs(v - 0.1) < 0.01 ? [255, 255, 255] : [30, 30, 30]) };
  const light = (px) => { let t = 0; for (let y = 10; y < 50; y++) for (let x = 55; x < 105; x++) t += px[(y * w + x) * 4 + 1] - 30; return t; };
  const without = light(blurred(lamp, w, h, { amount: 60, boost: 0 })), withIt = light(blurred(lamp, w, h, { amount: 60, boost: 100 }));
  assert.ok(without > 0 && withIt > without * 1.5, `the lamp's light: ${without} → ${withIt}`);
});

test('模糊 in an edit: kept with it, its own group, tied to this photo, part of the finished picture', () => {
  const s = shot(400, 300), e = withBlur(newEdit(), { amount: 70, g: s.g });
  assert.deepEqual(e.blur, { amount: 70, shape: 'disc', boost: 0, g: s.g });
  assert.ok(!('blur' in newEdit()) && !('blur' in withBlur(e, null)) && !('blur' in newEdit({ blur: { amount: 50 } })) && cleanBlur({ amount: 50, g: { w: 0, h: 3, rle: '' } }) === null);
  assert.deepEqual([cleanBlur({ amount: 400, shape: 'star', boost: -3, g: s.g }).amount, cleanBlur({ amount: 400, shape: 'star', boost: -3, g: s.g }).shape, cleanBlur({ g: s.g }).amount], [100, 'disc', 50]);
  assert.equal(withValue(e, 'Exposure2012', 1).blur.g, s.g, 'another slider leaves it alone');
  assert.ok(!sameEdit(e, newEdit()) && !sameEdit(e, withBlur(e, { ...e.blur, amount: 71 })) && sameEdit(e, newEdit(JSON.parse(JSON.stringify(e)))), 'saved and read again: the same edit');
  assert.ok(blurKey(newEdit()) === '' && blurKey(withBlur(e, { ...e.blur, amount: 0 })) === '' && blurKey(e) !== blurKey(withBlur(e, { ...e.blur, boost: 5 })) && blurKey(e) === blurKey(withValue(e, 'Exposure2012', 1)));
  assert.ok(isEdited(e) && groupEdited(e, 'blur') && !groupEdited(resetGroup(e, 'blur'), 'blur') && !('blur' in resetAdjustments(e)));
  assert.ok(GROUPS.some((g) => g.id === 'blur') && !COPY_GROUPS.some((g) => g.id === 'blur') && !COPY_DEFAULT.includes('blur'));
  assert.ok(!('blur' in pasteSettings(newEdit(), copySettings(e, GROUPS.map((g) => g.id)))), 'the shape of these people is of no use on another photo');
  assert.equal(pasteSettings(e, copySettings(withValue(newEdit(), 'Exposure2012', 1))).blur.g, s.g, 'pasting on top keeps it');
  const on = applyPreset(e, { id: 'warm', profile: 'warm' });
  assert.ok(on.blur.g === s.g && matchingPreset(on, [{ id: 'warm', profile: 'warm' }]) === 'warm' && !toXmp(e).includes('blur'));
  const a = drawn(s, 400, 300), b = drawn(s, 400, 300), c = drawn(s, 400, 300);
  renderEdit(a, 400, 300, newEdit(), { photo: [400, 300] }); renderEdit(b, 400, 300, e, { photo: [400, 300] }); renderEdit(c, 400, 300, e);
  const seen = [a, b, c].map((px) => stripes(px, 400, 20, 20, 140));
  assert.ok(seen[0] > 120 && seen[1] < 40 && seen[2] > 120, `stripes left: without 模糊 ${seen[0]}, with it ${seen[1]}, with it but no photo size ${seen[2]}`);
});

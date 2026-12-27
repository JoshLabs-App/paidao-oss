import test from 'node:test';
import assert from 'node:assert/strict';
import { runsOf, seriesIn, signature, apart, detailOf, greyOf, judge, eyesShut, planSaid, daysLeft, hasOriginal, originalName, BIN_MS, GAP_MS } from '../core/series.js';

const T = 1.7e12;
const shot = (id, secs, more = {}) => ({ id, type: 'photo', created: T - secs * 1000, raw: {}, exif: {}, ...more });
const ids = (list) => list.map((s) => s.map((x) => x.id));

test('photos taken quickly one after another and looking alike are a series', () => {
  const items = [shot(9, 0), shot(8, 2), shot(7, 4), shot(6, 300), shot(5, 302), shot(4, 304), shot(3, 306), shot(2, 900), shot(1, 902)];
  assert.deepEqual(ids(runsOf(items)), [[9, 8, 7], [6, 5, 4, 3]], 'two are not enough');
  const sig = { a: [0, 0, 0], b: [90, 90, 90] };
  assert.deepEqual(ids(seriesIn(items, (it) => (it.id > 6 ? sig.a : it.id === 6 ? sig.b : sig.a))), [[9, 8, 7], [5, 4, 3]], 'the odd one out is left on its own');
  assert.deepEqual(seriesIn(items, () => null), [], 'nothing is grouped that could not be looked at');
});
test('exactly the longest gap still belongs together; added, made and sorted photos and videos never do', () => {
  assert.equal(runsOf([shot(3, 0), shot(2, GAP_MS / 1000), shot(1, 2 * GAP_MS / 1000)]).length, 1);
  for (const no of [{ imported: true }, { made: '排版' }, { sorted: true }, { type: 'video' }, { raw: undefined }, { exif: undefined }]) assert.deepEqual(runsOf([shot(3, 0), shot(2, 1, no), shot(1, 2)]), [], JSON.stringify(no));
});

const W = 96, H = 72;
const picture = (fn) => { const d = new Uint8ClampedArray(W * H * 4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = fn(x, y); d.set([...(Array.isArray(v) ? v : [v, v, v]), 255], (y * W + x) * 4); } return d; };
test('a brighter exposure looks alike, another scene does not', () => {
  const a = signature(picture((x, y) => (x > y ? 160 : 60)), W, H), lit = signature(picture((x, y) => (x > y ? 185 : 85)), W, H), other = signature(picture((x, y) => (x > y ? 60 : 160)), W, H);
  assert.ok(apart(a, lit) < 2); assert.ok(apart(a, other) > 40); assert.equal(apart(a, [1]), Infinity);
});
test('a blurred picture has less detail, and a sharp subject counts in front of a soft background', () => {
  const sharp = greyOf(picture((x, y) => ((x >> 1) + (y >> 1)) % 2 * 200)), soft = greyOf(picture((x) => 100 + 60 * Math.sin(x / 9)));
  const subject = greyOf(picture((x, y) => (x > 30 && x < 66 && y > 18 && y < 54 ? ((x >> 1) + (y >> 1)) % 2 * 200 : 100)));
  assert.ok(detailOf(soft, W, H) < 0.1 * detailOf(sharp, W, H));
  assert.ok(detailOf(subject, W, H) > 0.6 * detailOf(sharp, W, H));
  assert.ok(detailOf(subject, W, H, { x0: 0, y0: 0, x1: 0.25, y1: 1 }) < 0.1 * detailOf(sharp, W, H));
});

test('the sharpest one is suggested once all are measured; a closed eye is never', () => {
  assert.deepEqual(judge([{ whole: 10 }, null, { whole: 3 }]), { best: -1, marks: ['', '', 'soft'] });
  assert.deepEqual(judge([{ whole: 10 }, { whole: 14 }, { whole: 3 }]), { best: 1, marks: ['', '', 'soft'] });
  assert.deepEqual(judge([{ whole: 10, face: 5 }, { whole: 14, face: 9, shut: true }, { whole: 3, face: 7 }]), { best: 2, marks: ['', 'shut', ''] });
  assert.equal(judge([{ whole: 10 }, { whole: 10.1 }, { whole: 10 }]).best, -1, 'all the same: nothing to suggest');
  assert.deepEqual(judge([{ whole: 0 }, { whole: 0 }]).marks, ['', '']);
});
test('eyes: both closed, and only those of the largest face', () => {
  const face = (w, l, r) => ({ points: [{ x: 0, y: 0 }, { x: w, y: 1 }], shapes: [{ categoryName: 'eyeBlinkLeft', score: l }, { categoryName: 'eyeBlinkRight', score: r }] });
  assert.equal(eyesShut([face(0.5, 0.8, 0.7)]), true);
  assert.equal(eyesShut([face(0.5, 0.8, 0.1)]), false);
  assert.equal(eyesShut([face(0.1, 0.9, 0.9), face(0.5, 0.1, 0.1)]), false);
  assert.equal(eyesShut([]), false);
});
test('what the button says, the days left, the copy of the original', () => {
  assert.equal(planSaid(1, 10), '留 1 张，收走 9 张'); assert.equal(planSaid(3, 3), '3 张都留下'); assert.equal(planSaid(0, 3), '先点「留这张」');
  assert.equal(daysLeft(T, T), 30); assert.equal(daysLeft(T, T + 29.5 * 864e5), 1); assert.equal(daysLeft(T, T + BIN_MS + 5), 0);
  const p = shot(1, 0, { preset: 'mono' });
  assert.equal(hasOriginal(p), true);
  assert.equal(hasOriginal({ ...p, preset: 'natural' }), false);
  assert.equal(hasOriginal({ ...p, preset: 'natural', edited: true }), true);
  assert.equal(hasOriginal({ ...p, imported: true }), false);
  assert.equal(originalName('paidao-1.jpg'), 'paidao-1-original.jpg');
});

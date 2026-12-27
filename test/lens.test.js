import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyLens, pickLenses, zoomStops, splitZoom, cropRect, cropLandmarks, outputSize, lensKey, maxZoom, minZoom, equivMm, currentMm, lensesOf } from '../core/lens.js';

const IPHONE = [
  { deviceId: 'f', label: 'Front Camera' },
  { deviceId: 'b', label: 'Back Camera' },
  { deviceId: 'u', label: 'Back Ultra Wide Camera' },
  { deviceId: 't', label: 'Back Telephoto Camera' },
  { deviceId: 'tri', label: 'Back Triple Camera' },
  { deviceId: 'dw', label: 'Back Dual Wide Camera' },
];
const ANDROID = [
  { deviceId: 'a0', label: 'camera2 0, facing back' },
  { deviceId: 'a1', label: 'camera2 1, facing front' },
  { deviceId: 'a2', label: 'camera2 2, facing back' },
];

test('lens labels are recognised on iPhone and Android', () => {
  assert.deepEqual(classifyLens('Back Ultra Wide Camera'), { facing: 'environment', kind: 'ultra' });
  assert.deepEqual(classifyLens('Back Telephoto Camera'), { facing: 'environment', kind: 'tele' });
  assert.deepEqual(classifyLens('Back Triple Camera'), { facing: 'environment', kind: 'virtual' });
  assert.deepEqual(classifyLens('Front Camera'), { facing: 'user', kind: 'wide' });
  assert.deepEqual(classifyLens('camera2 0, facing back'), { facing: 'environment', kind: 'wide' });
  assert.deepEqual(classifyLens('camera2 2, facing back'), { facing: 'environment', kind: 'unknown' });
  assert.deepEqual(classifyLens(''), { facing: null, kind: 'unknown' });
});

// what the Android app reads from a Galaxy S23 Ultra (NativeCamera / MainActivity.cameras)
const L13 = { f: 2.2, w: 5.6, h: 4.2 }, L23 = { f: 6.3, w: 9.792, h: 7.344 }, L70 = { f: 7.9, w: 4.0858, h: 3.0643 }, L230 = { f: 27.2, w: 4.0858, h: 3.0643 };
const S23 = [
  { id: '0', facing: 'environment', ...L23, lenses: [L13, L23, L70, L230] },
  { id: '1', facing: 'user', f: 3.3, w: 4.48, h: 3.36, lenses: [] },
  { id: '2', facing: 'environment', ...L13, lenses: [] },
  { id: '3', facing: 'user', f: 3.3, w: 3.799, h: 2.8493, lenses: [] },
];
// the order and the names the page gets inside the Android app: the ultra-wide comes first
const S23_PAGE = [[1, 'front'], [3, 'front'], [2, 'back'], [0, 'back']].map(([n, side]) => ({ deviceId: `s${n}`, label: `camera ${n}, facing ${side}` }));

test('focal lengths are the 35 mm equivalents printed on the phone', () => {
  assert.deepEqual([L13, L23, L70, L230].map(equivMm), [13, 23, 70, 230]);
  assert.equal(equivMm(S23[1]), 26);
});

test('iPhone back: 13 / 24 / 35 / 50 / 长焦, virtual cameras skipped', () => {
  const l = pickLenses(IPHONE, 'environment');
  assert.equal(l.main.deviceId, 'b');
  assert.equal(l.ultra.deviceId, 'u');
  assert.equal(l.tele.deviceId, 't');
  assert.deepEqual(l.extra, []);
  const st = zoomStops(l, null);
  assert.deepEqual(st.map((s) => s.label), ['13', '24', '35', '50', '长焦']);
  assert.deepEqual(st.map((s) => s.lens), ['ultra', 'main', 'main', 'main', 'tele']);
  assert.deepEqual(st.map((s) => s.real), [true, true, false, false, true]);
  assert.equal(currentMm(l, 'tele', 1), null); // a browser does not say how long it is
  assert.equal(currentMm(l, 'main', 2), 48);
  assert.equal(lensKey(l, 'u'), 'ultra');
  assert.equal(lensKey(l, 'b'), 'main');
  assert.equal(lensKey(l, null), 'main');
  assert.equal(classifyLens('后置双广角相机').kind, 'virtual');
});

test('the main camera is found by its number, not by coming first', () => {
  assert.equal(pickLenses(S23_PAGE, 'environment').main.deviceId, 's0'); // names only
  const l = pickLenses(S23_PAGE, 'environment', S23);
  assert.deepEqual([l.main.deviceId, l.main.mm, l.ultra.deviceId, l.ultra.mm], ['s0', 23, 's2', 13]);
  assert.deepEqual(zoomStops(l, null).map((s) => s.label), ['13', '23', '35', '50', '70']);
  const f = pickLenses(S23_PAGE, 'user', S23);
  assert.equal(f.main.deviceId, 's1');
  assert.deepEqual(f.extra, []); // the second front entry is the same lens cut tighter
  assert.deepEqual(zoomStops(f, null).map((s) => s.label), ['26', '35', '50', '70']);
});

test('the app camera reaches every real lens by zooming', () => {
  const l = lensesOf(S23[0]);
  const st = zoomStops(l, { min: 0.6, max: 10 }, S23[0].lenses);
  assert.deepEqual(st.map((s) => [s.label, s.real]), [['13', true], ['23', true], ['35', false], ['50', false], ['70', true], ['230', true]]);
  assert.deepEqual(st.map((s) => +s.zoom.toFixed(2)), [0.6, 1, 1.52, 2.17, 3, 10]);
  assert.ok(st.every((s) => s.lens === 'main'));
  assert.deepEqual(st.map((s) => s.id), ['ultra', 'z1', 'mm35', 'z2', 'tele', 'tele2']);
});

test('front camera and Android extra lenses in a browser', () => {
  const f = pickLenses(IPHONE, 'user');
  assert.equal(f.main.deviceId, 'f');
  assert.deepEqual(zoomStops(f, null).map((s) => s.label), ['24', '35', '50', '70']);
  const a = pickLenses(ANDROID, 'environment');
  assert.equal(a.main.deviceId, 'a0');
  assert.deepEqual(a.extra.map((d) => d.deviceId), ['a2']);
  const st = zoomStops(a, { min: 0.6, max: 8 });
  assert.deepEqual(st.map((s) => s.label), ['14', '24', '35', '50', '70', '镜头2']);
  assert.equal(st[0].zoom, 0.6);
  // desktop webcam with no facing in the label still gets a main camera
  assert.equal(pickLenses([{ deviceId: 'w', label: 'HD Webcam' }], 'user').main.deviceId, 'w');
});

test('zoom splits into camera zoom and digital crop', () => {
  assert.deepEqual(splitZoom(2, null), { hw: null, digital: 2 });
  assert.deepEqual(splitZoom(0.5, null), { hw: null, digital: 1 });
  assert.deepEqual(splitZoom(3, { min: 1, max: 8 }), { hw: 3, digital: 1 });
  assert.deepEqual(splitZoom(16, { min: 1, max: 8 }), { hw: 8, digital: 2 });
  assert.equal(splitZoom(100, null).digital, 5);
  assert.equal(maxZoom(null), 5);
  assert.equal(maxZoom({ min: 1, max: 8 }), 10);
  assert.equal(minZoom({ min: 0.6, max: 8 }), 0.6);
  assert.equal(minZoom(null), 1);
});

test('crop rect is centred, keeps the output aspect, shrinks with digital zoom', () => {
  const full = cropRect(1920, 1080, 1280, 720, 1);
  assert.deepEqual(full, { x: 0, y: 0, w: 1, h: 1 });
  const z2 = cropRect(1920, 1080, 1280, 720, 2);
  assert.deepEqual(z2, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
  // a 4:3 camera into a 16:9 recording: crop top and bottom
  const r = cropRect(1440, 1080, 1280, 720, 1);
  assert.equal(r.w, 1);
  assert.ok(Math.abs(r.h - 0.75) < 1e-9 && Math.abs(r.y - 0.125) < 1e-9);
  assert.deepEqual(outputSize(1920, 1080), { w: 1280, h: 720 });
  assert.deepEqual(outputSize(640, 480), { w: 640, h: 480 });
});

test('landmarks map into the cropped frame', () => {
  const lm = [{ x: 0.5, y: 0.5, z: -0.1, visibility: 0.9 }, { x: 0.25, y: 0.75, z: 0.2 }, { x: 0.1, y: 0.1 }];
  assert.equal(cropLandmarks(lm, { x: 0, y: 0, w: 1, h: 1 }), lm);
  const out = cropLandmarks(lm, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
  assert.deepEqual(out[0], { x: 0.5, y: 0.5, z: -0.2, visibility: 0.9 });
  assert.deepEqual(out[1], { x: 0, y: 1, z: 0.4 });
  assert.ok(out[2].x < 0 && out[2].y < 0); // now outside the picture
});

import { frameSize, RATIOS, RATIO_ORDER, ratioName } from '../core/lens.js';
test('picture shapes: the largest crop of that shape inside the camera frame', () => {
  assert.deepEqual(Object.keys(RATIOS), ['1:1', '3:4', '9:16']);
  assert.deepEqual(RATIO_ORDER, ['1:1', '3:4', '9:16', 'full']);
  assert.equal(ratioName('full'), '全屏'); assert.equal(ratioName('full', true), '全屏');
  assert.deepEqual(['3:4', '9:16', '1:1'].map((r) => ratioName(r, true)), ['4:3', '16:9', '1:1']); // a phone on its side
  // 全屏: the app passes the screen's own shape as a number
  assert.deepEqual(frameSize(1080, 1920, 390 / 844), { w: 592, h: 1280 });
  assert.deepEqual(frameSize(1920, 1080, '3:4'), { w: 810, h: 1080 }); // landscape webcam → portrait crop
  assert.deepEqual(frameSize(1080, 1920, '3:4'), { w: 960, h: 1280 }); // portrait phone: 1080×1440, long side capped at 1280
  assert.deepEqual(frameSize(1080, 1920, '9:16'), { w: 720, h: 1280 });
  assert.deepEqual(frameSize(1080, 1920, '1:1'), { w: 1080, h: 1080 });
  assert.deepEqual(frameSize(1920, 1080, 'nope'), { w: 1280, h: 720 });
});

test('iPhone app: cameras are matched by name, and the one with several lenses gives a button per lens', () => {
  const o = (f, more = {}) => ({ f, w: 36, h: 27, ...more });
  const wide = 18 / Math.tan((68.7 / 2) * Math.PI / 180); // about 26 mm
  const all = { id: '后置双广角相机', label: '后置双广角相机', facing: 'environment', ...o(wide), lenses: [o(wide / 2), o(wide)] };
  const zooms = zoomStops(lensesOf(all), { min: 0.5, max: 10 }, all.lenses).filter((s) => s.real);
  assert.deepEqual(zooms.map((s) => [s.mm, s.zoom]), [[13, 0.5], [26, 1]]);
  const front = pickLenses([{ deviceId: 'f', label: '前置相机' }], 'user', [{ label: '前置相机', lenses: [], ...o(23) }]);
  assert.equal(front.main.deviceId, 'f');
  assert.ok(front.main.mm > 20);
});

import { knownMm } from '../core/lens.js';
test('a photo\'s data names a focal length only when the phone has said which lens it is', () => {
  const guessed = pickLenses([{ deviceId: 'a', label: 'camera2 0, facing back' }], 'environment');
  assert.equal(currentMm(guessed, 'main', 1), 24); // on the button: what most phones have
  assert.equal(knownMm(guessed, 'main', 1), null);
  const told = { main: { mm: 26 }, ultra: { mm: 13 }, tele: null, extra: [{ mm: 77 }] };
  assert.equal(knownMm(told, 'main', 2), 52); assert.equal(knownMm(told, 'ultra', 1), 13);
  assert.equal(knownMm(told, 'lens2', 1), 77); assert.equal(knownMm(told, 'tele', 1), null);
});

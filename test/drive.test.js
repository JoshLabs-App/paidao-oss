// The shutter's arithmetic (core/drive.js): settings, the clock of 连拍 / 间隔拍摄, what is cut out of the
// camera's picture and which way up, how a video is recorded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TIMERS, INTERVALS, BURST_MAX, BURST_GAP, driveOf, photoSet, videoSet, videoRate, megabytesAMinute, Ticker, PHOTO_LONG,
  photoSize, rectOnPhoto, photoFits, uprightMatrix, shotTurn, cutOf,
} from '../core/drive.js';
import { holdFromDown, downFromAngles } from '../core/hold.js';

test('settings: whatever was kept, what comes out can be used', () => {
  assert.deepEqual(driveOf(undefined), { timer: 0, every: 0 });
  assert.deepEqual(driveOf({ timer: 5, every: 10 }), { timer: 5, every: 10 });
  assert.deepEqual(driveOf({ timer: '3', every: -1 }), { timer: 0, every: 0 });
  assert.deepEqual(photoSet({ full: 1, mirror: false, light: 'laser' }), { full: false, mirror: false, light: 'off' });
  assert.deepEqual(photoSet(null), { full: false, mirror: true, light: 'off' });
  assert.deepEqual(videoSet({ size: 2160, fps: 60, quality: 'toString' }), { size: 720, fps: 60, quality: 'std', sound: true });
  assert.ok(TIMERS[0] === 0 && INTERVALS[0] === 0 && INTERVALS.every((x, i) => !i || x >= 2));
});

test('a video as at the start is recorded as before; more pictures and larger ones get more', () => {
  const std = videoSet(null);
  assert.equal(videoRate(std), 6e6);
  assert.equal(megabytesAMinute(std), 46);
  assert.ok(megabytesAMinute({ ...std, sound: false }) < 46);
  assert.ok(videoRate({ ...std, size: 1080 }) > 6e6 && videoRate({ ...std, size: 1080, fps: 60 }) > videoRate({ ...std, size: 1080 }));
  assert.equal(videoRate({ ...std, quality: 'best' }), 24e6);
  assert.equal(videoRate({ ...std, fps: 24 }), 6e6);
});

test('间隔拍摄 keeps to its clock: the first at once, a late one moves nothing, missed ones are not made up for', () => {
  const t = new Ticker(2000, 1000), taken = [];
  for (let now = 1000; now < 12000; now += 16) if (now < 5000 || now > 8500) if (t.due(now)) taken.push(now); // the page stood still from 5 to 8.5 s
  assert.equal(taken[0], 1000);
  assert.equal(taken.length, 5);
  assert.ok(taken.slice(1).every((x) => [3000, 7000, 9000, 11000].some((want) => x - want >= 0 && x - want < 1520)), taken.join());
  assert.ok(taken[3] - 9000 < 20 && taken[4] - 11000 < 20, 'back on the clock');
});
test('连拍 stops by itself', () => {
  const t = new Ticker(BURST_GAP, 0, BURST_MAX);
  let n = 0;
  for (let now = 0; now < 60000; now += 16) if (t.due(now)) n++;
  assert.equal(n, BURST_MAX); assert.ok(t.done);
});

test('how large a photo gets', () => {
  assert.deepEqual(photoSize(1440, 1920), { w: 1440, h: 1920 }); // the camera's picture as it is
  assert.deepEqual(photoSize(720, 960, 2), { w: 1440, h: 1920 }); // zoomed: enlarged again
  assert.deepEqual(photoSize(288, 384, 5), { w: 1440, h: 1920 });
  assert.deepEqual(photoSize(720, 960, 1), { w: 720, h: 960 }); // a small camera is not blown up
  assert.deepEqual(photoSize(6144, 8160), { w: 3084, h: PHOTO_LONG }); // 50 million pixels: too many for a phone's memory
  assert.deepEqual(photoSize(2000, 3000, 3), { w: 2000, h: 3000 });
});

test('the place of the viewfinder in a photo of another shape', () => {
  const all = { x: 0, y: 0, w: 1, h: 1 }, near = (a, b) => { for (const k of 'xywh') assert.ok(Math.abs(a[k] - b[k]) < 1e-9, `${k}: ${a[k]} ≠ ${b[k]}`); };
  near(rectOnPhoto(all, 3 / 4, 3 / 4), all);
  near(rectOnPhoto(all, 9 / 16, 3 / 4), { x: 0.125, y: 0, w: 0.75, h: 1 }); // the video is the middle of the sensor: 9:16 out of 3:4
  near(rectOnPhoto(all, 3 / 4, 9 / 16), { x: 0, y: 0.125, w: 1, h: 0.75 });
  near(rectOnPhoto({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, 9 / 16, 3 / 4), { x: 0.3125, y: 0.25, w: 0.375, h: 0.5 }); // zoomed in twice, still in the middle
  // the part keeps its shape
  const r = { x: 0.1, y: 0.3, w: 0.6, h: 0.4 }, q = rectOnPhoto(r, 0.75, 1.5);
  assert.ok(Math.abs((r.w * 0.75) / r.h - (q.w * 1.5) / q.h) < 1e-9);
});
test('which full-size photos can be used', () => {
  const live = { w: 1440, h: 1920 };
  assert.ok(photoFits(live, { w: 3000, h: 4000 }));
  assert.ok(!photoFits(live, { w: 4000, h: 3000 }), 'one that lies on its side');
  assert.ok(!photoFits(live, { w: 600, h: 800 }), 'one that is smaller than the video');
  assert.ok(photoFits({ w: 1000, h: 1000 }, { w: 4000, h: 3000 }), 'a square says nothing about sides');
});

/** Where a point of the picture (0..1) comes to lie in the upright one. */
function lands(x, y, w, h, turn, mirror) {
  const { W, H, m: [a, b, c, d, e, f] } = uprightMatrix(w, h, turn, mirror), px = (x - 0.5) * w, py = (y - 0.5) * h;
  return [(a * px + c * py + e) / W, (b * px + d * py + f) / H].map((v) => +v.toFixed(6) + 0);
}
test('turning and mirroring: where the corners go', () => {
  assert.deepEqual(lands(0, 0, 400, 300, 0, false), [0, 0]);
  assert.deepEqual(lands(0, 0, 400, 300, 0, true), [1, 0]);
  assert.deepEqual(lands(0, 0, 400, 300, 90, false), [1, 0]); // clockwise: the upper left corner goes to the upper right
  assert.deepEqual(lands(1, 0, 400, 300, 90, false), [1, 1]);
  assert.deepEqual(lands(0, 0, 400, 300, 270, false), [0, 1]);
  assert.deepEqual(lands(1, 0, 400, 300, 90, true), [1, 0]); // mirrored first, then turned
  const { W, H } = uprightMatrix(400, 300, 90, false);
  assert.deepEqual([W, H], [300, 400]);
});
test('a scene photographed sideways stands upright, also in a selfie, mirrored or not', () => {
  // the phone's right edge is down: on its screen the scene's top is on the left
  const held = holdFromDown(downFromAngles(0, 88)).turn;
  assert.equal(held, 90);
  const top = (x, y, turn, mirror) => lands(x, y, 300, 400, turn, mirror)[1];
  assert.equal(top(0, 0.5, shotTurn(held, false, false), false), 0); // back camera: the left of the picture comes to the top
  // front camera: the camera's picture is the other way round than the screen, so the scene's top is on the picture's right
  assert.equal(top(1, 0.5, shotTurn(held, true, true), true), 0);
  assert.equal(top(1, 0.5, shotTurn(held, true, false), false), 0);
  assert.equal(shotTurn(0, true, false), 0);
});
test('what is cut out of the camera\'s picture', () => {
  assert.deepEqual(cutOf({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, 1440, 1920, { digital: 2, turn: 90 }), { x: 360, y: 480, w: 720, h: 960, W: 1440, H: 1920, turn: 90, mirror: false });
});

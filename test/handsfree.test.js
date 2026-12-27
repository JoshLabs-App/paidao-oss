import test from 'node:test';
import assert from 'node:assert/strict';
import { SoundTrigger, GestureHold, FaceAuto, tooClose, readFace, loudness } from '../core/handsfree.js';
import { shutterSound, SHUTTERS, SILENT } from '../web/shutter.js';

/** Feed [db, ms] pieces, 35 ms a step; returns the times it went off. */
function hear(pieces, deaf = () => false) {
  const s = new SoundTrigger(), hits = [];
  let t = 0;
  for (const [db, ms] of pieces) for (const end = t + ms; t < end; t += 35) if (s.update(db + 2 * Math.sin(t), t, deaf(t))) hits.push(t);
  return hits;
}

test('声音: a clap in a quiet room goes off once', () => {
  assert.equal(hear([[-60, 2000], [-15, 80], [-60, 1500]]).length, 1);
});
test('声音: a shout over a noisy street goes off, the street itself does not', () => {
  assert.equal(hear([[-38, 8000]]).length, 0);
  assert.equal(hear([[-38, 8000], [-10, 400], [-38, 1000]]).length, 1);
});
test('声音: ordinary talk, a soft tap and the opening of the microphone do not', () => {
  assert.equal(hear([[-60, 2000], [-42, 300], [-55, 200], [-40, 500], [-60, 500]]).length, 0, 'quiet talk stays under the least level');
  assert.equal(hear([[-90, 100], [-15, 100], [-60, 1000]]).length, 0, 'the first moment is only for learning the room');
});
test('声音: one long loud noise is one photo at most', () => {
  assert.equal(hear([[-60, 2000], [-15, 6000]]).length, 1);
});
test('声音: deaf while the phone itself beeps or talks', () => {
  assert.equal(hear([[-60, 2000], [-15, 600], [-60, 1000]], (t) => t >= 1980 && t < 2900).length, 0);
});
test('loudness: full-scale square wave is 0 dB, silence is very low', () => {
  assert.ok(Math.abs(loudness(new Float32Array(64).fill(1))) < 1e-6);
  assert.ok(loudness(new Float32Array(64)) < -90);
});

test('手势: held half a second goes off once, a short flicker of the model does not restart it', () => {
  const g = new GestureHold(), hits = [];
  for (let t = 0; t < 3000; t += 100) if (g.update(t !== 300, t)) hits.push(t);
  assert.deepEqual(hits, [500]);
  for (let t = 3000; t < 4000; t += 100) g.update(false, t);
  for (let t = 4000; t < 5000; t += 100) if (g.update(true, t)) hits.push(t);
  assert.deepEqual(hits, [500, 4500], 'hand down and up again: once more');
});
test('手势: a hand passing by does nothing', () => {
  const g = new GestureHold();
  for (let t = 0; t < 3000; t += 100) assert.equal(g.update(t % 1000 < 300, t), false);
});

const face = (o = {}) => ({ x: 0.5, y: 0.4, w: 0.2, front: true, open: true, smile: false, inside: true, ...o });
/** at(t) gives the faces; returns the times a photo was taken. */
function watch(at, ms) {
  const a = new FaceAuto(), hits = [];
  for (let t = 0; t <= ms; t += 100) if (a.update(at(t), t)) hits.push(t);
  return hits;
}
test('自动: looking at the camera and still for a second; the same pose is not taken again', () => {
  assert.deepEqual(watch(() => [face()], 20000), [1000]);
});
test('自动: a smile makes it quicker', () => assert.deepEqual(watch(() => [face({ smile: true })], 3000), [400]));
test('自动: a new pose is a new photo', () => {
  assert.deepEqual(watch((t) => [face({ x: t < 5000 ? 0.4 : 0.7 })], 9000), [1000, 6000]);
  assert.deepEqual(watch((t) => [face({ smile: t >= 5000 })], 9000), [1000, 5000]);
});
test('自动: nobody, eyes shut, turned away, cut off, far away or moving: no photo', () => {
  assert.deepEqual(watch(() => [], 5000), []);
  for (const o of [{ open: false }, { front: false }, { inside: false }, { w: 0.02 }]) assert.deepEqual(watch(() => [face(o)], 5000), [], JSON.stringify(o));
  assert.deepEqual(watch((t) => [face({ x: 0.2 + t / 10000 })], 5000), []);
  assert.deepEqual(watch(() => [face({ x: 0.3 }), face({ x: 0.7, open: false })], 5000), [], 'everyone has to be ready');
});
test('自动: right after a photo taken another way it waits for something new', () => {
  const a = new FaceAuto();
  a.taken([face()], 0);
  for (let t = 100; t < 8000; t += 100) assert.equal(a.update([face()], t), false);
});

test('自动: one missed look does not make it take the same pose again', () => {
  assert.deepEqual(watch((t) => (t % 2000 < 500 ? [] : [face()]), 20000), [1500]);
});
test('a closer look that cuts a face off or is filled by it does not count', () => {
  const box = (x0, y0, x1, y1) => [{ x: x0, y: y0 }, { x: x1, y: y1 }];
  assert.equal(tooClose(box(0.3, 0.3, 0.6, 0.7)), false);
  for (const b of [box(-0.1, 0.3, 0.4, 0.7), box(0.3, 0.3, 0.6, 1.02), box(0.1, 0.1, 0.9, 0.9)]) assert.equal(tooClose(b), true);
});
test('笑容: only a smile, once for each smile; everyone has to smile', () => {
  const run = (at, ms) => { const a = new FaceAuto(), hits = []; for (let t = 0; t <= ms; t += 100) if (a.update(at(t), t, true)) hits.push(t); return hits; };
  assert.deepEqual(run(() => [face()], 8000), [], 'not smiling: never');
  assert.deepEqual(run((t) => [face({ smile: t >= 2000 })], 12000), [2400], 'one smile, one photo');
  assert.deepEqual(run((t) => [face({ smile: t < 2000 || t > 6000 })], 12000), [400, 6500], 'smile again: another');
  assert.deepEqual(run(() => [face({ x: 0.3, smile: true }), face({ x: 0.7 })], 5000), []);
});

test('快门声: each is short, clean, ends in silence and is the same every time; no two are alike', () => {
  const all = Object.keys(SHUTTERS).map((id) => {
    const { secs, peak } = SHUTTERS[id];
    for (const rate of [44100, 48000]) {
      const s = shutterSound(id, rate);
      assert.equal(s.length, Math.round(rate * secs));
      assert.ok(s.every(Number.isFinite) && Math.abs(s.reduce((m, v) => Math.max(m, Math.abs(v)), 0) - peak) < 1e-6, `${id} does not clip`);
      assert.ok(loudness(s.subarray(s.length - rate * 0.005)) < -40, `${id} ends in silence`);
      assert.deepEqual(s, shutterSound(id, rate));
    }
    return shutterSound(id, 48000).slice(0, 5760).join();
  });
  assert.equal(new Set(all).size, all.length);
  assert.ok(!(SILENT in SHUTTERS));
});

test('readFace: straight, turned, shut eyes, smile', () => {
  const pts = (nose) => { const p = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 })); p[234] = { x: 0.4, y: 0.5 }; p[454] = { x: 0.6, y: 0.5 }; p[1] = { x: nose, y: 0.5 }; return p; };
  const s = (o) => Object.entries(o).map(([categoryName, score]) => ({ categoryName, score }));
  const f = readFace(pts(0.5), s({ mouthSmileLeft: 0.8, mouthSmileRight: 0.7 }));
  assert.ok(f.front && f.open && f.smile && f.inside && Math.abs(f.w - 0.2) < 1e-9);
  assert.equal(readFace(pts(0.43)).front, false);
  assert.equal(readFace(pts(0.5), s({ eyeBlinkLeft: 0.7 })).open, false);
});

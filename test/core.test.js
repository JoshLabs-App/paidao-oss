import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSkeleton, mirrorPose, SEGMENTS } from '../core/model.js';
import { extractFeatures } from '../core/features.js';
import { mirrorValues, compare, wrap } from '../core/score.js';
import { fromMediaPipe, fromCoco, mirrorSkeleton, JOINTS } from '../core/joints.js';
import { rng, randomProps } from './synth.js';

const close = (a, b, eps, msg) => assert.ok(Math.abs(wrap(a - b)) <= eps, `${msg}: ${a} vs ${b}`);

function randomPose(r) {
  const seg = {};
  for (const k of Object.keys(SEGMENTS)) seg[k] = (r() - 0.5) * 300;
  return { lean: (r() - 0.5) * 30, turn: (r() - 0.5) * 140, head: { yaw: (r() - 0.5) * 100, pitch: (r() - 0.5) * 60, roll: (r() - 0.5) * 40 }, seg };
}

test('features invert the body model exactly (limbs, lean, turn, head)', () => {
  const r = rng(7);
  for (let i = 0; i < 300; i++) {
    const pose = randomPose(r);
    const f = extractFeatures(buildSkeleton(pose, { cx: r() * 800, cy: 300 + r() * 800, scale: 80 + r() * 300 }));
    assert.equal(f.mode, 'full');
    close(f.values.torsoLean, pose.lean, 1e-6, 'lean');
    close(f.values.bodyTurn, Math.abs(pose.turn), 1e-6, 'turn');
    for (const k of Object.keys(SEGMENTS)) close(f.values[k], pose.seg[k], 1e-6, k);
    close(f.values.headRoll, pose.head.roll, 1e-6, 'roll');
    close(f.values.headPitch, pose.head.pitch, 1e-6, 'pitch');
    close(f.values.headYaw, pose.head.yaw, 1e-6, 'yaw');
  }
});

test('depth (z) gives body turn independent of shoulder width', () => {
  const r = rng(8);
  for (let i = 0; i < 100; i++) {
    const turn = (r() - 0.5) * 160;
    const props = randomProps(r, 0.12);
    const f = extractFeatures(buildSkeleton({ turn }, { props, depth: true }));
    close(f.values.bodyTurn, Math.abs(turn), 1e-6, 'turn with depth');
  }
});

test('features ignore image position and size', () => {
  const pose = { turn: 25, head: { yaw: 15, roll: 6 }, seg: { lUpperArm: 70, rForearm: -100 } };
  const a = extractFeatures(buildSkeleton(pose, { cx: 100, cy: 900, scale: 90 })).values;
  const b = extractFeatures(buildSkeleton(pose, { cx: 700, cy: 400, scale: 400 })).values;
  for (const k of Object.keys(a)) close(a[k], b[k], 1e-6, k);
});

test('mirroring a skeleton mirrors its features', () => {
  const r = rng(9);
  for (let i = 0; i < 100; i++) {
    const pose = randomPose(r);
    const kp = buildSkeleton(pose);
    const fm = extractFeatures(mirrorSkeleton(kp, 1000)).values;
    const expect = mirrorValues(extractFeatures(kp).values);
    for (const k of Object.keys(expect)) close(fm[k], expect[k], 1e-6, `mirror ${k}`);
    const fp = extractFeatures(buildSkeleton(mirrorPose(pose))).values;
    for (const k of Object.keys(expect)) close(fp[k], expect[k], 1e-6, `mirrorPose ${k}`);
  }
});

test('half-body (no hips) still yields upper-body features', () => {
  const kp = buildSkeleton({ head: { roll: 10, yaw: 20 }, seg: { lUpperArm: 40 } });
  for (const n of ['lHip', 'rHip', 'lKnee', 'rKnee', 'lAnkle', 'rAnkle']) kp[n].v = 0;
  const f = extractFeatures(kp);
  assert.equal(f.mode, 'upper');
  close(f.values.torsoLean, 0, 0.5, 'lean');
  close(f.values.headRoll, 10, 0.5, 'roll');
  close(f.values.lUpperArm, 40, 0.5, 'arm');
  assert.equal(f.values.lThigh, undefined);
});

test('missing shoulders means no features', () => {
  const kp = buildSkeleton({});
  kp.lShoulder.v = 0;
  assert.equal(extractFeatures(kp).ok, false);
});

test('MediaPipe and COCO adapters map the right joints', () => {
  const lm = Array.from({ length: 33 }, (_, i) => ({ x: i / 40, y: 1 - i / 40, z: -i / 100, visibility: 0.9 }));
  const kp = fromMediaPipe(lm, 1000, 500);
  assert.equal(kp.lShoulder.x, (11 / 40) * 1000);
  assert.equal(kp.rAnkle.y, (1 - 28 / 40) * 500);
  assert.equal(kp.lShoulder.z, 0.11 * 1000);
  assert.equal(kp.nose.v, 0.9);
  const off = fromMediaPipe(lm.map((p) => ({ ...p, x: 1.4 })), 100, 100);
  assert.ok(off.nose.v <= 0.2, 'out-of-frame landmarks are not trusted');
  const flat = JOINTS.flatMap((_, i) => [i, i * 2, i % 3]);
  const c = fromCoco(flat);
  assert.deepEqual([c.lEye.x, c.lEye.y, c.lEye.v], [1, 2, 0.6]);
  assert.equal(c.rEye.v, 1);
  assert.equal(c.nose.v, 0);
});

test('compare: a skeleton scores 100 against itself and less when bent', () => {
  const pose = { turn: 10, seg: { lUpperArm: 90, lForearm: 90 } };
  const f = extractFeatures(buildSkeleton(pose));
  const target = { values: f.values, rel: f.rel };
  assert.equal(compare(f, target).score, 100);
  let last = 101;
  for (const deg of [0, 20, 30, 45, 70]) {
    const g = extractFeatures(buildSkeleton({ ...pose, seg: { ...pose.seg, lUpperArm: 90 - deg } }));
    const s = compare(g, target).score;
    assert.ok(s <= last, `score falls as the arm drops (${deg}°: ${s})`);
    last = s;
  }
  assert.ok(last < 50);
});

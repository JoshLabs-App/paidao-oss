import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkFraming } from '../core/framing.js';
import { extractFeatures } from '../core/features.js';
import { buildSkeleton } from '../core/model.js';

const img = { w: 720, h: 1280 };
const at = (cx, cy, scale, pose = {}) => {
  const kp = buildSkeleton(pose, { cx, cy, scale });
  return [kp, extractFeatures(kp)];
};
const run = (args, framing = { shot: 'full' }, ctx = {}) => checkFraming(args[0], args[1], img, framing, ctx);

test('a well framed full-body shot is ok', () => {
  const r = run(at(360, 640, 320));
  assert.equal(r.ok, true, r.tip?.text);
});

test('no person', () => {
  assert.match(checkFraming(null, null, img, {}, { mode: 'helper' }).tip.text, /没看到人/);
  assert.match(checkFraming(null, null, img, {}, {}).tip.text, /站到镜头前/);
});

test('feet cut off: selfie moves away, helper steps back', () => {
  const a = at(360, 900, 260);
  assert.match(run(a).tip.text, /脚没拍到/);
  assert.match(run(a, { shot: 'full' }, { mode: 'helper' }).tip.text, /往后退一步/);
});

test('head cut off', () => {
  const r = run(at(360, 420, 260), { shot: 'full' }, { mode: 'helper' });
  assert.match(r.tip.text, /头被切掉/);
});

test('person too small', () => {
  assert.match(run(at(360, 800, 110), { shot: 'full' }, { mode: 'helper' }).tip.text, /往前走一步/);
  assert.match(run(at(360, 800, 110)).tip.text, /离手机近一点/);
});

test('off centre: helper pans the phone, selfie person steps (their own left/right)', () => {
  const right = at(560, 640, 300); // person on the image right
  assert.match(run(right, { shot: 'full' }, { mode: 'helper' }).tip.text, /手机往右移/);
  // front camera: image right is the subject's left → step to their right
  assert.match(run(right).tip.text, /往你的右边挪/);
  const left = at(160, 640, 300);
  assert.match(run(left, { shot: 'full' }, { mode: 'helper' }).tip.text, /手机往左移/);
  assert.match(run(left).tip.text, /往你的左边挪/);
});

test('rule-of-thirds target and mirrored output', () => {
  const p = at(288, 640, 320); // x = 0.4
  assert.equal(run(p, { shot: 'full', x: 0.4 }).ok, true);
  // a mirrored saved photo flips the target to 0.6
  // a mirrored saved photo flips the target to 0.6, so 0.4 in camera space is now off by 0.2
  assert.equal(run(p, { shot: 'full', x: 0.4 }, { mirroredOutput: true }).ok, false);
  assert.equal(run(at(432, 640, 320), { shot: 'full', x: 0.4 }, { mirroredOutput: true }).ok, true);
});

test('phone tilt and level from motion sensors', () => {
  const a = at(360, 640, 320);
  assert.match(run(a, { shot: 'full' }, { device: { roll: 9 } }).tip.text, /别歪/);
  assert.match(run(a, { shot: 'full' }, { mode: 'helper', device: { roll: 1, pitchDown: 30 } }).tip.text, /俯拍/);
  assert.equal(run(a, { shot: 'full' }, { device: { roll: 1, pitchDown: 5 } }).ok, true);
});

test('too much headroom', () => {
  const r = run(at(360, 860, 230), { shot: 'full' }, { mode: 'helper' });
  assert.match(r.tip.text, /头顶别留太多空/);
});

test('half-body shot only needs shoulders', () => {
  const kp = buildSkeleton({}, { cx: 360, cy: 1165, scale: 640 });
  for (const n of ['lHip', 'rHip', 'lKnee', 'rKnee', 'lAnkle', 'rAnkle']) kp[n].v = 0;
  const r = checkFraming(kp, extractFeatures(kp), img, { shot: 'half' }, {});
  assert.equal(r.ok, true, r.tip?.text);
});

test('every template can be framed, including poses that hide a foot or stand side-on', async () => {
  const { TEMPLATES } = await import('../core/templates/index.js');
  const { framedPlacement } = await import('./synth.js');
  for (const t of TEMPLATES) {
    const img = t.people === 2 ? { w: 1280, h: 960 } : { w: 720, h: 1280 };
    const at = await framedPlacement(t, t.people === 1 ? [t.pose] : t.poses, img);
    assert.ok(at, `${t.id} never gets a framing OK`);
  }
});

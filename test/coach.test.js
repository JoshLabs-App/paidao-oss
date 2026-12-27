import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Coach } from '../core/coach.js';
import { byId, skeletonFor } from '../core/templates/index.js';
import { bendOne, placement, noisy, rng } from './synth.js';

const img = { w: 720, h: 1280 };
const FPS = 30, dt = 1000 / FPS;

function run(tpl, poseAt, ms, ctx = {}, frameExtra = () => ({})) {
  const c = new Coach(tpl, { width: img.w, height: img.h, mode: 'selfie', ...ctx });
  const out = [];
  for (let t = 0; t <= ms; t += dt) {
    const p = poseAt(t);
    const people = Array.isArray(p) ? p : [p];
    out.push(c.update({ people, t, ...frameExtra(t) }));
  }
  return out;
}
const place = (tpl, pose, r) => {
  const pl = placement(tpl, img);
  const kp = skeletonFor(pose, tpl.shot, pl);
  return r ? noisy(kp, r, { px: 2 }) : kp;
};

test('holding the right pose fires the shutter after about half a second', () => {
  const tpl = byId['hand-hip'];
  const r = rng(1);
  const out = run(tpl, () => place(tpl, tpl.pose, r), 3000);
  const first = out.findIndex((o) => o.capture);
  assert.ok(first >= 0, 'captured');
  const t = out[first].t;
  assert.ok(t >= 500 && t <= 1000, `captured at ${t} ms`);
  assert.ok(out.slice(0, first).some((o) => o.speak === '很好，保持住'), 'said hold');
  assert.equal(out[first].speak, '拍到了');
  const caps = out.filter((o) => o.capture).map((o) => o.t);
  for (let i = 1; i < caps.length; i++) assert.ok(caps[i] - caps[i - 1] >= 2500, 'cooldown between shots');
});

test('a wrong pose never fires, and the tip is spoken with gaps', () => {
  const tpl = byId['hand-hip'];
  const wrong = bendOne(tpl.pose, 'lUpperArm', -40);
  const out = run(tpl, () => place(tpl, wrong, rng(2)), 10000);
  assert.equal(out.filter((o) => o.capture).length, 0);
  const spoken = out.filter((o) => o.speak);
  assert.ok(spoken.length >= 1 && spoken.length <= 3, `spoke ${spoken.length} times`);
  assert.match(spoken[0].speak, /左手臂/);
  for (let i = 1; i < spoken.length; i++) assert.ok(spoken[i].t - spoken[i - 1].t >= 2200);
});

test('moving or blinking blocks the shutter', () => {
  const tpl = byId['hand-hip'];
  const pl = placement(tpl, img);
  const moving = run(tpl, (t) => skeletonFor(tpl.pose, tpl.shot, { ...pl, cx: pl.cx + Math.sin(t / 80) * 40 }), 4000);
  assert.equal(moving.filter((o) => o.capture).length, 0, 'no shot while moving');
  assert.ok(moving.some((o) => o.tip?.id === 'hold:still'));
  const blink = run(tpl, () => place(tpl, tpl.pose), 4000, {}, () => ({ eyesOpen: false }));
  assert.equal(blink.filter((o) => o.capture).length, 0, 'no shot with eyes closed');
  assert.ok(blink.some((o) => o.tip?.id === 'hold:eyes'));
});

test('a tip that flickers frame to frame is not spoken over and over', () => {
  const tpl = byId['both-hips'];
  const a = bendOne(tpl.pose, 'lUpperArm', -45), b = bendOne(tpl.pose, 'rThigh', 40);
  const out = run(tpl, (t) => place(tpl, Math.floor(t / dt) % 2 ? a : b), 6000);
  const spoken = out.filter((o) => o.speak);
  assert.ok(spoken.length <= 3, `spoke ${spoken.length} times`);
});

test('passing for less than the hold time does not fire', () => {
  const tpl = byId['hand-hip'];
  const wrong = bendOne(tpl.pose, 'lUpperArm', -40);
  // right for 400 ms out of every 1000 ms
  const out = run(tpl, (t) => place(tpl, t % 1000 < 400 ? tpl.pose : wrong), 8000);
  assert.equal(out.filter((o) => o.capture).length, 0);
});

test('two-person: names people as seen on screen, and asks for the second person', () => {
  const tpl = byId['pair-lean'];
  const W = 1280, H = 960;
  const s = 0.34 * H * 0.8;
  const ppl = (poses) => poses.map((p, i) => skeletonFor(p, tpl.shot, { cx: W / 2 + (i - 0.5) * tpl.pair.dx * s, cy: H * 0.06 + 1.62 * s, scale: s }));
  const good = tpl.compiled.normal.people.map((p) => p.pose);
  const bentRight = [good[0], bendOne(good[1], 'rForearm', -70)];
  const c1 = new Coach(tpl, { width: W, height: H, mode: 'helper' });
  let r;
  for (let i = 0; i < 20; i++) r = c1.update({ people: ppl(bentRight), t: i * dt });
  assert.match(r.tip.text, /^右边的人：/);
  const c2 = new Coach(tpl, { width: W, height: H, mode: 'selfie', mirroredPreview: true });
  for (let i = 0; i < 20; i++) r = c2.update({ people: ppl(bentRight), t: i * dt });
  assert.match(r.tip.text, /^左边的人：/, 'mirrored selfie preview swaps the names');
  const c3 = new Coach(tpl, { width: W, height: H });
  for (let i = 0; i < 20; i++) r = c3.update({ people: ppl(good).slice(0, 1), t: i * dt });
  assert.match(r.tip.text, /两个人都要/);
  const c4 = new Coach(tpl, { width: W, height: H, mode: 'helper' });
  const far = good.map((p, i) => skeletonFor(p, tpl.shot, { cx: W / 2 + (i - 0.5) * tpl.pair.dx * s * 2.6, cy: H * 0.06 + 1.62 * s, scale: s }));
  for (let i = 0; i < 20; i++) r = c4.update({ people: far, t: i * dt });
  assert.match(r.tip.text, /靠近/);
});

test('no person in view', () => {
  const tpl = byId['cheer'];
  const out = run(tpl, () => [], 1000, { mode: 'helper' });
  assert.match(out.at(-1).tip.text, /没看到人/);
});

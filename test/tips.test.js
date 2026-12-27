import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEMPLATES, skeletonFor } from '../core/templates/index.js';
import { extractFeatures, LIMB_FEATURES } from '../core/features.js';
import { compareBest, SPEC } from '../core/score.js';
import { poseTip, tipFor } from '../core/tips.js';
import { SEGMENTS } from '../core/model.js';
import { bendOne } from './synth.js';

// Independent oracle: where does the far end of the limb have to move, in the body frame?
// Uses joint positions only, not the tip module's angle maths.
function neededMove(tplKp, nowKp, feat) {
  const [from, to] = SEGMENTS[feat];
  const f = extractFeatures(nowKp);
  const rel = (kp) => {
    const dx = kp[to].x - kp[from].x, dy = kp[to].y - kp[from].y;
    const T = extractFeatures(kp).T;
    return [(dx * f.side[0] + dy * f.side[1]) / T, (dx * f.up[0] + dy * f.up[1]) / T];
  };
  const a = rel(nowKp), b = rel(tplKp);
  return { bx: b[0] - a[0], by: b[1] - a[1] };
}

const WORD = { up: '上', down: '下', out: '外', in: '里', fwd: '前', back: '后' };

test('limb tips name the bent limb and the right direction', () => {
  let n = 0, right = 0;
  const fails = [];
  for (const t of TEMPLATES.filter((x) => x.people === 1)) {
    const side = t.compiled.normal;
    for (const feat of LIMB_FEATURES) {
      const w = (side.weights?.[feat] ?? SPEC[feat].w) * (side.rel[feat] ?? 0);
      if (w < 0.6) continue;
      for (const deg of [-40, 40]) {
        const pose = bendOne(side.pose, feat, deg);
        const kp = skeletonFor(pose, t.shot);
        const f = extractFeatures(kp);
        const r = compareBest(f, t.compiled, { prevMirrored: false });
        const tip = poseTip(r, { view: t.view, facing: side.facing });
        n++;
        if (!tip || !tip.id.startsWith(feat + ':')) { fails.push(`${t.id} ${feat} ${deg}: ${tip?.text}`); continue; }
        const mv = neededMove(skeletonFor(side.pose, t.shot), kp, feat);
        const dirs = tip.id.split(':')[1].split('-');
        // the first (main) direction must agree with the oracle
        const d0 = dirs[0];
        const leftLimb = feat[0] === 'l';
        const facing = side.facing;
        let ok;
        if (d0 === 'up') ok = mv.by > 0;
        else if (d0 === 'down') ok = mv.by < 0;
        else if (d0 === 'out') ok = leftLimb ? mv.bx > 0 : mv.bx < 0;
        else if (d0 === 'in') ok = leftLimb ? mv.bx < 0 : mv.bx > 0;
        else if (d0 === 'fwd') ok = mv.bx * facing > 0;
        else if (d0 === 'back') ok = mv.bx * facing < 0;
        if (ok && tip.text.includes(WORD[d0])) right++;
        else fails.push(`${t.id} ${feat} ${deg}: ${tip.text} move ${mv.bx.toFixed(2)},${mv.by.toFixed(2)}`);
      }
    }
  }
  const rate = right / n;
  assert.ok(rate >= 0.97, `limb tip accuracy ${(rate * 100).toFixed(1)}% of ${n}\n${fails.slice(0, 15).join('\n')}`);
});

test('head and body tips point the right way', () => {
  const pose = { turn: 0, head: { yaw: 0, roll: 0, pitch: 0 } };
  const target = extractFeatures(skeletonFor(pose, 'full'));
  const side = { values: target.values, rel: target.rel };
  const check = (bend, expectText) => {
    const kp = skeletonFor(bend, 'full');
    const f = extractFeatures(kp);
    const items = Object.keys(side.values).map((k) => ({ f: k, d: (side.values[k] - f.values[k]), actual: f.values[k], target: side.values[k], e: 1, w: 1 }));
    items.sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
    const tip = tipFor(items[0], { view: 'front', facing: 1 });
    assert.match(tip.text, expectText, JSON.stringify(bend));
  };
  // face turned to the image left = the subject's right → turn left back to centre: target ~0 → "正对镜头"
  check({ head: { yaw: -40 } }, /脸正对镜头/);
  check({ head: { roll: 25 } }, /头摆正/);
  check({ head: { pitch: 35 } }, /下巴抬/);
  check({ head: { pitch: -35 } }, /下巴收/);
  check({ lean: 20 }, /站直/);
});

test('turn and lean words follow the subject’s own left/right', () => {
  // target: face turned to the subject's left (image right, +yaw). Now facing camera.
  const t = tipFor({ f: 'headYaw', d: 30, actual: 0, target: 30 }, {});
  assert.match(t.text, /脸往左转/);
  const t2 = tipFor({ f: 'headRoll', d: -15, actual: 0, target: -15 }, {});
  assert.match(t2.text, /头往右歪/);
  const t3 = tipFor({ f: 'torsoLean', d: 15, actual: 0, target: 15 }, { view: 'front' });
  assert.match(t3.text, /往左倾/);
  const t4 = tipFor({ f: 'torsoLean', d: 15, actual: 0, target: 15 }, { view: 'side', facing: -1 });
  assert.match(t4.text, /往后靠/);
  const t5 = tipFor({ f: 'bodyTurn', d: 25, actual: 10, target: 35 }, {});
  assert.match(t5.text, /侧过来/);
});

test('tips are short and in Chinese; helper mode addresses the other person', () => {
  for (const t of TEMPLATES.filter((x) => x.people === 1)) {
    const side = t.compiled.normal;
    for (const feat of Object.keys(side.values)) {
      if (feat === 'bodyTurn') continue;
      const kp = skeletonFor(bendOne(side.pose, feat, 45), t.shot);
      const r = compareBest(extractFeatures(kp), t.compiled, { prevMirrored: false });
      const tip = poseTip(r, { view: t.view, facing: side.facing, who: '让对方' });
      if (!tip) continue;
      assert.ok(tip.text.startsWith('让对方'), tip.text);
      assert.ok(tip.text.length <= 20, `too long: ${tip.text}`);
      assert.match(tip.text, /[一-龥]/);
    }
  }
});

test('when a key part is hidden, the tip says so instead of guessing', () => {
  const t = TEMPLATES.find((x) => x.id === 'peace');
  const kp = skeletonFor(t.pose, t.shot);
  kp.rWrist.v = 0.1;
  const r = compareBest(extractFeatures(kp), t.compiled, { prevMirrored: false });
  assert.equal(r.pass, false);
  const tip = poseTip(r, {});
  assert.match(tip.text, /右手没拍清楚/);
});

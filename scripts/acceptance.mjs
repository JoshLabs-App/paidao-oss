// 拍到 acceptance run. Synthetic, reproducible (fixed seed), no network.
// Writes docs/ACCEPTANCE.md and docs/acceptance.json; exits 1 if a target is missed.
//
//   node scripts/acceptance.mjs [--quick]

import { writeFileSync, mkdirSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { TEMPLATES } from '../core/templates/index.js';
import { extractFeatures } from '../core/features.js';
import { compare, compareBest, SPEC, MAJOR } from '../core/score.js';
import { poseTip } from '../core/tips.js';
import { Coach } from '../core/coach.js';
import { mirrorPose } from '../core/model.js';
import { rng, perturbPose, bendOne, randomProps, makeFrame, groundTruth, framedPlacement, noisy, SEG_NAMES } from '../test/synth.js';
import { skeletonFor } from '../core/templates/index.js';
import { VERSION } from '../core/index.js';

const QUICK = process.argv.includes('--quick');
const N = QUICK ? 60 : 400; // frames per template per test
const SEQ = QUICK ? 6 : 30; // sequences per template
const img = { w: 720, h: 1280 };

const TARGETS = {
  acceptOk: 0.9, // a correct pose passes
  falsePass: 0.02, // a clearly wrong pose passes
  tipTarget: 0.9, // the first tip names the body part that is actually wrong
  falseCapture: 0.01, // wrong-pose sequences that fire the shutter
  trueCapture: 0.95, // right-pose sequences that fire within 3 s
  frameMs: 2, // core time per frame (p95), excluding the detector
};

const singles = TEMPLATES.filter((t) => t.people === 1);
const pct = (x) => (x * 100).toFixed(1) + '%';

// Each "subject" is one person against one target side. Pair templates contribute each person.
function subjects() {
  const out = [];
  for (const t of singles) out.push({ tpl: t, pose: t.pose, compiled: t.compiled, id: t.id });
  for (const t of TEMPLATES.filter((t) => t.people === 2))
    t.poses.forEach((p, i) => out.push({ tpl: t, pose: p, compiled: { normal: t.compiled.normal.people[i], mirrored: null }, id: `${t.id}#${i + 1}` }));
  return out;
}

function sideTruth(clean, compiled) {
  const a = groundTruth(clean, compiled.normal);
  if (!compiled.mirrored) return a.label;
  const b = groundTruth(clean, compiled.mirrored);
  if (a.label === 'ok' || b.label === 'ok') return 'ok';
  if (a.label === 'bad' && b.label === 'bad') return 'bad';
  return 'borderline';
}

// --- 1. Scoring accuracy -------------------------------------------------------------
function scoring() {
  const r = rng(101);
  const byCond = {};
  const byTpl = {};
  const tally = (key, gt, pass) => {
    const c = (byCond[key] ||= { ok: 0, okPass: 0, bad: 0, badPass: 0, borderline: 0 });
    c[gt]++;
    if (gt === 'ok' && pass) c.okPass++;
    if (gt === 'bad' && pass) c.badPass++;
  };
  for (const s of subjects()) {
    const tt = (byTpl[s.id] = { ok: 0, okPass: 0, bad: 0, badPass: 0 });
    for (let i = 0; i < N; i++) {
      const depth = i % 2 === 0;
      const drop = i % 4 < 2 ? 0 : 0.02; // half the frames lose a joint now and then
      let pose;
      const kind = r();
      if (kind < 0.35) pose = perturbPose(s.pose, r.pick([1.5, 3, 4]), r); // close to right
      else if (kind < 0.65) pose = perturbPose(s.pose, r.pick([6, 10, 15, 22]), r);
      else {
        const f = r.pick(['torsoLean', 'bodyTurn', ...SEG_NAMES, 'headYaw', 'headPitch', 'headRoll']);
        pose = bendOne(perturbPose(s.pose, 2, r), f, (r() < 0.5 ? -1 : 1) * (25 + r() * 45));
        pose.turn = Math.max(-85, Math.min(85, pose.turn));
      }
      // keep the template's hidden joints hidden; mirror half the "right" attempts
      pose.hidden = s.pose.hidden;
      if (s.compiled.mirrored && r() < 0.3) pose = mirrorPose(pose);
      const fr = makeFrame(s.tpl, pose, img, r, { props: randomProps(r), cameraRoll: r.normal() * 2, depth, px: 3, drop });
      const gt = sideTruth(fr.clean, s.compiled);
      const f = extractFeatures(fr.noisy);
      const res = s.compiled.mirrored ? compareBest(f, s.compiled) : compare(f, s.compiled.normal);
      tally((depth ? '有深度信息' : '无深度信息') + (drop ? '，偶尔丢点' : ''), gt, res.pass);
      if (drop) { tally('drops', gt, res.pass); continue; }
      tally('all', gt, res.pass);
      if (gt === 'ok') { tt.ok++; if (res.pass) tt.okPass++; }
      if (gt === 'bad') { tt.bad++; if (res.pass) tt.badPass++; }
    }
  }
  const rate = (c) => ({ acceptOk: c.okPass / c.ok, falsePass: c.badPass / c.bad, n: c.ok + c.bad + (c.borderline || 0), ok: c.ok, bad: c.bad, borderline: c.borderline });
  return {
    all: rate(byCond.all),
    drops: rate(byCond.drops),
    conditions: Object.fromEntries(Object.entries(byCond).filter(([k]) => k !== 'all' && k !== 'drops').map(([k, c]) => [k, rate(c)])),
    worstTemplates: Object.entries(byTpl)
      .map(([id, c]) => ({ id, acceptOk: c.ok ? c.okPass / c.ok : null, falsePass: c.bad ? c.badPass / c.bad : null, ok: c.ok, bad: c.bad }))
      .sort((a, b) => (a.acceptOk ?? 1) - (b.acceptOk ?? 1) || (b.falsePass ?? 0) - (a.falsePass ?? 0))
      .slice(0, 6),
  };
}

// --- 2. Tip correctness --------------------------------------------------------------
function tips() {
  const r = rng(202);
  let n = 0, hit = 0;
  const misses = {};
  for (const t of singles) {
    const side = t.compiled.normal;
    const feats = Object.keys(side.values).filter((f) => {
      const w = (side.weights?.[f] ?? SPEC[f].w) * (side.rel[f] ?? 1);
      return w >= MAJOR && SPEC[f];
    });
    const reps = Math.max(2, Math.round(N / 20));
    for (const f of feats) {
      for (let k = 0; k < reps; k++) {
        if (t.pose.hidden?.length && /Arm|Forearm/.test(f)) continue; // soft targets
        const deg = (r() < 0.5 ? -1 : 1) * (35 + r() * 25);
        let pose = bendOne(perturbPose(t.pose, 1.5, r), f, deg);
        if (Math.abs(pose.turn) > 85) pose = bendOne(perturbPose(t.pose, 1.5, r), f, -deg);
        pose.hidden = t.pose.hidden;
        const fr = makeFrame(t, pose, img, r, { props: randomProps(r, 0.05), depth: true, px: 2 });
        const gt = groundTruth(fr.clean, side);
        if (gt.label !== 'bad' || gt.worstF !== f) continue; // the bend must be the real problem
        const res = compare(extractFeatures(fr.noisy), side);
        const tip = poseTip(res, { view: t.view, facing: side.facing });
        n++;
        const top = res.items.find((it) => !it.missing && it.e > 0 && it.w >= 0.3);
        if (top?.f === f && tip?.text) hit++;
        else misses[`${t.id}:${f}`] = (misses[`${t.id}:${f}`] || 0) + 1;
      }
    }
  }
  return { n, tipTarget: hit / n, topMisses: Object.entries(misses).sort((a, b) => b[1] - a[1]).slice(0, 8) };
}

// --- 3. Auto-shutter: false and true captures over 8 s sequences ---------------------
async function shutter() {
  const r = rng(303);
  const dt = 1000 / 30;
  let wrongSeq = 0, wrongFired = 0, rightSeq = 0, rightFired = 0, rightFirstMs = [];
  const missed = {}, falseIds = {};
  const frameMs = [];
  for (const t of TEMPLATES) {
    for (let s = 0; s < SEQ; s++) {
      const right = s % 2 === 0;
      const poses = (t.people === 1 ? [t.pose] : t.poses).map((p) => {
        let q;
        if (right) q = perturbPose(p, 2, r);
        else {
          const sideFeats = ['lUpperArm', 'rUpperArm', 'lThigh', 'rThigh', 'torsoLean', 'headYaw'];
          q = bendOne(perturbPose(p, 3, r), r.pick(sideFeats), (r() < 0.5 ? -1 : 1) * (40 + r() * 30));
        }
        q.hidden = p.hidden;
        return q;
      });
      const props = poses.map(() => randomProps(r));
      const W = t.people === 2 ? 1280 : img.w, H = t.people === 2 ? 960 : img.h;
      // where the people end up once they have followed the framing tips (decided on the template pose)
      const base = await framedPlacement(t, t.people === 1 ? [t.pose] : t.poses, { w: W, h: H }, { props });
      if (!base) throw new Error('cannot frame ' + t.id);
      const at = (i, drift) => ({ ...base[i], cx: base[i].cx + drift });
      const cleanNow = poses.map((p, i) => skeletonFor(p, t.shot, at(i, 0)));
      // a wrong sequence must really be wrong for at least one person
      if (!right) {
        const sides = t.people === 1 ? [t.compiled] : t.compiled.normal.people.map((p) => ({ normal: p }));
        if (!cleanNow.some((kp, i) => sideTruth(kp, sides[i]) === 'bad')) { s--; continue; }
      }
      const coach = new Coach(t, { width: W, height: H, mode: s % 4 < 2 ? 'selfie' : 'helper' });
      let fired = false, first = null, blinkLeft = 0;
      for (let ms = 0; ms <= 8000; ms += dt) {
        const sway = Math.sin(ms / 700 + s) * 3; // people sway a little
        const people = poses.map((p, i) => noisy(skeletonFor(p, t.shot, at(i, sway)), r, { px: 2.5, drop: 0.01, zNoise: 0.04, T: at(i, 0).scale }));
        const t0 = performance.now();
        if (blinkLeft > 0) blinkLeft--; else if (r() < 1 / 90) blinkLeft = 5; // a blink every ~3 s, ~170 ms long
        const o = coach.update({ people, t: ms, eyesOpen: blinkLeft === 0 });
        frameMs.push(performance.now() - t0);
        if (o.capture) { fired = true; if (first == null) first = ms; }
      }
      if (right) { rightSeq++; if (fired && first <= 3000) { rightFired++; rightFirstMs.push(first); } else missed[t.id] = (missed[t.id] || 0) + 1; }
      else { wrongSeq++; if (fired) { wrongFired++; falseIds[t.id] = (falseIds[t.id] || 0) + 1; if (process.env.DEBUG) console.error(t.id, JSON.stringify(cleanNow.map((kp, i) => { const sd = t.people === 1 ? t.compiled : { normal: t.compiled.normal.people[i] }; const a = groundTruth(kp, sd.normal), b = sd.mirrored && groundTruth(kp, sd.mirrored); return [a.label, a.worstF, Math.round(a.worst), b && b.label, b && b.worstF, b && Math.round(b.worst)]; }))); } }
    }
  }
  frameMs.sort((a, b) => a - b);
  rightFirstMs.sort((a, b) => a - b);
  return {
    wrongSeq, falseCapture: wrongFired / wrongSeq,
    rightSeq, trueCapture: rightFired / rightSeq,
    medianCaptureMs: Math.round(rightFirstMs[Math.floor(rightFirstMs.length / 2)] ?? NaN),
    frameMs: +frameMs[Math.floor(frameMs.length * 0.95)].toFixed(3),
    frames: frameMs.length, missed, falseIds,
  };
}

const t0 = Date.now();
const S = scoring();
const P = tips();
const C = await shutter();
const results = {
  version: VERSION, date: new Date().toISOString().slice(0, 10), quick: QUICK, seconds: Math.round((Date.now() - t0) / 1000),
  scoring: S, tips: P, shutter: C, targets: TARGETS,
};
const checks = [
  ['正确姿势判为通过', S.all.acceptOk, '≥', TARGETS.acceptOk],
  ['明显错误姿势判为通过（误判）', S.all.falsePass, '≤', TARGETS.falsePass],
  ['第一条提示指向真正错的部位', P.tipTarget, '≥', TARGETS.tipTarget],
  ['错误姿势序列误触发快门', C.falseCapture, '≤', TARGETS.falseCapture],
  ['正确姿势 3 秒内自动拍下', C.trueCapture, '≥', TARGETS.trueCapture],
  ['每帧计算耗时 p95（毫秒，不含识别模型）', C.frameMs, '≤', TARGETS.frameMs],
];
const ok = (v, op, t) => (op === '≥' ? v >= t : v <= t);
results.pass = checks.every(([, v, op, t]) => ok(v, op, t));

const fmt = (v, name) => (name.includes('毫秒') ? v.toFixed(2) : pct(v));
const md = `# 拍到 验收报告

版本 ${VERSION} · ${results.date} · ${QUICK ? '快速模式' : '完整模式'} · 用时 ${results.seconds} 秒 · 结果：**${results.pass ? '全部达标' : '未达标'}**

由 \`npm run accept\` 生成，固定随机种子，可重复。数据全部是合成骨架：用模板姿势加随机误差、
随机身材比例、相机轻微倾斜、关键点抖动和偶尔丢点生成，所以“对”和“错”有准确答案。
真人照片上的效果要等识别模型接入后再测（见 docs/DESIGN.md 的“下一步”）。

| 指标 | 结果 | 目标 | |
|---|---|---|---|
${checks.map(([n, v, op, t]) => `| ${n} | ${fmt(v, n)} | ${op} ${fmt(t, n)} | ${ok(v, op, t) ? '✅' : '❌'} |`).join('\n')}

## 打分

不丢点的共 ${S.all.n} 帧（${S.all.ok} 帧姿势正确，${S.all.bad} 帧明显错误，其余是介于两者之间的“边缘”情况，不计入）。
“明显错误”指某个主要部位超出容差至少 20°。

| 条件 | 正确判通过 | 错误判通过 |
|---|---|---|
${Object.entries(S.conditions).map(([k, c]) => `| ${k} | ${pct(c.acceptOk)} | ${pct(c.falsePass)} |`).join('\n')}

上面的达标线按“不丢点”的单帧算。识别模型偶尔会丢一个关节（表里“偶尔丢点”那两行，每帧每个关节 2% 概率），
单帧看会掉分；实际拍照时教练会把刚丢的关节沿用 0.25 秒，所以下面的自动快门测试里也带着丢点，是端到端的结果。

最难的模板：
${S.worstTemplates.map((w) => `- ${w.id}：正确判通过 ${w.acceptOk == null ? '—' : pct(w.acceptOk)}，错误判通过 ${w.falsePass == null ? '—' : pct(w.falsePass)}`).join('\n')}

## 提示

每次只把一个主要部位弯错 35° 到 60°，看第一条提示是不是说这个部位。共 ${P.n} 次。
${P.topMisses.length ? '没说中最多的：' + P.topMisses.map(([k, v]) => `${k}（${v}）`).join('，') : ''}

## 自动快门

每个模板 ${SEQ} 段 8 秒、每秒 30 帧的序列，人会轻微晃动，大约每 3 秒眨一次眼，识别模型偶尔丢点（每帧每个关节 1%）。人站的位置是按取景提示站好后的位置（比最紧的取景再退一点）。
- 错误姿势 ${C.wrongSeq} 段，误拍 ${pct(C.falseCapture)}
- 正确姿势 ${C.rightSeq} 段，3 秒内拍下 ${pct(C.trueCapture)}，中位数 ${C.medianCaptureMs} 毫秒
- 共 ${C.frames} 帧，每帧耗时 p95 ${C.frameMs} 毫秒
`;
mkdirSync(new URL('../docs/', import.meta.url), { recursive: true });
writeFileSync(new URL('../docs/ACCEPTANCE.md', import.meta.url), md);
writeFileSync(new URL('../docs/acceptance.json', import.meta.url), JSON.stringify(results, null, 2));
console.log(md);
process.exit(results.pass ? 0 : 1);

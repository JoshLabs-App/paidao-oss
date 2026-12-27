// 拍到 — compile pose templates into feature targets (plus their mirror images).

import { POSES } from './poses.js';
import { buildSkeleton, mirrorPose, NEUTRAL } from '../model.js';
import { extractFeatures } from '../features.js';
import { mirrorMap, SPEC, MAJOR, wrap } from '../score.js';
import { pairGap } from '../pair.js';

export const UPPER_ONLY = new Set(['half', 'close']);
const LOWER = ['lHip', 'rHip', 'lKnee', 'rKnee', 'lAnkle', 'rAnkle'];

/** Make the skeleton a camera would see for this shot (lower body out of frame for half shots). */
export function skeletonFor(pose, shot, opt) {
  const kp = buildSkeleton(pose, opt);
  if (UPPER_ONLY.has(shot)) for (const n of LOWER) kp[n].v = 0;
  return kp;
}

// Features that depend on a joint the camera can't see in this pose (a hand in a pocket,
// hands behind the back) become soft targets: checked if visible, never decisive alone.
const HIDDEN_WEIGHT = 0.5;

function side(pose, tpl, mirrored) {
  const kp = skeletonFor(pose, tpl.shot);
  const f = extractFeatures(kp);
  const hidden = pose.hidden || [];
  let weights = tpl.weights ? (mirrored ? mirrorMap(tpl.weights) : { ...tpl.weights }) : undefined;
  const soft = new Set();
  if (hidden.length) {
    for (const n of hidden) kp[n].v = 1;
    const full = extractFeatures(kp);
    weights = { ...(weights || {}) };
    for (const [k, v] of Object.entries(full.values)) {
      if (f.values[k] != null) continue;
      f.values[k] = v; f.rel[k] = full.rel[k];
      weights[k] = Math.min(weights[k] ?? HIDDEN_WEIGHT, HIDDEN_WEIGHT);
      soft.add(k);
    }
  }
  const tol = tpl.tol ? (mirrored ? mirrorMap(tpl.tol) : { ...tpl.tol }) : undefined;
  // Key features: what makes this pose this pose (far from just standing there).
  // If one of them can't be seen, the pose can't pass.
  const neutral = extractFeatures(skeletonFor({ ...NEUTRAL, turn: pose.turn, lean: pose.lean }, tpl.shot)).values;
  const key = Object.keys(f.values).filter((k) => !soft.has(k)).filter((k) => {
    const w = (weights?.[k] ?? SPEC[k]?.w ?? 0) * (f.rel[k] ?? 0);
    return w >= MAJOR && neutral[k] != null && Math.abs(wrap(f.values[k] - neutral[k])) >= 30;
  });
  return { values: f.values, rel: f.rel, weights, tol, pose, key };
}

export function compileTemplate(tpl) {
  const people = tpl.people || 1;
  const facing = (p) => (p.turn || 0) >= 0 ? 1 : -1;
  // Joints the pose itself hides (a tucked foot, a far arm) can't be demanded by the framing check;
  // the side they are on flips with the mirror match, so the check only needs one of each pair.
  const hidden = (people === 1 ? [tpl.pose] : tpl.poses).flatMap((p) => p.hidden || []);
  const out = { ...tpl, people, mode: tpl.mode || 'any', framing: { shot: tpl.shot, ...(hidden.length ? { hidden } : {}), ...(tpl.framing || {}) } };
  if (people === 1) {
    const m = mirrorPose(tpl.pose);
    out.compiled = {
      normal: { ...side(tpl.pose, tpl, false), facing: facing(tpl.pose) },
      mirrored: tpl.mirror === false ? null : { ...side(m, tpl, true), facing: facing(m) },
    };
  } else {
    const [a, b] = tpl.poses;
    const gap = targetGap(tpl);
    const ma = mirrorPose(b), mb = mirrorPose(a);
    out.compiled = {
      normal: { people: [side(a, tpl, false), side(b, tpl, false)].map((s, i) => ({ ...s, facing: facing(tpl.poses[i]) })), gap },
      mirrored: tpl.mirror === false ? null : {
        people: [side(ma, tpl, true), side(mb, tpl, true)].map((s, i) => ({ ...s, facing: facing([ma, mb][i]) })), gap,
      },
    };
  }
  return out;
}

function targetGap(tpl) {
  const s = 200;
  const ka = skeletonFor(tpl.poses[0], tpl.shot, { cx: 500 - (tpl.pair.dx * s) / 2, scale: s });
  const kb = skeletonFor(tpl.poses[1], tpl.shot, { cx: 500 + (tpl.pair.dx * s) / 2, scale: s });
  return pairGap(extractFeatures(ka), extractFeatures(kb));
}

export const TEMPLATES = POSES.map(compileTemplate);
export const byId = Object.fromEntries(TEMPLATES.map((t) => [t.id, t]));
export const CATEGORIES = [
  { id: 'stand', name: '站姿' }, { id: 'sit', name: '坐姿' },
  { id: 'selfie', name: '半身·自拍' }, { id: 'pair', name: '双人' },
];
export { POSES };

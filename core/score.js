// 拍到 core — compare live features with a template and score them.

import { LIMB_FEATURES } from './features.js';
import { swapLR } from './model.js';

/** Default tolerance (deg, full marks inside it) and importance per feature. */
export const SPEC = {
  torsoLean: { tol: 8, w: 1.4 },
  bodyTurn: { tol: 20, w: 1.0 },
  lUpperArm: { tol: 15, w: 1.2 }, rUpperArm: { tol: 15, w: 1.2 },
  lForearm: { tol: 18, w: 0.8 }, rForearm: { tol: 18, w: 0.8 },
  lThigh: { tol: 12, w: 1.2 }, rThigh: { tol: 12, w: 1.2 },
  lShin: { tol: 15, w: 0.8 }, rShin: { tol: 15, w: 0.8 },
  headYaw: { tol: 15, w: 0.8 },
  headPitch: { tol: 14, w: 0.4 },
  headRoll: { tol: 8, w: 0.6 },
};
export const FALLOFF = 35; // degrees past tolerance where a feature scores zero
export const MAJOR = 0.5; // features at or above this weight can fail a pose on their own
export const PASS_SCORE = 85;
export const MIN_COVERAGE = 0.75;

const SIGNED = new Set(['torsoLean', 'headYaw', 'headRoll', ...LIMB_FEATURES]);

export const wrap = (a) => ((a + 540) % 360) - 180;

/** Mirror feature values (the same pose done with the other side). */
export function mirrorValues(values) {
  const out = {};
  for (const [k, v] of Object.entries(values)) out[swapLR(k)] = SIGNED.has(k) ? -v : v;
  return out;
}
export function mirrorMap(map) {
  const out = {};
  for (const [k, v] of Object.entries(map)) out[swapLR(k)] = v;
  return out;
}

/**
 * Compare actual features with one target.
 * @param {{values:object, rel:object}} actual from extractFeatures
 * @param {{values:object, rel:object, weights?:object, tol?:object}} target compiled template side
 * @param {{threshold?:number}} [opt]
 */
export function compare(actual, target, opt = {}) {
  const threshold = opt.threshold ?? PASS_SCORE;
  const items = [];
  let wAll = 0, wSeen = 0, wMissing = 0, sum = 0, minMajor = 1;
  for (const [f, tv] of Object.entries(target.values)) {
    const spec = SPEC[f];
    if (!spec) continue;
    const wt = (target.weights?.[f] ?? spec.w) * (target.rel?.[f] ?? 1);
    if (wt <= 0.05) continue;
    wAll += wt;
    const av = actual.values[f];
    if (av == null || !(actual.rel?.[f] > 0)) {
      // Can't see it: neither proof of right nor wrong. Counts as half marks at half weight.
      items.push({ f, missing: true, w: wt });
      sum += wt * 0.5 * 0.5; wMissing += wt * 0.5;
      continue;
    }
    const w = wt * Math.min(1, actual.rel[f] * 1.25);
    const d = f === 'bodyTurn' || f === 'headPitch' ? tv - av : wrap(tv - av);
    const tol = target.tol?.[f] ?? spec.tol;
    const e = Math.max(0, Math.abs(d) - tol);
    const s = Math.max(0, 1 - e / FALLOFF);
    wSeen += w;
    sum += w * s;
    // A major feature can fail the pose on its own whenever its direction can be read at all.
    if (wt >= MAJOR && actual.rel[f] >= 0.25) minMajor = Math.min(minMajor, s);
    items.push({ f, d, e, s, w, tol, target: tv, actual: av });
  }
  const coverage = wAll ? wSeen / wAll : 0;
  if (!wSeen || coverage < 0.5) return { score: null, pass: false, coverage, items };
  const mean = sum / (wSeen + wMissing);
  let score = Math.round(100 * (0.5 * mean + 0.5 * minMajor));
  const missingKey = (target.key || []).filter((f) => items.find((it) => it.f === f)?.missing);
  if (missingKey.length) score = Math.min(score, threshold - 1);
  items.sort((a, b) => (b.missing ? -1 : b.w * b.e) - (a.missing ? -1 : a.w * a.e));
  return { score, pass: score >= threshold && coverage >= MIN_COVERAGE && !missingKey.length, coverage, items, mean, minMajor, missingKey };
}

/**
 * Compare against a template side and its mirror, keeping the previous choice unless
 * the other side is clearly better (stops tips flipping between left and right).
 */
export function compareBest(actual, compiled, opt = {}) {
  const a = compare(actual, compiled.normal, opt);
  if (!compiled.mirrored) return { ...a, mirrored: false };
  const b = compare(actual, compiled.mirrored, opt);
  const sa = a.score ?? -1, sb = b.score ?? -1;
  const margin = opt.margin ?? 8;
  let useB;
  if (opt.prevMirrored === true) useB = !(sa > sb + margin);
  else if (opt.prevMirrored === false) useB = sb > sa + margin;
  else useB = sb > sa;
  return useB ? { ...b, mirrored: true } : { ...a, mirrored: false };
}

// Synthetic test data: template skeletons with controlled, known errors.
import { buildSkeleton, withDefaults, PROPS, SEGMENTS } from '../core/model.js';
import { extractFeatures } from '../core/features.js';
import { skeletonFor } from '../core/templates/index.js';
import { SPEC, wrap, MAJOR } from '../core/score.js';
import { RING } from '../core/lrportrait.js';

export function rng(seed = 1) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.normal = () => {
    const u = next() || 1e-9, v = next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  next.pick = (arr) => arr[Math.floor(next() * arr.length)];
  return next;
}

export const SEG_NAMES = Object.keys(SEGMENTS);

/** Perturb every angle of a pose by N(0, sigma) degrees. */
export function perturbPose(pose, sigma, r) {
  const p = withDefaults(pose);
  const seg = {};
  for (const k of SEG_NAMES) seg[k] = p.seg[k] + r.normal() * sigma;
  return {
    ...p,
    lean: p.lean + r.normal() * sigma * 0.5,
    turn: Math.max(-88, Math.min(88, p.turn + r.normal() * sigma)),
    head: { yaw: p.head.yaw + r.normal() * sigma, pitch: p.head.pitch + r.normal() * sigma * 0.6, roll: p.head.roll + r.normal() * sigma * 0.5 },
    seg,
  };
}

/** Change exactly one feature's source angle by `deg`. */
export function bendOne(pose, feature, deg) {
  const p = withDefaults(pose);
  if (SEG_NAMES.includes(feature)) return { ...p, seg: { ...p.seg, [feature]: p.seg[feature] + deg } };
  if (feature === 'torsoLean') return { ...p, lean: p.lean + deg };
  if (feature === 'bodyTurn') return { ...p, turn: p.turn + Math.sign(p.turn || 1) * deg };
  if (feature === 'headYaw') return { ...p, head: { ...p.head, yaw: p.head.yaw + deg } };
  if (feature === 'headPitch') return { ...p, head: { ...p.head, pitch: p.head.pitch + deg } };
  if (feature === 'headRoll') return { ...p, head: { ...p.head, roll: p.head.roll + deg } };
  throw new Error('unknown feature ' + feature);
}

export function randomProps(r, amount = 0.08) {
  const out = {};
  for (const [k, v] of Object.entries(PROPS)) out[k] = v * (1 + r.normal() * amount);
  return out;
}

/** Image placement that frames the template's shot nicely. */
export function placement(tpl, img = { w: 720, h: 1280 }, r = null) {
  const jitter = (x) => (r ? x * (1 + r.normal() * 0.05) : x);
  const upper = tpl.shot === 'half' || tpl.shot === 'close';
  // full: crown at ~8%, ankles at ~92% of the height. knee: knees at ~90%. half: crown at 10%.
  const scale = jitter(upper ? img.h * 0.5 : tpl.shot === 'knee' ? img.h * 0.34 : img.h * 0.25);
  const cy = upper ? img.h * 0.1 + 1.62 * scale : tpl.shot === 'knee' ? img.h * 0.06 + 1.62 * scale : img.h * 0.085 + 1.62 * scale;
  return { cx: img.w * (tpl.framing?.x ?? 0.5) + (r ? r.normal() * img.w * 0.02 : 0), cy, scale };
}

/** Add detector-like noise to a skeleton. */
export function noisy(kp, r, { px = 4, drop = 0, zNoise = 0, T = 200 } = {}) {
  const out = {};
  for (const [n, p] of Object.entries(kp)) {
    out[n] = { x: p.x + r.normal() * px, y: p.y + r.normal() * px, v: r() < drop ? 0.2 : p.v };
    if (p.z != null) out[n].z = p.z + r.normal() * zNoise * T;
  }
  return out;
}

/**
 * Ground truth for a perturbed (noise-free) skeleton against a template side:
 * 'ok' when every weighted feature is within tolerance, 'bad' when some major feature
 * is at least `margin` degrees past tolerance, otherwise 'borderline'.
 */
export function groundTruth(kpClean, side, margin = 20) {
  const f = extractFeatures(kpClean);
  let worst = 0, majorWorst = 0, worstF = null;
  for (const [k, tv] of Object.entries(side.values)) {
    const spec = SPEC[k];
    const w = (side.weights?.[k] ?? spec.w) * (side.rel?.[k] ?? 1);
    if (w <= 0.05 || f.values[k] == null || !(f.rel[k] > 0)) continue;
    const d = Math.abs(k === 'bodyTurn' || k === 'headPitch' ? tv - f.values[k] : wrap(tv - f.values[k]));
    const ex = d - (side.tol?.[k] ?? spec.tol);
    if (ex > worst) { worst = ex; worstF = k; }
    if (w >= MAJOR && ex > majorWorst) majorWorst = ex;
  }
  return { label: worst <= 0 ? 'ok' : majorWorst >= margin ? 'bad' : 'borderline', worst, worstF, f };
}

export function makeFrame(tpl, pose, img, r, opt = {}) {
  const pl = placement(tpl, img, r);
  const kp = skeletonFor(pose, tpl.shot, { ...pl, props: opt.props, cameraRoll: opt.cameraRoll || 0, depth: opt.depth });
  return { clean: kp, noisy: noisy(kp, r, { px: opt.px ?? 3, drop: opt.drop ?? 0, zNoise: opt.zNoise ?? 0.05, T: pl.scale }), pl };
}

export { buildSkeleton };

/**
 * Place one or two people the way a user who follows the framing tips would end up:
 * the biggest size at which the coach's own framing check is happy.
 * Returns per-person placements { cx, cy, scale } and the image size.
 */
export async function framedPlacement(tpl, poses, img, opt = {}) {
  const { Coach } = await import('../core/coach.js');
  const n = poses.length;
  const top = tpl.shot === 'half' || tpl.shot === 'close' ? 0.1 : 0.08;
  const fx = n === 2 ? 0.5 : (tpl.framing?.x ?? 0.5);
  for (let share = opt.maxShare ?? 0.7; share >= 0.1; share -= 0.01) {
    const scale = img.h * share;
    let shift = 0;
    const at = (i, cy) => ({ cx: img.w * fx + shift + (n === 2 ? (i - 0.5) * tpl.pair.dx * scale : 0), cy, scale, props: opt.props?.[i], depth: true });
    // centre the whole group left-right, then put the highest crown at `top`
    const kps = poses.map((p, i) => skeletonFor(p, tpl.shot, at(i, 0)));
    const xs = kps.flatMap((kp) => Object.values(kp).filter((q) => q.v >= 0.5).map((q) => q.x));
    shift = img.w * fx - (Math.min(...xs) + Math.max(...xs)) / 2;
    if (n === 1) shift *= 0.5; // the coach centres on half torso, half body box
    const probe = poses.map((p, i) => extractFeatures(skeletonFor(p, tpl.shot, at(i, 0))));
    if (!probe.every((f) => f.ok)) continue;
    const crown = Math.min(...probe.map((f) => f.shoulder.y + f.up[1] * f.T * 0.62));
    const cy = img.h * top - crown;
    const coach = new Coach(tpl, { width: img.w, height: img.h, mode: 'helper' });
    const res = coach.update({ people: poses.map((p, i) => skeletonFor(p, tpl.shot, at(i, cy))), t: 0 });
    if (res.framingOk) {
      if (opt.exact) return poses.map((_, i) => at(i, cy));
      // leave room to move: step back a little from the tightest framing
      const roomy = await framedPlacement(tpl, poses, img, { ...opt, exact: true, maxShare: share * 0.9 });
      return roomy || poses.map((_, i) => at(i, cy));
    }
  }
  return null;
}

/** The 478 points of a made-up face, as fractions of the picture: only the outlines 人像 uses are filled in. */
export function facePoints(cx = 0.5, cy = 0.5, size = 1) {
  const pts = Array.from({ length: 478 }, () => ({ x: cx, y: cy }));
  // an outline = its points in order round an ellipse, starting at angle `from`
  const put = (k, x, y, rx, ry, from, dir = 1) => RING[k].forEach((i, n, all) => { const t = from + dir * n / all.length * 2 * Math.PI; pts[i] = { x: cx + size * (x + rx * Math.cos(t)), y: cy + size * (y + ry * Math.sin(t)) }; });
  put('oval', 0, 0, 0.3, 0.4, -Math.PI / 2);
  put('eyeR', -0.13, -0.09, 0.055, 0.024, Math.PI, -1); put('eyeL', 0.13, -0.09, 0.055, 0.024, 0);
  put('browR', -0.13, -0.18, 0.07, 0.015, Math.PI); put('browL', 0.13, -0.18, 0.07, 0.015, 0);
  put('lips', 0, 0.2, 0.11, 0.055, Math.PI, -1); put('mouth', 0, 0.2, 0.085, 0.032, Math.PI, -1);
  put('nose', 0, 0.08, 0.045, 0.012, 0);
  return pts;
}

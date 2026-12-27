// 拍到 core — two-person helpers.

export const GAP_TOL = 0.3; // in torso lengths
export const GAP_FALLOFF = 0.8;

/** Order detected people from image left to right by their shoulder midpoint. */
export function orderPeople(people) {
  const cx = (kp) => (kp.lShoulder.x + kp.rShoulder.x) / 2;
  return [...people].sort((a, b) => cx(a) - cx(b));
}

/** Horizontal distance between two people's body centres, in average torso lengths. */
export function pairGap(fa, fb) {
  if (!fa?.ok || !fb?.ok) return null;
  const c = (f) => (f.mode === 'full' ? f.hip.x : f.shoulder.x);
  return Math.abs(c(fb) - c(fa)) / ((fa.T + fb.T) / 2);
}

export function gapScore(actual, target) {
  if (actual == null || target == null) return null;
  const e = Math.max(0, Math.abs(actual - target) - GAP_TOL);
  return Math.max(0, 1 - e / GAP_FALLOFF);
}

export function gapTip(actual, target) {
  if (actual == null || target == null) return null;
  const d = actual - target;
  if (Math.abs(d) <= GAP_TOL) return null;
  return d > 0
    ? { id: 'pair:closer', text: d > 1 ? '两个人再靠近很多' : '两个人再靠近一点' }
    : { id: 'pair:apart', text: '两个人稍微分开一点' };
}

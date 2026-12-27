// 拍到 core — turn an image-space skeleton into pose features (mostly angles, degrees).
// See model.js for the sign conventions; every feature here is the inverse of the model.

import { PROPS, HEAD, SEGMENTS } from './model.js';

const R2D = 180 / Math.PI;
export const VIS = 0.5; // joints below this visibility are ignored
const HEAD_VIS = 0.3;

export const LIMB_FEATURES = Object.keys(SEGMENTS);
export const FEATURES = ['torsoLean', 'bodyTurn', ...LIMB_FEATURES, 'headYaw', 'headPitch', 'headRoll'];

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const vis = (kp, n, t = VIS) => kp[n] && kp[n].v >= t;
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * @param {Record<string,{x:number,y:number,v:number}>} kp
 * @returns {{ok:boolean, mode?:'full'|'upper', T?:number, hip?:{x,y}, shoulder?:{x,y},
 *   up?:number[], side?:number[], values:Record<string,number>, rel:Record<string,number>}}
 */
export function extractFeatures(kp) {
  const values = {}, rel = {};
  if (!vis(kp, 'lShoulder') || !vis(kp, 'rShoulder')) return { ok: false, values, rel };
  const S = mid(kp.lShoulder, kp.rShoulder);
  const hipsOk = vis(kp, 'lHip') && vis(kp, 'rHip');
  const earsOk = vis(kp, 'lEar', HEAD_VIS) && vis(kp, 'rEar', HEAD_VIS);

  let up, T, H, mode;
  if (hipsOk) {
    H = mid(kp.lHip, kp.rHip);
    const dx = S.x - H.x, dy = S.y - H.y;
    T = Math.hypot(dx, dy);
    if (T < 1e-6) return { ok: false, values, rel };
    up = [dx / T, dy / T];
    mode = 'full';
  } else {
    // Half-body shot: up is perpendicular to the shoulder line, pointing at the head.
    let sx = kp.lShoulder.x - kp.rShoulder.x, sy = kp.lShoulder.y - kp.rShoulder.y;
    const L = Math.hypot(sx, sy);
    if (L < 1e-6) return { ok: false, values, rel };
    up = [sy / L, -sx / L];
    const head = vis(kp, 'nose', HEAD_VIS) ? kp.nose : earsOk ? mid(kp.lEar, kp.rEar) : null;
    if (!head) return { ok: false, values, rel };
    if ((head.x - S.x) * up[0] + (head.y - S.y) * up[1] < 0) up = [-up[0], -up[1]];
    // Torso length from the neck (shoulder line to ears) — independent of body turn.
    const E = earsOk ? mid(kp.lEar, kp.rEar) : head;
    const neck = (E.x - S.x) * up[0] + (E.y - S.y) * up[1];
    T = Math.max(neck / PROPS.neck, L / (2 * PROPS.shoulderHalf));
    H = { x: S.x - up[0] * T, y: S.y - up[1] * T };
    mode = 'upper';
  }
  const side = [-up[1], up[0]];
  const toBody = (p, o) => [((p.x - o.x) * side[0] + (p.y - o.y) * side[1]) / T, ((p.x - o.x) * up[0] + (p.y - o.y) * up[1]) / T];

  values.torsoLean = Math.atan2(up[0], -up[1]) * R2D;
  rel.torsoLean = mode === 'full' ? 1 : 0.6;

  const span = Math.abs(toBody(kp.lShoulder, kp.rShoulder)[0]);
  if (kp.lShoulder.z != null && kp.rShoulder.z != null) {
    // A 3D detector tells us depth: the turn no longer depends on how broad the shoulders are.
    const dz = Math.abs(kp.lShoulder.z - kp.rShoulder.z) / T;
    values.bodyTurn = Math.atan2(dz, span) * R2D;
    rel.bodyTurn = 1;
  } else {
    values.bodyTurn = Math.acos(clamp(span / (2 * PROPS.shoulderHalf), 0, 1)) * R2D;
    rel.bodyTurn = mode === 'full' ? 0.8 : 0.5;
  }

  for (const [name, [from, to, len]] of Object.entries(SEGMENTS)) {
    if (!vis(kp, from) || !vis(kp, to)) continue;
    const [bx, by] = toBody(kp[to], kp[from]);
    const L = Math.hypot(bx, by);
    values[name] = Math.atan2(bx, -by) * R2D;
    rel[name] = clamp((L / PROPS[len] - 0.2) / 0.3, 0, 1);
  }

  // Head
  const noseOk = vis(kp, 'nose', HEAD_VIS);
  const eyesOk = vis(kp, 'lEye', HEAD_VIS) && vis(kp, 'rEye', HEAD_VIS);
  let roll = 0, rollRel = 0;
  if (eyesOk) {
    const [ex, ey] = toBody(kp.lEye, kp.rEye);
    const el = Math.hypot(ex, ey);
    roll = Math.atan2(-ey, ex) * R2D;
    rollRel = clamp((el / (HEAD.lEye[0] - HEAD.rEye[0]) - 0.35) / 0.3, 0, 1);
    if (ex > 0) { values.headRoll = roll; rel.headRoll = rollRel; } else roll = 0;
  }
  const oneEar = vis(kp, 'lEar', HEAD_VIS) ? kp.lEar : vis(kp, 'rEar', HEAD_VIS) ? kp.rEar : null;
  if (noseOk && oneEar) {
    const E = earsOk ? mid(kp.lEar, kp.rEar) : oneEar;
    let [vx, vy] = toBody(kp.nose, E);
    const r = (rollRel > 0.5 ? roll : 0) / R2D;
    const x0 = vx * Math.cos(r) - vy * Math.sin(r);
    const y0 = vx * Math.sin(r) + vy * Math.cos(r);
    const dy = HEAD.nose[1] - HEAD.lEar[1], dz = HEAD.nose[2] - HEAD.lEar[2];
    const R = Math.hypot(dy, dz), phi = Math.atan2(-dy, dz);
    const pitch = Math.asin(clamp(-y0 / R, -1, 1)) - phi;
    values.headPitch = pitch * R2D;
    rel.headPitch = 0.8;
    if (earsOk) {
      const depth = dz * Math.cos(pitch) + dy * Math.sin(pitch);
      values.headYaw = Math.asin(clamp(x0 / depth, -1, 1)) * R2D;
      rel.headYaw = 1;
    }
  }
  return { ok: true, mode, T, hip: H, shoulder: S, up, side, values, rel };
}

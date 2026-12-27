// 拍到 core — simple stick-figure illustrations of templates (SVG strings).

import { skeletonFor, UPPER_ONLY } from './templates/index.js';
import { buildSkeleton } from './model.js';

const LIMBS = [
  ['lShoulder', 'lElbow', 'lWrist'], ['rShoulder', 'rElbow', 'rWrist'],
  ['lHip', 'lKnee', 'lAnkle'], ['rHip', 'rKnee', 'rAnkle'],
];

function figure(kp, s, col) {
  const ok = (n) => kp[n] && kp[n].v >= 0.5;
  const P = (n) => `${kp[n].x.toFixed(1)},${kp[n].y.toFixed(1)}`;
  let out = '';
  if (ok('lHip') && ok('rHip')) {
    out += `<polygon points="${P('lShoulder')} ${P('rShoulder')} ${P('rHip')} ${P('lHip')}" fill="${col.body}" stroke="${col.body}" stroke-width="${s * 0.2}" stroke-linejoin="round"/>`;
  } else {
    const sx = (kp.lShoulder.x + kp.rShoulder.x) / 2, sy = (kp.lShoulder.y + kp.rShoulder.y) / 2;
    out += `<path d="M${P('lShoulder')} L${P('rShoulder')} L${sx.toFixed(1)},${(sy + s * 0.9).toFixed(1)} Z" fill="${col.body}" stroke="${col.body}" stroke-width="${s * 0.2}" stroke-linejoin="round"/>`;
  }
  LIMBS.forEach(([a, b, c], i) => {
    if (!ok(a) || !ok(b)) return;
    const pts = ok(c) ? `${P(a)} ${P(b)} ${P(c)}` : `${P(a)} ${P(b)}`;
    const color = i % 2 === 0 ? col.limbL : col.limbR;
    out += `<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="${(s * 0.13).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"/>`;
  });
  const hx = (kp.lEar.x + kp.rEar.x) / 2, hy = (kp.lEar.y + kp.rEar.y) / 2;
  out += `<circle cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="${(s * 0.2).toFixed(1)}" fill="${col.head}"/>`;
  // face direction mark
  out += `<circle cx="${kp.nose.x.toFixed(1)}" cy="${kp.nose.y.toFixed(1)}" r="${(s * 0.045).toFixed(1)}" fill="${col.mark}"/>`;
  return out;
}

/**
 * @param {object} tpl compiled template
 * @param {{mirrored?:boolean, colors?:object, pad?:number}} [opt]
 */
export function templateSvg(tpl, opt = {}) {
  const col = { body: '#2b2f3a', limbL: '#2b2f3a', limbR: '#5b6476', head: '#2b2f3a', mark: '#ff6a3d', ...(opt.colors || {}) };
  const s = 100;
  const side = opt.mirrored && tpl.compiled.mirrored ? tpl.compiled.mirrored : tpl.compiled.normal;
  const poses = tpl.people === 1 ? [side.pose] : side.people.map((p) => p.pose);
  const dx = tpl.people === 1 ? 0 : tpl.pair.dx * s;
  const kps = poses.map((p, i) => {
    const kp = skeletonFor(p, tpl.shot, { cx: 300 + (i - (poses.length - 1) / 2) * dx, cy: 300, scale: s });
    // keep the drawn figure honest about what the camera sees
    return kp;
  });
  const pts = kps.flatMap((kp) => Object.values(kp).filter((p) => p.v >= 0.5));
  const pad = opt.pad ?? s * 0.35;
  const x0 = Math.min(...pts.map((p) => p.x)) - pad, x1 = Math.max(...pts.map((p) => p.x)) + pad;
  const y0 = Math.min(...pts.map((p) => p.y)) - pad, y1 = Math.max(...pts.map((p) => p.y)) + pad * (UPPER_ONLY.has(tpl.shot) ? 2.4 : 1);
  const body = kps.map((kp) => figure(kp, s, col)).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0.toFixed(0)} ${y0.toFixed(0)} ${(x1 - x0).toFixed(0)} ${(y1 - y0).toFixed(0)}" role="img" aria-label="${tpl.name}">${body}</svg>`;
}

/** Target skeleton placed over a live person (same hip position and size) for the ghost overlay. */
export function ghostSkeleton(side, feats, shot) {
  if (!feats?.ok) return null;
  const kp = skeletonFor(side.pose, shot, { cx: feats.hip.x, cy: feats.hip.y, scale: feats.T });
  return kp;
}


// 拍到 core — 几何: pulling a photo straight.
//
// The photo is first redrawn on a sheet of its own size, "the straightened photo": 扭曲度 bends
// it, 垂直 and 水平 tilt it, 旋转, 长宽比, 缩放 and the two offsets move it, and Upright (edit.up)
// is one more tilt, worked out from the lines in the picture (core/lrupright.js). 裁剪 then cuts
// from that sheet exactly as it used to cut from the photo (core/lrgeom.js). Where the sheet
// shows nothing of the photo it is white. Masks and mended spots stay on the photo itself, so
// they move with what they were put on.
//
// Everything is counted from the middle of the photo in units of half its diagonal, so the same
// numbers do the same to a small copy. A point (u, v) of the sheet, in fractions, shows the photo at
//   n = M · (u, v, 1)                       the tilts and moves, backwards (3 × 3, by rows)
//   p = n.xy / n.z
//   p = p · (1 + k·|p|²) / (1 + k)          扭曲度; the corners stay where they are
//   photo = 0.5 + p · (sx, sy)
// warpPoint does this in JS and WARP_GLSL in a shader: change one, change the other.

import { cropMatrix, cropPixels, maxCropSize, fitCrop, applyAffine } from './lrgeom.js';

/** The settings of 几何, by Lightroom's names, with the values that mean "no change". */
export const GEOMETRY_DEFAULTS = {
  LensManualDistortionAmount: 0, PerspectiveVertical: 0, PerspectiveHorizontal: 0, PerspectiveRotate: 0,
  PerspectiveAspect: 0, PerspectiveScale: 100, PerspectiveX: 0, PerspectiveY: 0, CropConstrainToWarp: 0,
};
/** The ones that move pixels (锁定裁剪 only says what the crop does about it). */
export const WARP_KEYS = Object.keys(GEOMETRY_DEFAULTS).filter((k) => k !== 'CropConstrainToWarp');
/** Upright's ways of working out the tilt. 引导式 is drawn by hand, the others look at the picture. */
export const UPRIGHT_MODES = [
  { id: 'guided', name: '引导式' }, { id: 'auto', name: '自动' }, { id: 'level', name: '水平' }, { id: 'vertical', name: '垂直' }, { id: 'full', name: '完全' },
];
export const MAX_GUIDES = 4;

const TILT = 30;    // degrees of tilt at 垂直 / 水平 = 100
export const FOCAL = 1.3;  // how far the lens is taken to be from the picture, in half diagonals (about a 28 mm lens)
const BEND = 0.3;   // k at 扭曲度 = -100 (must stay under 1/3, or the picture folds over)
const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const rad = (d) => d * Math.PI / 180;
export const mul3 = (a, b) => [ // b first, then a
  a[0] * b[0] + a[1] * b[3] + a[2] * b[6], a[0] * b[1] + a[1] * b[4] + a[2] * b[7], a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
  a[3] * b[0] + a[4] * b[3] + a[5] * b[6], a[3] * b[1] + a[4] * b[4] + a[5] * b[7], a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
  a[6] * b[0] + a[7] * b[3] + a[8] * b[6], a[6] * b[1] + a[7] * b[4] + a[8] * b[7], a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
];
export function inv3(m) {
  const a = m[4] * m[8] - m[5] * m[7], b = m[5] * m[6] - m[3] * m[8], c = m[3] * m[7] - m[4] * m[6];
  const det = m[0] * a + m[1] * b + m[2] * c || 1e-12;
  return [
    a / det, (m[2] * m[7] - m[1] * m[8]) / det, (m[1] * m[5] - m[2] * m[4]) / det,
    b / det, (m[0] * m[8] - m[2] * m[6]) / det, (m[2] * m[3] - m[0] * m[5]) / det,
    c / det, (m[1] * m[6] - m[0] * m[7]) / det, (m[0] * m[4] - m[1] * m[3]) / det,
  ];
}

/**
 * Upright as an edit keeps it: {mode, h, lines?}. h = the tilt as eight numbers (a 3 × 3 table by
 * rows, its last number 1), from the photo to the straightened photo, in half diagonals from the
 * middle; lines = the guides of 引导式, each [x1, y1, x2, y2] in fractions of the photo.
 * @returns the same object when it is already clean, or null when there is nothing in it
 */
export function cleanUpright(up) {
  if (!up || typeof up !== 'object') return null;
  if (Object.isFrozen(up) && Object.isFrozen(up.h)) return up;
  const mode = UPRIGHT_MODES.some((m) => m.id === up.mode) ? up.mode : null;
  const h = Array.isArray(up.h) && up.h.length >= 8 ? up.h.slice(0, 8).map(Number) : null;
  if (!mode || !h || !h.every(Number.isFinite)) return null;
  const out = { mode, h: Object.freeze(h.map((v) => Math.round(v * 1e7) / 1e7)) };
  if (mode === 'guided') {
    const lines = (Array.isArray(up.lines) ? up.lines : []).filter((l) => Array.isArray(l) && l.length >= 4 && l.slice(0, 4).every((v) => Number.isFinite(Number(v))))
      .slice(0, MAX_GUIDES).map((l) => Object.freeze(l.slice(0, 4).map((v) => Math.round(Math.min(1, Math.max(0, Number(v))) * 1e5) / 1e5)));
    out.lines = Object.freeze(lines);
  }
  return Object.freeze(out);
}
const flatUp = (up) => !up || up.h.every((v, i) => Math.abs(v - I3[i]) < 1e-9);

/** From the photo to the straightened photo, in half diagonals from the middle (hw, hh = half the photo's width and height). */
function forward(s, up, hw, hh) {
  const val = (k) => (k in s ? Number(s[k]) : GEOMETRY_DEFAULTS[k]);
  let F = up ? [...up.h, 1] : I3;
  const v = val('PerspectiveVertical'), hz = val('PerspectiveHorizontal'), turn = val('PerspectiveRotate'), asp = val('PerspectiveAspect');
  if (v) { const a = rad(v * TILT / 100); F = mul3([1, 0, 0, 0, 1 / Math.cos(a), 0, 0, -Math.tan(a) / FOCAL, 1], F); }
  if (hz) { const a = rad(hz * TILT / 100); F = mul3([1 / Math.cos(a), 0, 0, 0, 1, 0, -Math.tan(a) / FOCAL, 0, 1], F); }
  if (turn) { const c = Math.cos(rad(turn)), q = Math.sin(rad(turn)); F = mul3([c, -q, 0, q, c, 0, 0, 0, 1], F); }
  if (asp) F = mul3(asp > 0 ? [1 / (1 + asp / 100), 0, 0, 0, 1, 0, 0, 0, 1] : [1, 0, 0, 0, 1 / (1 - asp / 100), 0, 0, 0, 1], F);
  const z = val('PerspectiveScale') / 100;
  return mul3([z, 0, val('PerspectiveX') / 100 * hw, 0, z, val('PerspectiveY') / 100 * hh, 0, 0, 1], F);
}

/**
 * What 几何 does to a photo of w × h, or null when it does nothing.
 * @param {{s:object, up?:object|null}} edit
 * @returns {{m:number[], f:number[], k:number, sx:number, sy:number, key:string}|null} m = sheet (fractions) → photo
 *   before 扭曲度 (half diagonals); f = the way back, photo (half diagonals) → sheet (fractions); key = one text for all of it
 */
export function warpOf(edit, w, h) {
  const s = edit?.s || {}, up = flatUp(edit?.up) ? null : edit.up;
  if (!up && !WARP_KEYS.some((k) => k in s && Number(s[k]) !== GEOMETRY_DEFAULTS[k])) return null;
  const R = Math.hypot(w, h) / 2, hw = w / 2 / R, hh = h / 2 / R, F = forward(s, up, hw, hh);
  let m = mul3(inv3(F), [w / R, 0, -hw, 0, h / R, -hh, 0, 0, 1]);
  const z = m[6] * 0.5 + m[7] * 0.5 + m[8] || 1; // in front of the lens the third number is above zero
  m = m.map((v) => v / z);
  const k = -BEND * Math.min(100, Math.max(-100, Number(s.LensManualDistortionAmount) || 0)) / 100;
  return { m, f: mul3([R / w, 0, 0.5, 0, R / h, 0.5, 0, 0, 1], F), k, sx: R / w, sy: R / h, key: `${m.map((v) => +v.toFixed(7)).join(',')}|${k}` };
}
/** 扭曲度 taken out of a place in the photo (half diagonals from the middle): where it would be without the bend. */
function unbend(k, x, y) {
  if (!k) return [x, y];
  const rs = Math.hypot(x, y), g = 1 + k;
  let r = rs;
  for (let i = 0; i < 12; i++) r -= (r * (1 + k * r * r) / g - rs) / Math.max(0.05, (1 + 3 * k * r * r) / g); // the radius r with r·(1 + k·r²)/(1 + k) = rs
  return rs > 1e-9 ? [x * r / rs, y * r / rs] : [x, y];
}
/**
 * A place in the photo as Upright counts it: 扭曲度 taken out. In and out in half diagonals from the middle.
 * @param {object} s the edit's settings (only 扭曲度 matters)
 */
export const unbendPlace = (s, x, y) => unbend(-BEND * Math.min(100, Math.max(-100, Number(s?.LensManualDistortionAmount) || 0)) / 100, x, y);
/** The same for a place given in fractions of the photo. */
export function uprightPlace(s, w, h, u, v) {
  const R = Math.hypot(w, h) / 2;
  return unbendPlace(s, (u - 0.5) * w / R, (v - 0.5) * h / R);
}
const FAR = -9; // a place that is certainly not on the photo
/** A place on the straightened photo → the place in the photo it shows (fractions; may lie outside 0..1). */
export function warpPoint(wp, u, v) {
  if (!wp) return [u, v];
  const m = wp.m, z = m[6] * u + m[7] * v + m[8];
  if (z <= 1e-6) return [FAR, FAR];
  const x = (m[0] * u + m[1] * v + m[2]) / z, y = (m[3] * u + m[4] * v + m[5]) / z, d = (1 + wp.k * (x * x + y * y)) / (1 + wp.k);
  return [0.5 + x * d * wp.sx, 0.5 + y * d * wp.sy];
}
/** A place in the photo → where it is on the straightened photo (fractions). */
export function unwarpPoint(wp, u, v) {
  if (!wp) return [u, v];
  const [x, y] = unbend(wp.k, (u - 0.5) / wp.sx, (v - 0.5) / wp.sy), f = wp.f, z = f[6] * x + f[7] * y + f[8];
  if (z <= 1e-6) return [FAR, FAR];
  return [(f[0] * x + f[1] * y + f[2]) / z, (f[3] * x + f[4] * y + f[5]) / z];
}

/** The same for a shader: wpPoint(q). u_wp_m = warpOf's m (by rows: send it turned over), u_wp_k = (k, sx, sy); sx = 0 means no 几何. */
export const WARP_GLSL = `
uniform mat3 u_wp_m;
uniform vec3 u_wp_k;
vec2 wpPoint(vec2 q) {
  if (u_wp_k.y == 0.0) return q;
  vec3 n = u_wp_m * vec3(q, 1.0);
  if (n.z <= 0.000001) return vec2(-9.0);
  vec2 p = n.xy / n.z;
  p *= (1.0 + u_wp_k.x * dot(p, p)) / (1.0 + u_wp_k.x);
  return 0.5 + p * u_wp_k.yz;
}`;
/** warpOf's numbers as a shader wants them: {m: Float32Array(9) by columns, k: [k, sx, sy]}. */
export function warpUniforms(wp) {
  if (!wp) return { m: new Float32Array(I3), k: [0, 0, 0] };
  const m = wp.m;
  return { m: new Float32Array([m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]), k: [wp.k, wp.sx, wp.sy] };
}

/**
 * Draw the straightened, cropped picture with plain arithmetic (the web layer does it in WebGL
 * when it can; this is the same picture). White where the photo has nothing.
 * @param src RGBA pixels of the photo (or a smaller copy), sw × sh
 * @param {number[]} m from the finished picture to the straightened photo, in fractions (cropMatrix)
 * @param {{r:number, b:number}|null} [ca] 移除色差 (core/lroptics.js measureFringe): how much bigger red and blue are drawn than green
 * @returns {Uint8ClampedArray} RGBA, dw × dh
 */
export function warpPixels(src, sw, sh, dw, dh, m, wp, ca = null) {
  const out = new Uint8ClampedArray(dw * dh * 4);
  const tap = (u, v, c) => { // one colour of the photo at a place given in fractions
    const px = Math.min(sw - 1, Math.max(0, u * sw - 0.5)), py = Math.min(sh - 1, Math.max(0, v * sh - 0.5));
    const x0 = Math.floor(px), y0 = Math.floor(py), x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1), tx = px - x0, ty = py - y0;
    const top = src[(y0 * sw + x0) * 4 + c] + (src[(y0 * sw + x1) * 4 + c] - src[(y0 * sw + x0) * 4 + c]) * tx, bot = src[(y1 * sw + x0) * 4 + c] + (src[(y1 * sw + x1) * 4 + c] - src[(y1 * sw + x0) * 4 + c]) * tx;
    return top + (bot - top) * ty;
  };
  for (let y = 0, j = 0; y < dh; y++) {
    const fv = (y + 0.5) / dh;
    for (let x = 0; x < dw; x++, j += 4) {
      const fu = (x + 0.5) / dw, [u, v] = warpPoint(wp, m[0] * fu + m[2] * fv + m[4], m[1] * fu + m[3] * fv + m[5]);
      const a = Math.min(1, Math.max(0, Math.min(Math.min(u, 1 - u) * sw, Math.min(v, 1 - v) * sh) + 0.5)); // a soft edge, one pixel wide
      out[j + 3] = 255;
      if (a <= 0) { out[j] = out[j + 1] = out[j + 2] = 255; continue; }
      const px = Math.min(sw - 1, Math.max(0, u * sw - 0.5)), py = Math.min(sh - 1, Math.max(0, v * sh - 0.5));
      const x0 = Math.floor(px), y0 = Math.floor(py), x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1), tx = px - x0, ty = py - y0;
      const a00 = (y0 * sw + x0) * 4, a10 = (y0 * sw + x1) * 4, a01 = (y1 * sw + x0) * 4, a11 = (y1 * sw + x1) * 4;
      for (let c = 0; c < 3; c++) {
        const top = src[a00 + c] + (src[a10 + c] - src[a00 + c]) * tx, bot = src[a01 + c] + (src[a11 + c] - src[a01 + c]) * tx;
        out[j + c] = 255 + (top + (bot - top) * ty - 255) * a;
      }
      if (ca) for (const [c, k] of [[0, ca.r], [2, ca.b]]) if (k) out[j + c] = 255 + (tap(0.5 + (u - 0.5) * (1 + k), 0.5 + (v - 0.5) * (1 + k), c) - 255) * a;
    }
  }
  return out;
}

// ---------- 锁定裁剪: the crop stays where the photo is ----------
const RIM = (() => { // places along the edge of the finished picture, in fractions
  const pts = [];
  for (let i = 0; i < 8; i++) { const t = i / 8; pts.push([t, 0], [1, t], [1 - t, 1], [0, 1 - t]); }
  return pts;
})();
const SLACK = 0.0015;
/** Does every part of the crop show the photo (and none of the white around it)? */
export function cropShowsPhoto(crop, w, h, wp) {
  if (!wp) return true;
  const m = cropMatrix(crop, w, h);
  for (const [fu, fv] of RIM) {
    const [u, v] = warpPoint(wp, ...applyAffine(m, fu, fv));
    if (u < -SLACK || v < -SLACK || u > 1 + SLACK || v > 1 + SLACK) return false;
  }
  return true;
}
/** The crop made smaller around (cx, cy) until it shows only the photo; null when even a tiny one does not. */
function shrunk(crop, cx, cy, w, h, wp) {
  const at = (t) => fitCrop({ ...crop, cx, cy, w: crop.w * t, h: crop.h * t }, w, h);
  if (cropShowsPhoto(at(1), w, h, wp)) return { crop: at(1), t: 1 };
  if (!cropShowsPhoto(at(0.03), w, h, wp)) return null;
  let lo = 0.03, hi = 1;
  for (let i = 0; i < 14; i++) { const t = (lo + hi) / 2; if (cropShowsPhoto(at(t), w, h, wp)) lo = t; else hi = t; }
  return { crop: at(lo), t: lo };
}
/** The biggest crop of this one's shape, turn and 拉直 that shows only the photo. */
export function biggestCrop(crop, w, h, wp) {
  const p = cropPixels(crop, w, h), big = maxCropSize(p.ow, p.oh, p.W / p.H, crop.angle);
  const full = { ...crop, w: big.W / p.ow, h: big.H / p.oh, cx: 0.5, cy: 0.5 };
  if (!wp) return fitCrop(full, w, h);
  // start where the middle of the photo went (as the turned picture counts it), then walk towards more room
  const turned = cropMatrix({ ...full, w: 1, h: 1, angle: 0 }, w, h), back = (u, v) => { // straightened photo → turned picture
    const det = turned[0] * turned[3] - turned[1] * turned[2] || 1e-12, x = u - turned[4], y = v - turned[5];
    return [(turned[3] * x - turned[2] * y) / det, (turned[0] * y - turned[1] * x) / det];
  };
  const [mx, my] = back(...unwarpPoint(wp, 0.5, 0.5));
  let best = null;
  for (const [cx, cy] of [[mx, my], [0.5, 0.5], [(mx + 0.5) / 2, (my + 0.5) / 2]]) {
    const s = shrunk(full, Math.min(1, Math.max(0, cx)), Math.min(1, Math.max(0, cy)), w, h, wp);
    if (s && (!best || s.t > best.t)) best = { ...s, cx: s.crop.cx, cy: s.crop.cy };
  }
  if (!best) return fitCrop({ ...full, w: full.w * 0.03, h: full.h * 0.03 }, w, h);
  for (let step = 0.12; step > 0.002; step /= 2) {
    for (let again = true, n = 0; again && n < 8; n++) {
      again = false;
      for (const [dx, dy] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
        const s = shrunk(full, Math.min(1, Math.max(0, best.cx + dx)), Math.min(1, Math.max(0, best.cy + dy)), w, h, wp);
        if (s && s.t > best.t + 1e-4) { best = { ...s, cx: s.crop.cx, cy: s.crop.cy }; again = true; }
      }
    }
  }
  return best.crop;
}
const sameSize = (a, b) => Math.abs(a.w - b.w) < 0.004 && Math.abs(a.h - b.h) < 0.004;
/**
 * 锁定裁剪 after a change. A crop that was as big as the old 几何 allowed becomes as big as the
 * new one allows; any other crop stays, and only shrinks when it would show white.
 * @param before the 几何 the crop was made under (warpOf, or null); after = the 几何 now
 */
export function constrainCrop(crop, w, h, before, after) {
  if (sameSize(crop, biggestCrop(crop, w, h, before))) return biggestCrop(crop, w, h, after);
  if (cropShowsPhoto(crop, w, h, after)) return crop;
  return shrunk(crop, crop.cx, crop.cy, w, h, after)?.crop || biggestCrop(crop, w, h, after);
}

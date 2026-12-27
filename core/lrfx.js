// 拍到 core — Lightroom's two "Effects": the post-crop vignette (highlight priority) and grain.
// Unlike the colour operators these depend on where a pixel is, so they are not in the colour
// table: core/lrlook.js draws them last, once in plain JS (applyLook) and once in GLSL (LOOK_GLSL).
// The numbers come from Lightroom itself (scripts/lrcal/fit_fx.py, batch e).
//
// Vignette, as measured:
//   1. Where. R = squared distance from the centre, 0 in the middle and 1 in the corners, measured
//      across the frame's own ellipse (Roundness 0), a circle (+100) or a rounded rectangle (-100).
//      The mask is w = 1 / (1 + exp(-k * (logit(R) - x0))) ^ nu: Midpoint moves x0, Feather sets k.
//   2. How much. The picture is scaled by (1 - B * w) in a gamma 2.4 space, so the gain in linear
//      light is G = (1 - B * w) ^ 2.4. B grows with Amount; Amount -50 gives G = 1/8 in the corners.
//   3. On the pixel. The gain multiplies a "scene" value u = x * exp(C * x ^ P) of the linear-light
//      value x, per channel, and the result is turned back into x. Dark and middle tones are simply
//      multiplied; bright ones keep more (white behaves as if it were 4.2 times brighter).
//      Highlight Contrast shrinks the stops of the gain for bright pixels.
// Grain: the same random value added to R, G and B. Its spread does not depend on brightness
// (except right next to black and white) and grows in proportion to Amount.

import { srgbToLin, linToSrgb } from './lrspace.js';

// <fitted>
/** Tone of the vignette: [C, P] of the scene value, [H0, Q0, HP] of Highlight Contrast. */
export const FX_TONE = [1.4427, 2.4329, 0.9774, 0.2478, 4.9396];
/** Mask: centre x0 = cubic in Midpoint + xf in Feather; steepness k; amount exponents; roundness. */
export const FX_MASK = { x0: [-1.4449, 2.7194, -2.0111, 2.6887], xf: [0.5769, 2.155], k: [1.063, 0.9605, -0.0374], v: [-0.0074, -0.0209, 1.4481, 5.5127], ea: 1.3657, bf: 0.1358, bm: 0.945, n: [0.066, 2.3714, 4.9254, 0.4622], eb: 1.3897, nu: 2.7822 };
/** Grain: [levels of noise per unit of Amount, sd left at Size 60, fade width in levels]. */
export const FX_GRAIN = [1.298, 0.728, 11.755];
// </fitted>

/** The mask scales the picture in a gamma 2.4 space. */
export const FX_GAMMA = 2.4;
const X_MIN = 1e-4;   // linear light below this (level 0.3) counts as black
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * p[8..15] of a look: [B, x0, k, n, circle, highlight, aspect, nu].
 *   B         strength: > 0 darkens, < 0 lightens, 0 = no vignette
 *   x0, k, nu the mask over logit(R), see the top of this file
 *   n         exponent of the shape (2 = ellipse, large = rectangle); circle = 0..1 mix towards a circle
 *   highlight how much Highlight Contrast protects bright pixels
 *   aspect    negative Roundness: the fall-off is as wide in pixels on every side (power on width / height)
 */
export function lrVignetteParams({ s }) {
  const a = clamp(s.PostCropVignetteAmount / 100, -1, 1);
  if (!a) return [0, 0, 1, 2, 0, 0, 0, 1];
  const M = FX_MASK, m = clamp(s.PostCropVignetteMidpoint / 100, 0, 1), f = clamp(s.PostCropVignetteFeather, 1, 100) / 100;
  const r = clamp(s.PostCropVignetteRoundness / 100, -1, 1), fm = f - 0.5, mm = m - 0.5;
  // where the mask is at half strength (xh), how steep it is (k) and how lopsided (nu)
  let xh = M.x0[0] + m * (M.x0[1] + m * (M.x0[2] + m * M.x0[3])) + M.xf[0] * fm + M.xf[1] * fm * fm;
  let k = M.k[0] * Math.pow(f, -M.k[1]) * Math.exp(M.k[2] * mm);
  let nu = Math.exp(clamp(M.v[0] + M.v[1] * mm + M.v[2] * fm + M.v[3] * mm * fm, -0.7, 1.1));
  let n = 2, aspect = 0;
  if (r < 0) {
    n = 2 * Math.exp(-M.n[0] * r + M.n[1] * r * r);
    aspect = 0.5 * (1 - Math.exp(M.n[2] * r));
    k *= Math.exp(-M.n[3] * r);                   // squarer shapes fall off faster
    xh -= Math.log(Math.pow(2, 2 / n) - 1);       // keeps the Midpoint 50 edge on the middle of the frame's sides
  }
  const x0 = xh + Math.log(Math.pow(2, 1 / nu) - 1) / k;
  if (a > 0) return [-(Math.pow(1 + a, M.eb) - 1), x0, k, n, Math.max(r, 0), 0, aspect, nu * M.nu];
  // bm < 1: Amount -100 still leaves a trace of the picture in the corners
  const B = Math.min(0.98, M.bm * (1 - Math.pow(1 + a, M.ea)) * (1 + M.bf * f * f * f));
  return [B, x0, k, n, Math.max(r, 0), FX_TONE[2] * clamp(s.PostCropVignetteHighlightContrast / 100, 0, 1), aspect, nu];
}

/**
 * p[16..19] of a look: [noise strength in 0..255 levels for noise of -0.5..0.5, fade width in levels, 0, 0].
 * Size above 25 lowers the spread as measured (the grains themselves cannot grow: the noise is per pixel);
 * Frequency does not change the spread.
 */
export function lrGrainParams({ s }) {
  const [gain, at60, edge] = FX_GRAIN, amount = clamp(s.GrainAmount, 0, 100);
  if (!amount) return [0, edge, 0, 0];
  const size = Math.max(0.4, 1 - (1 - at60) / 35 * Math.max(0, s.GrainSize - 25));
  return [gain * amount * size, edge, 0, 0];
}

/** How much of the grain a level keeps: all of it, except within `edge` levels of black and white. */
export function grainFade(v, edge) {
  const d = (v < 255 - v ? v : 255 - v) / edge;
  return d < 0 ? 0 : d > 1 ? 1 : d;
}

/**
 * The vignette's gain over a picture of w x h pixels.
 * @param {ArrayLike<number>} p the look's numbers (p[8..15] = lrVignetteParams)
 * @returns {(x:number, y:number)=>number} ln of the linear-light gain at pixel (x, y)
 */
export function vignetteField(w, h, p) {
  const B = p[8], x0 = p[9], k = p[10], n = p[11], circle = p[12], nu = p[15];
  const ax = Math.pow(w / h, p[14]), sw = w / Math.max(w, h), sh = h / Math.max(w, h), s2 = sw * sw + sh * sh;
  // per column and per row: the two halves of R for the shape and for the circle
  const ex = new Float32Array(w), cx = new Float32Array(w), ey = new Float32Array(h), cy = new Float32Array(h);
  for (let x = 0; x < w; x++) {
    const d = Math.abs((x + 0.5) / w - 0.5) * 2;
    ex[x] = Math.pow(Math.max(1 - (1 - d) * ax, 0), n); cx[x] = d * d * sw * sw / s2;
  }
  for (let y = 0; y < h; y++) {
    const d = Math.abs((y + 0.5) / h - 0.5) * 2;
    ey[y] = Math.pow(Math.max(1 - (1 - d) / ax, 0), n); cy[y] = d * d * sh * sh / s2;
  }
  // ln gain as a table over R: the same formula as the shader
  const N = 16384, tab = new Float32Array(N + 2);
  for (let i = 0; i <= N; i++) {
    const R = clamp(i / N, 1e-4, 0.999);
    const wgt = 1 / (1 + Math.exp(clamp(-k * (Math.log(R / (1 - R)) - x0), -15, 15)));
    tab[i] = FX_GAMMA * Math.log(Math.max(1 - B * Math.pow(wgt, nu), 1e-4));
  }
  tab[N + 1] = tab[N];
  const round = n === 2, e = 2 / n;
  return (x, y) => {
    const q = (ex[x] + ey[y]) / 2, shape = round ? q : Math.pow(q, e);
    const f = clamp(shape + (cx[x] + cy[y] - shape) * circle, 0, 1) * N, i = f | 0;
    return tab[i] + (tab[i + 1] - tab[i]) * (f - i);
  };
}

/** Scene value of a linear-light value, as a logarithm: ln x + C * x ^ P. */
const sceneLn = (x) => Math.log(x) + FX_TONE[0] * Math.pow(x, FX_TONE[1]);

/** Linear-light y with sceneLn(y) = rhs. Newton on t = ln y from the far side of the answer; 3 steps are enough. */
export function sceneInverse(rhs, steps = 3) {
  const C = FX_TONE[0], P = FX_TONE[1];
  let t = rhs < 0 ? rhs : 0;
  for (let i = 0; i < steps; i++) { const e = Math.exp(P * t); t -= (t + C * e - rhs) / (1 + C * P * e); }
  return Math.exp(t);
}

/** How strongly Highlight Contrast holds a level (q = 0..1, sRGB-encoded): 0 below Q0, 1 at white. */
const highlightKeep = (q) => Math.pow(clamp((q - FX_TONE[3]) / (1 - FX_TONE[3]), 0, 1), FX_TONE[4]);

/**
 * One channel value through the vignette, the formula itself (the shader is this line by line).
 * @param {number} v 0..255, sRGB-encoded   @param {number} lng ln of the gain (vignetteField)
 * @param {number} hc p[13]                 @returns {number} 0..255
 */
export function vignetteLevel(v, lng, hc) {
  const q = clamp(v / 255, 0, 1), x = Math.max(srgbToLin(q), X_MIN);
  const rhs = sceneLn(x) + lng * (1 - hc * highlightKeep(q));
  return linToSrgb(Math.min(sceneInverse(rhs), 1)) * 255;
}

// The saved photo runs vignetteLevel for every channel of every pixel, so it reads two small tables
// instead: sceneLn and highlightKeep per level, and the level for each scene value.
const NI = 2048;
let TABLES = null;
function tables() {
  if (TABLES) return TABLES;
  const ln = new Float32Array(257), keep = new Float32Array(257), level = new Float32Array(NI + 2);
  for (let v = 0; v <= 256; v++) { const q = Math.min(v, 255) / 255; ln[v] = sceneLn(Math.max(srgbToLin(q), X_MIN)); keep[v] = highlightKeep(q); }
  const lo = ln[0], step = (ln[255] - lo) / NI;
  for (let j = 0; j <= NI + 1; j++) level[j] = linToSrgb(Math.min(sceneInverse(lo + Math.min(j, NI) * step, 30), 1)) * 255;
  return (TABLES = { ln, keep, level, lo, perStep: 1 / step });
}

/** vignetteLevel from the tables (the same numbers to within 0.05 of a level). */
export function vignetteTone(v, lng, hc) {
  const T = tables(), c = v < 0 ? 0 : v > 255 ? 255 : v, i = c | 0, u = c - i;
  const g = hc ? lng * (1 - hc * (T.keep[i] + (T.keep[i + 1] - T.keep[i]) * u)) : lng;
  const f = (T.ln[i] + (T.ln[i + 1] - T.ln[i]) * u + g - T.lo) * T.perStep;
  if (f <= 0) return 0;
  if (f >= NI) return 255;
  const j = f | 0;
  return T.level[j] + (T.level[j + 1] - T.level[j]) * (f - j);
}

/** p[i] of a look as the shaders read it: the 24 numbers travel as six vec4 (uniform vec4 u_lr_p[6]). */
export const lrP = (i) => `u_lr_p[${i >> 2}].${'xyzw'[i & 3]}`;

/** GLSL (ES 1.0) for the same maths; core/lrlook.js pastes it into LOOK_GLSL. v = colour 0..255. */
const fl = (v) => { const r = +v.toFixed(5); return Number.isInteger(r) ? r + '.0' : String(r); };   // a number as a GLSL float
export const FX_GLSL = `
vec3 lrFxLin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 lrFxSrgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
vec3 lrVignette(vec3 v, vec2 uv, vec2 size) {
  vec2 d = abs(uv - 0.5) * 2.0;
  float ax = pow(size.x / size.y, ${lrP(14)}), n = ${lrP(11)};
  vec2 e = max(1.0 - (1.0 - d) * vec2(ax, 1.0 / ax), 0.0);
  float R = pow((pow(e.x, n) + pow(e.y, n)) * 0.5, 2.0 / n);
  vec2 s = size / max(size.x, size.y);
  R = clamp(mix(R, dot(d * d, s * s) / dot(s, s), ${lrP(12)}), 0.0001, 0.999);
  float w = 1.0 / (1.0 + exp(clamp(-${lrP(10)} * (log(R / (1.0 - R)) - ${lrP(9)}), -15.0, 15.0)));
  float lg = ${fl(FX_GAMMA)} * log(max(1.0 - ${lrP(8)} * pow(w, ${lrP(15)}), 0.0001));
  vec3 q = clamp(v / 255.0, 0.0, 1.0);
  vec3 x = max(lrFxLin(q), ${fl(X_MIN)});
  vec3 keep = pow(clamp((q - ${fl(FX_TONE[3])}) / ${fl(1 - FX_TONE[3])}, 0.0, 1.0), vec3(${fl(FX_TONE[4])}));
  vec3 rhs = log(x) + ${fl(FX_TONE[0])} * pow(x, vec3(${fl(FX_TONE[1])})) + lg * (1.0 - ${lrP(13)} * keep);
  vec3 t = min(rhs, 0.0);
  for (int i = 0; i < 3; i++) { vec3 ex = exp(${fl(FX_TONE[1])} * t); t -= (t + ${fl(FX_TONE[0])} * ex - rhs) / (1.0 + ${fl(FX_TONE[0] * FX_TONE[1])} * ex); }
  return lrFxSrgb(min(exp(t), 1.0)) * 255.0;
}
vec3 lrGrain(vec3 v, float noise) {
  return v + noise * ${lrP(16)} * clamp(min(v, 255.0 - v) / ${lrP(17)}, 0.0, 1.0);
}`;

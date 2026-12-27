// 拍到 core — Lightroom's tone curve: the point curve (all channels, then red / green / blue) and the
// parametric curve (shadows, darks, lights, highlights with their split points).
// Measured on Lightroom (scripts/lrcal/fit_curve.py, chart c09 in batches c and w):
//  - The points of a curve are sRGB-encoded levels 0..255. The curve through them is a natural cubic
//    spline (it may swing past the points a little, as in Lightroom), flat before the first point and
//    after the last one.
//  - Lightroom runs its curves on ProPhoto channels in the sRGB encoding.
//  - The master curve keeps the hue. All three channels move along one straight line, the chord of the
//    curve between a low and a high anchor. The anchors are the darkest and the brightest channel, eased
//    towards the middle channel so nothing jumps where two channels cross:
//      low  = min + (mid - min) * (1 - t)^2 / 2,   high = max - (max - mid) * t^2 / 2,   t = (mid - min) / (max - min).
//  - The red / green / blue curves come after the master curve, each on its own channel, hue not kept.
//  - The parametric curve is one more curve of the master kind (hue kept the same way). Each slider bends
//    the curve as a smooth piecewise cubic with its joints at the split points.
// Not measured, so assumed: parametric sliders add up; the parametric curve runs before the point curve;
// sliders grow in a straight line from 0 through the measured -50 / +50 to -100 / +100 (the curve is then
// clipped and kept from falling); with other split points the slopes stay and the heights follow the widths.
import { clamp01, srgbToLin, linToSrgb } from './lrspace.js';

const KEYS = ['ToneCurvePV2012', 'ToneCurvePV2012Red', 'ToneCurvePV2012Green', 'ToneCurvePV2012Blue'];
const SLIDERS = ['Shadows', 'Darks', 'Lights', 'Highlights'];
const N = 1024;                                   // steps of the lookup tables the operator uses
const SPLITS = [0, 63.75, 127.5, 191.25, 255];    // joints of the parametric curve with the default split points

// <fitted>
// Per slider, measured at -50 (neg) and +50 (pos): how far the curve moves (levels 0..255) at the three
// split points, then how much its slope changes at black, at the three split points and at white.
const PARAM = {
  Shadows: { neg: [-11.47, 0, 0, -1.109, 0.213, 0, 0, 0], pos: [11.01, 0, 0, 0.603, -0.192, 0, 0, 0] },
  Darks: { neg: [-29.89, -21.52, -7.48, -1.213, 0.005, 0.208, 0.203, -0.004], pos: [20.53, 21, 7.32, 0.587, 0.192, -0.163, -0.204, 0] },
  Lights: { neg: [-4.49, -19.92, -26.21, -0.001, -0.174, -0.238, 0.09, 0.849], pos: [4.64, 22.66, 34.94, -0.004, 0.174, 0.348, -0.088, -0.902] },
  Highlights: { neg: [0, 0, -13.39, 0, 0, 0, -0.22, 0.86], pos: [0, 0, 14.57, 0, 0, 0, 0.256, -0.943] },
};
// </fitted>

/** Natural cubic spline through [[x, y]...] (0..255): fn(x) -> y, or null when the points say "no change". */
function splineOf(pts) {
  if (!Array.isArray(pts)) return null;
  const p = pts.filter((q) => q && Number.isFinite(q[0]) && Number.isFinite(q[1])).map((q) => [q[0], q[1]]).sort((a, b) => a[0] - b[0])
    .filter((q, i, all) => i === 0 || q[0] > all[i - 1][0]);
  const n = p.length;
  if (n < 2 || p.every((q) => Math.abs(q[0] - q[1]) < 1e-9)) return null;
  const x = p.map((q) => q[0]), y = p.map((q) => q[1]), h = [], m = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) h.push(x[i + 1] - x[i]);
  // second derivatives: zero at both ends, the rest from the usual three-term equations
  const dia = new Array(n).fill(1), rhs = new Array(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    const low = i > 1 ? h[i - 1] / dia[i - 1] : 0;
    dia[i] = 2 * (h[i - 1] + h[i]) - low * (i > 1 ? h[i - 1] : 0);
    rhs[i] = 6 * ((y[i + 1] - y[i]) / h[i] - (y[i] - y[i - 1]) / h[i - 1]) - low * rhs[i - 1];
  }
  for (let i = n - 2; i >= 1; i--) m[i] = (rhs[i] - (i < n - 2 ? h[i] * m[i + 1] : 0)) / dia[i];
  return (v) => {
    if (v <= x[0]) return Math.min(255, Math.max(0, y[0]));
    if (v >= x[n - 1]) return Math.min(255, Math.max(0, y[n - 1]));
    let i = 0; while (v > x[i + 1]) i++;
    const a = (x[i + 1] - v) / h[i], b = (v - x[i]) / h[i];
    const out = a * y[i] + b * y[i + 1] + ((a * a * a - a) * m[i] + (b * b * b - b) * m[i + 1]) * h[i] * h[i] / 6;
    return Math.min(255, Math.max(0, out));
  };
}

/** The curve through points [[x,y]...] (0..255) as Lightroom draws it: a 256-entry table 0..1, one entry per level. */
export function curveTable(pts) {
  const t = new Float32Array(256), f = splineOf(pts);
  for (let x = 0; x < 256; x++) t[x] = clamp01((f ? f(x) : x) / 255);
  return t;
}

/** What the four parametric sliders add to the curve: fn(x) -> change in levels, or null when all are 0. */
function parametric(s) {
  const amount = SLIDERS.map((n) => +s[`Parametric${n}`] || 0);
  if (!amount.some(Boolean)) return null;
  const split = (key, def, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(+s[key]) && s[key] != null ? +s[key] : def));
  const s1 = split('ParametricShadowSplit', 25, 2, 94), s2 = split('ParametricMidtoneSplit', 50, s1 + 2, 96), s3 = split('ParametricHighlightSplit', 75, s2 + 2, 98);
  const k = [0, s1 * 2.55, s2 * 2.55, s3 * 2.55, 255], val = [0, 0, 0, 0, 0], slope = [0, 0, 0, 0, 0];
  SLIDERS.forEach((name, i) => {
    if (!amount[i]) return;
    const row = PARAM[name][amount[i] > 0 ? 'pos' : 'neg'], a = Math.abs(amount[i]) / 50;
    for (let j = 1; j < 4; j++) val[j] += a * row[j - 1] * (k[j + 1] - k[j - 1]) / (SPLITS[j + 1] - SPLITS[j - 1]);
    for (let j = 0; j < 5; j++) slope[j] += a * row[3 + j];
  });
  return (x) => {
    let i = 0; while (i < 3 && x > k[i + 1]) i++;
    const h = k[i + 1] - k[i], u = (x - k[i]) / h, u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * val[i] + (u3 - 2 * u2 + u) * h * slope[i] + (3 * u2 - 2 * u3) * val[i + 1] + (u3 - u2) * h * slope[i + 1];
  };
}

/** A curve fn(level) -> level as a table over 0..1 with N steps. */
function tableOf(f) {
  const t = new Float32Array(N + 2);
  for (let i = 0; i <= N; i++) t[i] = clamp01(f(255 * i / N) / 255);
  t[N + 1] = t[N];
  return t;
}
const look = (t, v) => { const f = (v <= 0 ? 0 : v >= 1 ? 1 : v) * N, i = f | 0; return t[i] + (t[i + 1] - t[i]) * (f - i); };

/** null when the curves do nothing, else fn(c) changing a linear ProPhoto colour in place. */
export function curveOp(s, curves) {
  const [pAll, pR, pG, pB] = KEYS.map((key) => splineOf(curves && curves[key]));
  const bend = parametric(s || {});
  if (!pAll && !pR && !pG && !pB && !bend) return null;
  let all = null;
  if (pAll || bend) {
    // the parametric curve first (clipped, never falling), then the point curve
    const para = new Float32Array(N + 1);
    for (let i = 0, top = 0; i <= N; i++) { const x = 255 * i / N; para[i] = top = bend ? Math.max(top, Math.min(255, Math.max(0, x + bend(x)))) : x; }
    all = tableOf((x) => { const p = para[Math.round(x * N / 255)]; return pAll ? pAll(p) : p; });
  }
  const tR = pR && tableOf(pR), tG = pG && tableOf(pG), tB = pB && tableOf(pB);
  return (c) => {
    let r = linToSrgb(clamp01(c[0])), g = linToSrgb(clamp01(c[1])), b = linToSrgb(clamp01(c[2]));
    if (all) {
      const mn = Math.min(r, g, b), mx = Math.max(r, g, b), span = mx - mn;
      if (span < 1e-6) r = g = b = look(all, mn);
      else {
        const md = r + g + b - mn - mx, t = (md - mn) / span;
        const lo = mn + 0.5 * (md - mn) * (1 - t) * (1 - t), hi = mx - 0.5 * (mx - md) * t * t;
        const base = look(all, lo), k = (look(all, hi) - base) / (hi - lo);
        r = base + k * (r - lo); g = base + k * (g - lo); b = base + k * (b - lo);
      }
    }
    if (tR) r = look(tR, r);
    if (tG) g = look(tG, g);
    if (tB) b = look(tB, b);
    c[0] = srgbToLin(clamp01(r)); c[1] = srgbToLin(clamp01(g)); c[2] = srgbToLin(clamp01(b));
  };
}

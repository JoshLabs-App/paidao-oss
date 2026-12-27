// 拍到 core — Lightroom's Saturation and Vibrance sliders, measured on a 17x17x17 colour lattice.
//
// What Lightroom does, as far as our own measurements show (scripts/lrcal/fit_sat.py re-derives every number):
//   1. Both sliders work on "scene" light, not on the light the screen shows. A fixed curve E takes screen light
//      back to scene light: the largest and the smallest channel go through the curve and the middle one keeps
//      its place between them, so the hue does not move. The channels live in a space W a little wider than ProPhoto.
//   2. Saturation comes first and is plain: scene = Y + k * (scene - Y), Y the luminance, k = 1 + Saturation / 100.
//      So -100 is grey and +100 doubles the distance from grey. What leaves the range is cut off right here.
//   3. Vibrance then works on the colour Saturation left - two passes, not one shared factor. With s = 1 - min / max
//      (how colourful) and v = max (how bright) of that colour: a negative value pulls s down (pale colours are
//      fully grey well before -100) and darkens the colour a little; a positive value adds to s - less for colours
//      that are already strong, for deep shadows, for pale bright colours and for skin hues - and brightens the
//      colour a little. So a colour that Saturation made strong gets less from Vibrance, and one that Saturation
//      pushed to the edge of the range gets next to nothing. Greys never move; the hue is kept, the luminance is not.
//   4. Each side of the Vibrance slider has its own curve through the values measured on that side (50 and 100).
//      It leaves 0 straight, so the two sides meet at 0 with different slopes: -18 does 37 to 38 % of what -50 does.
//   5. What leaves the range is cut off again, then the curve is undone the same hue-keeping way.
// Measured together: Vibrance / Saturation +50 / +50, +70 / +64, -18 / +29, +54 / +15. Not measured yet: Vibrance
// between 0 and +50 (taken as a straight start), a negative Saturation together with Vibrance, and tone settings
// other than default.
import { YPP } from './lrspace.js';

// <fitted>
const W = [0.9248, 0.0507, 0.0245, 0.0171, 0.9335, 0.0494, 0.034, 0.022, 0.944];
const E = [0, 0.0001, 0.0007, 0.0016, 0.0031, 0.0055, 0.008, 0.0107, 0.0135, 0.0162, 0.0189, 0.0218, 0.0247, 0.0278, 0.0309, 0.0342, 0.0376, 0.0413, 0.045, 0.049, 0.053, 0.0571, 0.0616, 0.0661, 0.0708, 0.0756, 0.0807, 0.0858, 0.0912, 0.0966, 0.1022, 0.1079, 0.1138, 0.1198, 0.1262, 0.1329, 0.1401, 0.1474, 0.1553, 0.1636, 0.1725, 0.1819, 0.1917, 0.2025, 0.2139, 0.226, 0.239, 0.2535, 0.2682, 0.2841, 0.3013, 0.3214, 0.3419, 0.3652, 0.3892, 0.4181, 0.451, 0.4846, 0.5215, 0.5752, 0.6231, 0.687, 0.75, 0.8679, 1];
const VIB = {
  F50: [0, 0.02, 0.047, 0.07, 0.097, 0.126, 0.157, 0.19, 0.224, 0.26, 0.299, 0.341, 0.386, 0.434, 0.484, 0.538, 0.594, 0.656, 0.723, 0.782, 0.823],
  F100: [0, 0.001, 0.001, 0.004, 0.016, 0.029, 0.046, 0.063, 0.084, 0.109, 0.14, 0.175, 0.214, 0.259, 0.308, 0.36, 0.419, 0.488, 0.568, 0.615, 0.664],
  D50: [0, 0.031, 0.055, 0.075, 0.091, 0.102, 0.113, 0.121, 0.124, 0.125, 0.125, 0.121, 0.116, 0.11, 0.1, 0.088, 0.075, 0.058, 0.037, 0, 0],
  D100: [0, 0.13, 0.222, 0.28, 0.326, 0.339, 0.346, 0.356, 0.337, 0.334, 0.31, 0.299, 0.271, 0.252, 0.221, 0.188, 0.137, 0.096, 0.037, 0, 0],
  AN: [0, 0.087, 0.16, 0.221, 0.269, 0.307, 0.338, 0.364, 0.38, 0.388, 0.388, 0.383, 0.369, 0.351, 0.327, 0.302, 0.264, 0.2, 0.088, 0.099, 0.125],
  AP: [0, 0.025, 0.048, 0.054, 0.071, 0.08, 0.091, 0.098, 0.098, 0.1, 0.096, 0.096, 0.09, 0.091, 0.082, 0.073, 0.064, 0.048, 0.024, 0.041, 0.025],
  BN: [0, 0.115, 0.272, 0.519, 0.721, 0.943, 1.031, 1, 0.951, 0.895, 0.792, 0.687, 0.506, 0.343, 0.286, 0.069],
  BP: [0, 0.055, 0.148, 0.424, 0.628, 0.943, 1.055, 1, 0.977, 0.95, 0.886, 0.813, 0.714, 0.623, 0.53, 0.473],
  SKIN: [9.608, 67.936, 40.114, 0.495, 0.373],
  K: [0.981, 0.914],
};
// </fitted>

const EN = 64, GAM = 2.2;                                             // E[i] is the scene light at screen light (i / 64) ^ 2.2
const E_TOP = (E[EN] - E[EN - 1]) / (1 - ((EN - 1) / EN) ** GAM);     // E goes on as a straight line above white
const VN = [0, 0.005, 0.01, 0.02, 0.03, 0.045, 0.07, 0.1, 0.15, 0.2, 0.3, 0.4, 0.55, 0.7, 0.85, 1]; // brightness nodes of BN / BP
const V_PEAK = VN[7];                                                 // BN and BP are 1 here by definition
const WI = inv3(W);
const YW = [0, 1, 2].map((j) => YPP[0] * WI[j] + YPP[1] * WI[3 + j] + YPP[2] * WI[6 + j]); // luminance from W channels

function inv3(m) {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((x) => x / det);
}

// The tables below hold exact values at fine steps, so that the work per colour needs no power, exp or search.
const TN = 4096;                                                      // steps of the curve E, even in sqrt(light)
const TO_SCENE = new Float64Array(TN + 1), TO_SCREEN = new Float64Array(TN + 1);
for (let j = 0; j <= TN; j++) {
  const x = (j / TN) ** 2, f = x ** (1 / GAM) * EN, i = Math.min(f | 0, EN - 1);
  TO_SCENE[j] = E[i] + (E[i + 1] - E[i]) * (f - i);
  let lo = 0, hi = EN;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (E[m] <= x) lo = m; else hi = m; }
  TO_SCREEN[j] = ((lo + (x - E[lo]) / Math.max(E[lo + 1] - E[lo], 1e-12)) / EN) ** GAM;
}
const V_AT = new Uint8Array(200);                                     // which stretch of VN holds v = j / 200 (all nodes sit on that grid)
for (let j = 0, i = 0; j < 200; j++) { while (VN[i + 1] * 200 <= j + 1e-9) i++; V_AT[j] = i; }
const SKIN_AT = new Float64Array(361);                                // how much of the skin sparing each hue gets, per degree
for (let j = 0; j <= 360; j++) {
  const dh = (((j - VIB.SKIN[0] + 180) % 360) + 360) % 360 - 180;
  SKIN_AT[j] = Math.exp(-((dh / (dh < 0 ? VIB.SKIN[1] : VIB.SKIN[2])) ** 2));
}

/** Screen light -> scene light. */
function toScene(x) {
  if (x >= 1) return 1 + (x - 1) * E_TOP;
  if (x <= 0) return 0;
  const f = Math.sqrt(x) * TN, i = f | 0;
  return TO_SCENE[i] + (TO_SCENE[i + 1] - TO_SCENE[i]) * (f - i);
}

/** Scene light -> screen light: the way back. */
function toScreen(u) {
  if (u >= 1) return 1 + (u - 1) / E_TOP;
  if (u <= 0) return 0;
  const f = Math.sqrt(u) * TN, i = f | 0;
  return TO_SCREEN[i] + (TO_SCREEN[i + 1] - TO_SCREEN[i]) * (f - i);
}

/**
 * One side of a slider, read at a = |slider| / 100: a smooth curve through 0, y1 (slider 50) and y2 (slider 100)
 * that never overshoots. It leaves 0 straight, at its average slope up to 50.
 */
function slide(y1, y2, a) {
  const d1 = y1, d2 = y2 - y1, mid = d1 * d2 > 0 ? 2 * d1 * d2 / (d1 + d2) : 0, e = (3 * d2 - d1) / 2;
  const end = e * d2 <= 0 ? 0 : d1 * d2 <= 0 && Math.abs(e) > 3 * Math.abs(d2) ? 3 * d2 : e; // slope at 100
  const x = Math.min(a, 1) * 2, far = x > 1, t = far ? x - 1 : x, t2 = t * t, t3 = t2 * t;
  const p0 = far ? y1 : 0, p1 = far ? y2 : y1, m0 = far ? mid : d1, m1 = far ? end : mid;
  return (2 * t3 - 3 * t2 + 1) * p0 + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * p1 + (t3 - t2) * m1;
}

/** Vibrance v (-100..100, not 0) as fn(u) changing a scene colour in place. */
function vibranceOp(v) {
  const up = v > 0, a = Math.abs(v) / 100, mask = up ? VIB.BP : VIB.BN, [darkMore, paleLess] = VIB.K;
  // for this slider value, at s = 0, 0.05 .. 1: how much s changes, and how much brighter or darker the colour gets
  const dS = Float64Array.from(VIB.F50, (_, j) => (up ? slide(VIB.D50[j], VIB.D100[j], a) : slide(VIB.F50[j] - j / 20, VIB.F100[j] - j / 20, a)));
  const amp = Float64Array.from(up ? VIB.AP : VIB.AN, (x) => x * a);
  const skin = Math.min(1, Math.max(0, VIB.SKIN[3] + (VIB.SKIN[4] - VIB.SKIN[3]) * (v - 50) / 50)); // how much skin hues are spared
  const dark = darkMore * v / 100;
  return (u) => {
    const r = u[0], g = u[1], bl = u[2];
    let mx = r > g ? r : g, mn = r > g ? g : r;
    if (bl > mx) mx = bl; else if (bl < mn) mn = bl;
    if (mx <= 0) return;
    const s = 1 - mn / mx, fs = (s < 1 ? s : 1) * 20, is = fs < 20 ? fs | 0 : 19, ts = fs - is;
    const ds = dS[is] + (dS[is + 1] - dS[is]) * ts, am = amp[is] + (amp[is + 1] - amp[is]) * ts;
    let b = mask[15], s2, gain;
    if (mx < 1) { const i = V_AT[(mx * 200) | 0]; b = mask[i] + (mask[i + 1] - mask[i]) * (mx - VN[i]) / (VN[i + 1] - VN[i]); }
    if (up) {
      if (mx > V_PEAK && b < 1) b **= paleLess * (1 - s) / (s > 0.05 ? s : 0.05); // pale bright colours get less, strong ones do not
      else if (mx > V_PEAK) b = 1;
      const d = mx - mn > 1e-12 ? mx - mn : 1e-12;                           // hue in degrees: red 0, green 120, blue 240
      let h = (mx === r ? (g - bl) / d : mx === g ? (bl - r) / d + 2 : (r - g) / d + 4) * 60;
      if (h < 0) h += 360;
      const ih = h < 360 ? h | 0 : 359, m = b * (1 - skin * (SKIN_AT[ih] + (SKIN_AT[ih + 1] - SKIN_AT[ih]) * (h - ih)));
      s2 = s + ds * m < 1 ? s + ds * m : 1;
      gain = 1 + am * m;
    } else {
      s2 = s + ds > 0 ? (s + ds) * (mx < V_PEAK && b < 1 ? 1 + dark * (1 - b) : 1) : 0; // deep shadows lose more colour
      gain = 1 - am * b;
    }
    const k = (s > 1e-6 ? s2 / s : 1) * gain, top = mx * gain;
    u[0] = top - k * (mx - r); u[1] = top - k * (mx - g); u[2] = top - k * (mx - bl);
  };
}

/** null when Saturation and Vibrance are 0 and the picture is in colour, else fn(c) changing a linear ProPhoto colour in place. */
export function satOp(s) {
  const lim = (x) => Math.min(100, Math.max(-100, x || 0));
  const k = s.Mono ? 0 : 1 + lim(s.Saturation) / 100, v = s.Mono ? 0 : lim(s.Vibrance);
  if (k === 1 && !v) return null;
  const vib = v ? vibranceOp(v) : null, u = new Float64Array(3);
  const [w0, w1, w2, w3, w4, w5, w6, w7, w8] = W, [i0, i1, i2, i3, i4, i5, i6, i7, i8] = WI, [y0, y1, y2] = YW;
  return (c) => {
    const r = c[0], g = c[1], b = c[2];
    let p = w0 * r + w1 * g + w2 * b, q = w3 * r + w4 * g + w5 * b, t = w6 * r + w7 * g + w8 * b;
    let mx = p > q ? p : q, mn = p > q ? q : p;
    if (t > mx) mx = t; else if (t < mn) mn = t;
    let lo = toScene(mn), hi = toScene(mx), f = (hi - lo) / (mx - mn > 1e-12 ? mx - mn : 1e-12);
    p = lo + (p - mn) * f; q = lo + (q - mn) * f; t = lo + (t - mn) * f;      // scene light, hue kept
    const top = hi > 1 ? hi : 1;                                             // never cut lower than the colour came in
    if (k !== 1) {                                                           // Saturation first, cut off before Vibrance looks
      const y = y0 * p + y1 * q + y2 * t;
      p = y + k * (p - y); q = y + k * (q - y); t = y + k * (t - y);
      p = p < 0 ? 0 : p > top ? top : p; q = q < 0 ? 0 : q > top ? top : q; t = t < 0 ? 0 : t > top ? top : t;
    }
    if (vib) {
      u[0] = p; u[1] = q; u[2] = t; vib(u); p = u[0]; q = u[1]; t = u[2];
      p = p < 0 ? 0 : p > top ? top : p; q = q < 0 ? 0 : q > top ? top : q; t = t < 0 ? 0 : t > top ? top : t;
    }
    mx = p > q ? p : q; mn = p > q ? q : p;
    if (t > mx) mx = t; else if (t < mn) mn = t;
    lo = toScreen(mn); f = (toScreen(mx) - lo) / (mx - mn > 1e-12 ? mx - mn : 1e-12);
    p = lo + (p - mn) * f; q = lo + (q - mn) * f; t = lo + (t - mn) * f;      // back to screen light, hue kept
    const o0 = i0 * p + i1 * q + i2 * t, o1 = i3 * p + i4 * q + i5 * t, o2 = i6 * p + i7 * q + i8 * t;
    c[0] = o0 > 0 ? o0 : 0; c[1] = o1 > 0 ? o1 : 0; c[2] = o2 > 0 ? o2 : 0;
  };
}

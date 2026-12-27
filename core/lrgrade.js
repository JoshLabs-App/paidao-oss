// 拍到 core — Lightroom's colour grading (shadow / highlight tint, balance, blending) and the
// white balance shift a preset can carry for a JPEG (IncrementalTemperature / IncrementalTint, -100..100).
//
// What the measurements say (scripts/lrcal/fit_grade.py, colour lattice c09, 25 probes):
//  - Grading is three separate curves, one per linear ProPhoto channel. A channel never looks at the other two.
//  - A tint is a = Saturation/100 * (pure hue - its luminance), so a grey keeps its luminance. It is linear in
//    Saturation. Two walls keep it sane: a shadow tint pulls no channel down by more than WALL[0], a highlight
//    tint pushes none up by more than WALL[1]; what is over goes onto (comes off) all three channels.
//  - A channel value x moves along its odds x / (1 - x): out / (1 - out) = M * x / (1 - x). Black and white
//    stay where they are, everything between slides. With u = strength * tint * weight:
//      shadows at full weight      M = 1 + u
//      highlights at full weight   M = 1 / (1 - u)
//      anywhere                    M = (1 + (1 - kind) u) / (1 - kind u), kind running 0 -> 1 with the level
//  - The level is the sRGB-encoded channel value. Balance bends it first, so that the level landing in the
//    middle moves in a straight line with Balance (positive: more of the picture counts as highlights).
//  - Blending 0: the shadow weight falls 1 -> 0 over NS and the highlight weight rises 0 -> 1 over NH, with a gap
//    between them. Blending 100: both are wide ramps over the whole range. Blending b mixes the two by
//    (b / 100) ^ MIXP, which is 0.27 at the default 50.
//
// NOT MEASURED, best guess in the same shapes (see each comment): the midtone and the global tint, the four
// Lum sliders, Blending other than 0 / 50 / 100, Balance other than 0 / +22 / +52 at Blending 100.
import { YPP, linToSrgb, clamp01 } from './lrspace.js';

// <fitted>
const KS = 1.8826, KH = 2.2585;          // how hard a shadow / a highlight tint pulls
const NS = [0.0965, 0.5280];             // Blending 0: levels over which the shadow weight falls 1 -> 0
const NH = [0.5514, 1.0588];             // Blending 0: levels over which the highlight weight rises 0 -> 1
const WS = [1.4473, 0.4687];             // Blending 100: size of the wide shadow weight, its straight-line share
const WH = 0.9284;                       // Blending 100: size of the wide highlight weight
const MIXP = 1.9008;                     // Blending b mixes narrow and wide by (b / 100) ^ MIXP
const BAL = [0.5377, 0.3922];            // Balance: the level that lands in the middle, BAL[0] + BAL[1] * Balance / 100
const TY = [0.0946, 0.9726];             // levels over which a tint turns from the shadow kind into the highlight kind
const WALL = [0.4333, 0.3903];           // most a shadow tint pulls one channel down / a highlight tint pushes one up
// </fitted>

const FLOOR = 0.02;           // neither half of M may reach zero (only the wildest tints get here)
const KM = (KS + KH) / 2;     // GUESS: midtone and global tints pull as hard as the average of the two measured
const LUM = 0.25;             // GUESS: a Lum slider at 100 acts like a grey "tint" of this size in its region

const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/**
 * One region's pull on the three channels, or null when its sliders are at rest.
 * kind: 0 shadows, 1 highlights (both measured), 0.5 midtones and global (guess: half of each wall).
 * lum: not measured. It is added as the same amount on all three channels, so it lightens or darkens
 * the region through the same weights without changing its colour.
 */
function pull(hue, sat, lum, kind) {
  if (!sat && !lum) return null;
  const h = ((((hue || 0) % 360) + 360) % 360) / 60;
  const t = [clamp01(Math.abs(h - 3) - 1), clamp01(2 - Math.abs(h - 2)), clamp01(2 - Math.abs(h - 4))]; // pure hue
  const y = YPP[0] * t[0] + YPP[1] * t[1] + YPP[2] * t[2], k = clamp01(sat / 100);
  const a = [k * (t[0] - y), k * (t[1] - y), k * (t[2] - y)];
  const lo = Math.min(a[0], a[1], a[2]), hi = Math.max(a[0], a[1], a[2]);
  const shift = (1 - kind) * Math.max(0, -WALL[0] - lo) - kind * Math.max(0, hi - WALL[1])
    + LUM * Math.max(-1, Math.min(1, lum / 100));
  return [a[0] + shift, a[1] + shift, a[2] + shift];
}

/** null when no tint is set, else fn(c) changing a linear ProPhoto colour in place. */
export function gradeOp(s) {
  const sh = pull(s.SplitToningShadowHue, s.SplitToningShadowSaturation, s.ColorGradeShadowLum, 0);
  const hi = pull(s.SplitToningHighlightHue, s.SplitToningHighlightSaturation, s.ColorGradeHighlightLum, 1);
  const mid = pull(s.ColorGradeMidtoneHue, s.ColorGradeMidtoneSat, s.ColorGradeMidtoneLum, 0.5);
  const all = pull(s.ColorGradeGlobalHue, s.ColorGradeGlobalSat, s.ColorGradeGlobalLum, 0.5);
  if (!sh && !hi && !mid && !all) return null;
  const b = Math.min(0.98, Math.max(0.02, BAL[0] + BAL[1] * s.SplitToningBalance / 100)), bend = (1 - b) / b;
  const m = Math.pow(clamp01(s.ColorGradeBlending / 100), MIXP);
  return (c) => {
    for (let i = 0; i < 3; i++) {
      const x = c[i];
      if (!(x > 0) || x >= 1) continue;               // black, white and anything past them stay put
      const v0 = linToSrgb(x), v = v0 / (v0 + (1 - v0) * bend);   // the level, bent by Balance
      const ns = 1 - smooth((v - NS[0]) / (NS[1] - NS[0])), nh = smooth((v - NH[0]) / (NH[1] - NH[0]));
      let u = 0;
      if (sh) u += KS * sh[i] * ((1 - m) * ns + m * WS[0] * ((1 - WS[1]) * smooth(1 - v) + WS[1] * (1 - v)));
      if (hi) u += KH * hi[i] * ((1 - m) * nh + m * WH * smooth(v));
      // GUESS: midtones fill the gap the two leave at Blending 0 and are a hump around the middle at 100.
      if (mid) u += KM * mid[i] * ((1 - m) * (1 - ns - nh) + m * 4 * v * (1 - v));
      if (all) u += KM * all[i];                      // GUESS: the global tint weighs the same at every level
      const kind = clamp01((v - TY[0]) / (TY[1] - TY[0]));
      const M = Math.max(1 + (1 - kind) * u, FLOOR) / Math.max(1 - kind * u, FLOOR);
      c[i] = (x * M) / (1 + (M - 1) * x);
    }
  };
}

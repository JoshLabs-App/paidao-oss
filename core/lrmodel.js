// 拍到 core — what each Lightroom slider does, as numbers.
// The numbers come from Lightroom itself: scripts/lrcal/ renders test pictures through Lightroom,
// scripts/lrcal/fit*.py turn the results into tables, and the lr*.js operator files apply them.
// Every operator changes one colour in linear ProPhoto (lrspace.js); this file strings them together.
// Blocks still marked DRAFT are textbook maths waiting for their measurements.
import { TONE_NODES, TONE, TONE_MIX, CONTRAST_ADAPT } from './lrtables.js';
import { statMean, STAT_EPS, STAT_NQ } from './lrstats.js';
import { hsRow, presenceRow } from './lrhs.js';
import { srgbToLin, linToSrgb, YPP, srgbToPp, ppToSrgb } from './lrspace.js';
import { curveOp } from './lrcurve.js';
import { satOp } from './lrsat.js';
import { hslOp } from './lrhsl.js';
import { gradeOp } from './lrgrade.js';
import { wbOp } from './lrwb.js';
import { profileOp, profileKnown } from './lrprofile.js';
import { profileNamed } from './lutprofile.js';

export { curveTable } from './lrcurve.js';

const CN = 1024;
// Highlights / Shadows act as a gain on the whole colour, keyed on its luminance (measured on photos).
const HS_MIX = [0, 0, 1, 0, 0, 0, 0, 0];

/** Measured grey response of one tone slider at value v (65 levels, 0..255), or null when it does nothing. */
export function toneRow(name, v) {
  const t = TONE[name];
  if (!t || !v) return null;
  const at = t.at, n = at.length;
  const row = (i) => (i < 0 ? TONE_NODES : t.rows[i]);          // -1 stands for the untouched picture at 0
  let lo = -1, hi = -1, vlo = 0, vhi = 0;
  if (v <= at[0]) return t.rows[0];
  if (v >= at[n - 1]) return t.rows[n - 1];
  for (let i = 0; i < n; i++) {
    if (at[i] <= v && (at[i] > 0 || v < 0)) { lo = i; vlo = at[i]; }
    if (at[i] >= v && hi < 0 && (at[i] < 0 || v > 0)) { hi = i; vhi = at[i]; }
  }
  if (v > 0 && (lo < 0 || at[lo] < 0)) { lo = -1; vlo = 0; }
  if (v < 0 && (hi < 0 || at[hi] > 0)) { hi = -1; vhi = 0; }
  const k = (v - vlo) / (vhi - vlo || 1), A = row(lo), B = row(hi);
  return A.map((x, i) => x + (B[i] - x) * k);
}

/** A 65-level grey response as a table over linear light (index = sqrt(x) * 1024). */
function linCurve(row) {
  const tab = new Float32Array(CN + 2);
  for (let i = 0; i <= CN; i++) {
    const lv = linToSrgb((i / CN) * (i / CN)) * 255;
    const j = lv >= 252 ? 63 : Math.floor(lv / 4), u = lv >= 252 ? (lv - 252) / 3 : lv / 4 - j;
    tab[i] = srgbToLin((row[j] + (row[j + 1] - row[j]) * u) / 255);
  }
  tab[CN + 1] = tab[CN];
  return tab;
}
const ev = (tab, x) => { const f = Math.sqrt(x <= 0 ? 0 : x >= 1 ? 1 : x) * CN, i = f | 0; return tab[i] + (tab[i + 1] - tab[i]) * (f - i); };

/** One tone slider acting on a linear ProPhoto colour c (changed in place). w = TONE_MIX row:
 *  [hue-keeping, per channel, gain by luminance / mean / max, shift by luminance / mean / max]. */
function toneOp(row, w) {
  const tab = linCurve(row), wh = w[0], wc = w[1], gy = w[2], gm = w[3], gx = w[4], ay = w[5], am = w[6], ax = w[7];
  return (c) => {
    const r = c[0], g = c[1], b = c[2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    let o0 = 0, o1 = 0, o2 = 0, gain = 0, shift = 0;
    if (wh) {
      const tmn = ev(tab, mn), k = mx - mn > 1e-9 ? (ev(tab, mx) - tmn) / (mx - mn) : 0;
      o0 += wh * (tmn + (r - mn) * k); o1 += wh * (tmn + (g - mn) * k); o2 += wh * (tmn + (b - mn) * k);
    }
    if (wc) { o0 += wc * ev(tab, r); o1 += wc * ev(tab, g); o2 += wc * ev(tab, b); }
    if (gy || ay) { const y = YPP[0] * r + YPP[1] * g + YPP[2] * b, t = ev(tab, y); gain += gy * t / Math.max(y, 1e-7); shift += ay * (t - y); }
    if (gm || am) { const y = (r + g + b) / 3, t = ev(tab, y); gain += gm * t / Math.max(y, 1e-7); shift += am * (t - y); }
    if (gx || ax) { const t = ev(tab, mx); gain += gx * t / Math.max(mx, 1e-7); shift += ax * (t - mx); }
    c[0] = Math.max(0, o0 + r * gain + (ay + am + ax) * r + shift); c[1] = Math.max(0, o1 + g * gain + (ay + am + ax) * g + shift); c[2] = Math.max(0, o2 + b * gain + (ay + am + ax) * b + shift);
  };
}

/** True when a slider that bends to the picture is in use (the look then wants lookStats of the picture). */
export function lrAdaptive(s) {
  return !!(s.Contrast2012 || s.Highlights2012 || s.Shadows2012 || s.Dehaze || s.Clarity2012 > 0);
}

/** Contrast's grey response for this picture: the measured curve, turned around the picture's own middle. */
function contrastRow(v, stats) {
  const row = toneRow('Contrast', v);
  if (!row || !stats) return row;
  const A = CONTRAST_ADAPT, key = Math.min(A.hi, Math.max(A.lo, A.a * statMean(stats) + A.b)), k = (v / 50) * (key - A.s0);
  let last = 0;
  return row.map((x, i) => (last = Math.max(last, Math.min(255, x + k * A.v[i]))));
}

// Dehaze also deepens colour, and pales it below 0: measured on photos, about +30 % at +100 and -70 % at -100
// (distance from the grey of equal luminance).
const DEHAZE_SAT = [0.3, 0.7];
const saturate = (k) => (c) => {
  const y = YPP[0] * c[0] + YPP[1] * c[1] + YPP[2] * c[2];
  c[0] = Math.max(0, y + k * (c[0] - y)); c[1] = Math.max(0, y + k * (c[1] - y)); c[2] = Math.max(0, y + k * (c[2] - y));
};

/** How the tone sliders are chained. Tried against Lightroom's exports of whole tone sets on photos, all 120 orders
 *  (scripts/lrcal/order.mjs): Highlights/Shadows must come first and Contrast after Exposure - 4.9 levels against
 *  6.2 for the slider-panel order; where Whites and Blacks sit hardly matters. `follow` = a slider that follows the
 *  picture reads it as the steps before it left it; reading the picture as it came in matched slightly better. */
export const TONE_PLAN = { order: ['HS', 'Presence', 'Whites', 'Blacks', 'Exposure', 'Contrast'], follow: false };

/** The picture's brightness spread after a step with grey response `row` (a rising curve keeps the ranking,
 *  so each of the 129 levels simply moves along the curve). */
function statsThrough(stats, row) {
  const q = new Float32Array(STAT_NQ);
  for (let i = 0; i < STAT_NQ; i++) {
    const lv = linToSrgb(Math.max(0, Math.pow(2, stats.q[i]) - STAT_EPS)) * 255;
    const j = lv >= 252 ? 63 : Math.floor(lv / 4), u = lv >= 252 ? (lv - 252) / 3 : lv / 4 - j;
    q[i] = Math.log2(srgbToLin((row[j] + (row[j + 1] - row[j]) * u) / 255) + STAT_EPS);
  }
  return { q };
}

/** The global tone sliders as a chain of steps. stats = lookStats of the picture, or null. */
function toneOps(s, stats) {
  const ops = [];
  let st = stats;                                        // the spread as it stands before the next step
  const push = (row, mix) => {
    if (!row) return;
    ops.push(toneOp(row, mix));
    if (st && TONE_PLAN.follow) st = statsThrough(st, row);
  };
  const steps = {
    Exposure() {
      let e = s.Exposure2012;
      while (Math.abs(e) > 2) { push(toneRow('Exposure', 2 * Math.sign(e)), TONE_MIX.Exposure); e -= 2 * Math.sign(e); }
      push(toneRow('Exposure', e), TONE_MIX.Exposure);
    },
    Contrast() { push(contrastRow(s.Contrast2012, st), TONE_MIX.Contrast); },
    HS() {
      if (st) push(hsRow(s.Highlights2012, s.Shadows2012, st), HS_MIX);
    },
    Presence() {
      if (!st) return;
      // Clarity below 0 is softening of the neighbourhood (core/lrextra.js); a curve on top of it only moves away from Lightroom
      push(presenceRow(s.Dehaze, Math.max(0, s.Clarity2012), st), HS_MIX);
      if (s.Dehaze) ops.push(saturate(1 + DEHAZE_SAT[s.Dehaze > 0 ? 0 : 1] * s.Dehaze / 100));
    },
    Whites() { push(toneRow('Whites', s.Whites2012), s.Whites2012 > 0 ? TONE_MIX['Whites+'] : TONE_MIX['Whites-']); },
    Blacks() { push(toneRow('Blacks', s.Blacks2012), s.Blacks2012 > 0 ? TONE_MIX['Blacks+'] : TONE_MIX['Blacks-']); },
  };
  for (const name of TONE_PLAN.order) steps[name]();
  return ops;
}

/** Order of the groups of settings on one colour. Measured (scripts/lrcal/order_point.mjs, the colour parts of the 9
 *  presets on the lattice chart): Saturation / Vibrance before the HSL mixer matters (1.76 against 2.43 levels); the
 *  places of the curve and the grading hardly do. */
export const POINT_PLAN = ['wb', 'tone', 'sat', 'hsl', 'curve', 'grade', 'profile'];

/** The pixel-by-pixel part: returns fn(r, g, b, out) with everything in sRGB 0..1.
 *  stats = lookStats of the picture the look is for (null = an average photo). */
export function lrPoint({ s, curves, look }, stats) {
  const parts = { wb: [wbOp(s)], tone: toneOps(s, stats), curve: [curveOp(s, curves)], hsl: [hslOp(s)], grade: [gradeOp(s)], sat: [satOp(s)], profile: [profileOp(look)] };
  const ops = POINT_PLAN.flatMap((k) => parts[k]).filter(Boolean), c = [0, 0, 0];
  return (r, g, b, out) => {
    if (!ops.length) { out[0] = r; out[1] = g; out[2] = b; return; }
    srgbToPp(r, g, b, c);
    for (let i = 0; i < ops.length; i++) ops[i](c);
    ppToSrgb(c, out);
  };
}

/** p[0..7] for the local part: [on, shadow lift, highlight pull, shadow power, highlight power, 0, 0, 0].
 *  Nothing uses it at the moment: Highlights and Shadows turned out to be one curve per picture (lrhs.js). */
export function lrLocalParams() {
  return [0, 0, 0, 3, 3, 0, 0, 0];
}

/** What the user should know about how closely this preset is drawn. */
export function lrNotes({ s, look }) {
  const notes = [];
  if (s.Texture || s.Clarity2012 || s.Dehaze) notes.push('纹理 / 清晰 / 去雾为近似');
  if (look && !profileNamed(look.name)) notes.push(profileKnown(look) ? `内置风格「${look.name}」按实测色表绘制` : `它用到的配置文件「${look.name}」还没有，先不画；把那个配置文件（.xmp）也导入，就会自动接上`);
  return notes;
}

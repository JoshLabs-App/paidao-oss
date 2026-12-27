// 拍到 core — turns an edit (core/lredit.js) into pixels.
//
// The colour work belongs to the Lightroom engine (core/lrlook.js + core/lrmodel.js), whose
// numbers are being measured from Lightroom itself. Two things are added around it here:
//   1. Stand-ins. A slider the engine does not draw yet would do nothing on screen, so each such
//      slider gets plain textbook arithmetic here. engineDraws() asks the engine, once, which
//      sliders it reacts to; the moment the engine starts drawing one, its stand-in switches
//      itself off. Nothing has to be edited here when the engine grows.
//   2. The 细节 panel (锐化, 减少杂色), which the engine leaves out on purpose.
// The saved photo is renderEdit(). The editor's live view uses the same compiled look in WebGL.
// Some sliders bend to the picture (core/lrlook.js): the editor reads the photo's brightness spread
// once (lookStats) and hands the same numbers to compileEdit and renderEdit, so both agree.

import { LR_DEFAULTS } from './lrpreset.js';
import { compileLook, applyLook } from './lrlook.js';
import { lookStats } from './lrstats.js';
import { applyColor, grainFor, PRESETS } from './color.js';
import { EDIT_DEFAULTS, MIX_BANDS, mixKey, newEdit } from './lredit.js';
import { defringe, defringePlan } from './lroptics.js';
import { lensBlur } from './lrblur.js';
import { shapeOf } from './lrshape.js';
import { applyMasks } from './lrmask.js';
import { cropMatrix } from './lrgeom.js';
import { warpOf } from './lrwarp.js';

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const toLin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const toSrgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

// ---------- which sliders does the engine draw? ----------
const PROBES = {
  temp: { IncrementalTemperature: 60 }, tint: { IncrementalTint: 60 },
  hue: { HueAdjustmentRed: 60, HueAdjustmentBlue: 60 },
  sat: { SaturationAdjustmentRed: -80, SaturationAdjustmentBlue: -80 },
  lum: { LuminanceAdjustmentRed: 60, LuminanceAdjustmentBlue: -60 },
  split: { SplitToningShadowHue: 210, SplitToningShadowSaturation: 60, SplitToningHighlightHue: 40, SplitToningHighlightSaturation: 60 },
  grade: { ColorGradeMidtoneHue: 120, ColorGradeMidtoneSat: 60, ColorGradeGlobalHue: 300, ColorGradeGlobalSat: 40, ColorGradeShadowLum: 40 },
  dehaze: { Dehaze: 60 }, clarity: { Clarity2012: 60 }, texture: { Texture: 60 },
  dehazeDown: { Dehaze: -60 }, clarityDown: { Clarity2012: -60 }, // the two directions are measured apart, so they are asked apart
};
let drawn = null;
/** For each group of sliders: does the engine change the picture when they move? Asked once. */
export function engineDraws() {
  if (drawn) return drawn;
  const print = (settings) => {
    const l = compileLook({ settings: { ...LR_DEFAULTS, ...settings }, curves: {}, look: null });
    let h = 0x811c9dc5;
    for (let i = 0; i < l.lut.length; i++) h = Math.imul(h ^ l.lut[i], 0x01000193);
    return `${h}|${Array.from(l.p).join(',')}|${l.base}`;
  };
  const none = print({});
  drawn = {};
  for (const [k, s] of Object.entries(PROBES)) drawn[k] = print(s) !== none;
  return drawn;
}
/** For tests: pretend the engine draws these groups (or forget, with no argument). */
export function setEngineDraws(d) { drawn = d ? { ...d } : null; }

// ---------- stand-ins that work pixel by pixel (they go into the colour table) ----------
function rgb2hsl(r, g, b, o) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  let h = 0, s = 0;
  if (d > 1e-6) {
    s = d / (1 - Math.abs(2 * l - 1) + 1e-6);
    h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  o[0] = h; o[1] = s > 1 ? 1 : s; o[2] = l;
}
function hsl2rgb(h, s, l, o) {
  const c = (1 - Math.abs(2 * l - 1)) * s, hp = (((h % 360) + 360) % 360) / 60, x = c * (1 - Math.abs((hp % 2) - 1)), m = l - c / 2;
  const i = Math.floor(hp);
  o[0] = m + (i === 0 || i === 5 ? c : i === 1 || i === 4 ? x : 0);
  o[1] = m + (i === 1 || i === 2 ? c : i === 0 || i === 3 ? x : 0);
  o[2] = m + (i === 3 || i === 4 ? c : i === 2 || i === 5 ? x : 0);
}
const CENTRES = [...MIX_BANDS.map((b) => b.hue), 360];

function mixStage(s, d) {
  const n = MIX_BANDS.length;
  const H = MIX_BANDS.map((b, i) => {
    if (d.hue) return 0;
    const v = s[mixKey('Hue', b.id)] / 100, next = CENTRES[i + 1] - CENTRES[i], prev = i ? CENTRES[i] - CENTRES[i - 1] : 360 - CENTRES[n - 1];
    return v * (v > 0 ? next : prev) * 0.6; // towards the neighbouring colour
  });
  const Sa = MIX_BANDS.map((b) => (d.sat ? 0 : s[mixKey('Saturation', b.id)] / 100));
  const L = MIX_BANDS.map((b) => (d.lum ? 0 : s[mixKey('Luminance', b.id)] / 100));
  if (![...H, ...Sa, ...L].some(Boolean)) return null;
  const hsl = [0, 0, 0];
  return (c) => {
    rgb2hsl(c[0], c[1], c[2], hsl);
    if (hsl[1] < 1e-4) return;
    let i = 0;
    while (i < n - 1 && hsl[0] >= CENTRES[i + 1]) i++;
    let t = (hsl[0] - CENTRES[i]) / (CENTRES[i + 1] - CENTRES[i]);
    t = t * t * (3 - 2 * t);
    const j = (i + 1) % n, a = 1 - t;
    const h = hsl[0] + a * H[i] + t * H[j];
    const sat = hsl[1] * Math.max(0, 1 + a * Sa[i] + t * Sa[j]);
    const l = hsl[2] + (a * L[i] + t * L[j]) * 0.3 * hsl[1] * (1 - Math.abs(2 * hsl[2] - 1));
    hsl2rgb(h, sat > 1 ? 1 : sat, clamp01(l), c);
  };
}

function gradeStage(s, d) {
  const tint = (hue, sat) => { const t = [0, 0, 0]; hsl2rgb(hue, 1, 0.5, t); const y = luma(t[0], t[1], t[2]), k = sat / 100 * 0.3; return [(t[0] - y) * k, (t[1] - y) * k, (t[2] - y) * k]; };
  const zero = [0, 0, 0];
  const sh = d.split ? zero : tint(s.SplitToningShadowHue, s.SplitToningShadowSaturation);
  const hi = d.split ? zero : tint(s.SplitToningHighlightHue, s.SplitToningHighlightSaturation);
  const mi = d.grade ? zero : tint(s.ColorGradeMidtoneHue, s.ColorGradeMidtoneSat);
  const gl = d.grade ? zero : tint(s.ColorGradeGlobalHue, s.ColorGradeGlobalSat);
  const lum = d.grade ? [0, 0, 0, 0] : [s.ColorGradeShadowLum, s.ColorGradeMidtoneLum, s.ColorGradeHighlightLum, s.ColorGradeGlobalLum].map((v) => v / 100 * 0.25);
  if (![...sh, ...hi, ...mi, ...gl, ...lum].some(Boolean)) return null;
  const bal = Math.pow(2, -s.SplitToningBalance / 100);
  return (c) => {
    const y = Math.pow(clamp01(luma(c[0], c[1], c[2])), bal);
    const ws = (1 - y) * (1 - y), wh = y * y, wm = 1 - ws - wh; // the three weights add up to 1
    const dl = ws * lum[0] + wm * lum[1] + wh * lum[2] + lum[3];
    for (let k = 0; k < 3; k++) c[k] += ws * sh[k] + wm * mi[k] + wh * hi[k] + gl[k] + dl;
  };
}

function dehazeStage(s, d) {
  const v = (s.Dehaze < 0 ? d.dehazeDown : d.dehaze) ? 0 : s.Dehaze / 100;
  if (!v) return null;
  return (c) => {
    if (v > 0) { const a = 0.1 * v; for (let k = 0; k < 3; k++) c[k] = clamp01((c[k] - a) / (1 - a)); } // take the veil off
    else for (let k = 0; k < 3; k++) c[k] += -v * 0.25 * (1 - c[k]); // put one on
    const y = luma(c[0], c[1], c[2]), sat = 1 + (v > 0 ? 0.3 : 0.4) * v, con = 1 + 0.35 * v;
    const y2 = clamp01(0.5 + (y - 0.5) * con), dy = y2 - y;
    for (let k = 0; k < 3; k++) c[k] = y2 + (c[k] + dy - y2) * sat;
  };
}

function whiteBalanceStage(s, d) {
  const t = d.temp ? 0 : s.IncrementalTemperature / 100, q = d.tint ? 0 : s.IncrementalTint / 100;
  if (!t && !q) return null;
  let r = (1 + 0.28 * t) * (1 + 0.06 * q), g = 1 - 0.18 * q, b = (1 - 0.28 * t) * (1 + 0.06 * q); // warmer = more red, less blue; + tint = magenta
  const n = luma(r, g, b);
  r /= n; g /= n; b /= n;
  return (c) => { c[0] = toSrgb(Math.min(1, toLin(c[0]) * r)); c[1] = toSrgb(Math.min(1, toLin(c[1]) * g)); c[2] = toSrgb(Math.min(1, toLin(c[2]) * b)); };
}

/** Read the colour table at any colour (0..1), the same way applyLook does. */
function sampleTable(lut, n, c, o) {
  const n1 = n - 1, rf = clamp01(c[0]) * n1, gf = clamp01(c[1]) * n1, bf = clamp01(c[2]) * n1;
  const r0 = Math.min(n1 - 1, Math.floor(rf)), g0 = Math.min(n1 - 1, Math.floor(gf)), b0 = Math.min(n1 - 1, Math.floor(bf));
  const tr = rf - r0, tg = gf - g0, tb = bf - b0, at = ((b0 * n + g0) * n + r0) * 3, dg = n * 3, db = n * n * 3;
  for (let k = 0; k < 3; k++) {
    const c00 = lut[at + k] * (1 - tr) + lut[at + 3 + k] * tr, c10 = lut[at + dg + k] * (1 - tr) + lut[at + dg + 3 + k] * tr;
    const c01 = lut[at + db + k] * (1 - tr) + lut[at + db + 3 + k] * tr, c11 = lut[at + db + dg + k] * (1 - tr) + lut[at + db + dg + 3 + k] * tr;
    o[k] = ((c00 * (1 - tg) + c10 * tg) * (1 - tb) + (c01 * (1 - tg) + c11 * tg) * tb) / 255;
  }
}

/**
 * The look the renderers draw for an edit: the engine's look, with the stand-ins worked into its
 * colour table. Same shape as compileLook's result, so applyLook and LOOK_GLSL take it as is.
 * @param {object} edit
 * @param {{q:Float32Array}} [stats] lookStats of the photo: the table is baked for that photo and
 *   applyLook leaves it alone. Without it the table is the one for an average photo, and applyLook
 *   bakes it again for whatever pixels it is given.
 */
export function compileEdit(edit, stats) {
  const s = { ...LR_DEFAULTS, ...edit.s };
  const look = compileLook({ settings: s, curves: edit.curves || {}, look: edit.look || null }, stats);
  const d = engineDraws();
  const before = whiteBalanceStage(s, d);
  const after = [mixStage(s, d), gradeStage(s, d), dehazeStage(s, d)].filter(Boolean);
  if (!before && !after.length) return look;
  const n = look.n, n1 = n - 1, src = before ? look.lut.slice() : look.lut, lut = look.lut, c = [0, 0, 0], o = [0, 0, 0];
  let i = 0;
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++, i += 3) {
    if (before) { c[0] = r / n1; c[1] = g / n1; c[2] = b / n1; before(c); sampleTable(src, n, c, o); }
    else { o[0] = lut[i] / 255; o[1] = lut[i + 1] / 255; o[2] = lut[i + 2] / 255; }
    for (const f of after) f(o);
    lut[i] = Math.round(clamp01(o[0]) * 255); lut[i + 1] = Math.round(clamp01(o[1]) * 255); lut[i + 2] = Math.round(clamp01(o[2]) * 255);
  }
  return look;
}

// ---------- the part that looks at the neighbourhood: 细节, and stand-ins for 纹理 / 清晰度 ----------
/** Blur one channel: two box passes each way (a soft triangle), radius in pixels. */
function blur(src, w, h, radius) {
  const r = Math.max(1, Math.round(radius)), tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  const pass = (a, b, len, lines, step, stride) => {
    for (let l = 0; l < lines; l++) {
      const o = l * stride;
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += a[o + Math.min(len - 1, Math.max(0, i)) * step];
      for (let i = 0; i < len; i++) {
        b[o + i * step] = sum / (2 * r + 1);
        sum += a[o + Math.min(len - 1, i + r + 1) * step] - a[o + Math.max(0, i - r) * step];
      }
    }
  };
  pass(src, tmp, w, h, 1, w); pass(tmp, out, w, h, 1, w);   // along rows, twice
  pass(out, tmp, h, w, w, 1); pass(tmp, out, h, w, w, 1);   // along columns, twice
  return out;
}
const soft = (d, limit) => d / (1 + Math.abs(d) / limit); // keeps big jumps from turning into halos

/** What the neighbourhood step has to do for these settings, or null when it has nothing to do. */
export function detailPlan(settings, draws = engineDraws()) {
  const s = { ...EDIT_DEFAULTS, ...settings };
  const plan = {
    sharpen: s.Sharpness / 150 * 1.8, radius: s.SharpenRadius, halo: 20 + s.SharpenDetail * 1.2, mask: s.SharpenEdgeMasking / 100,
    smooth: s.LuminanceSmoothing / 100, keep: 6 + s.LuminanceNoiseReductionDetail * 0.3, colour: s.ColorNoiseReduction / 100,
    texture: draws.texture ? 0 : s.Texture / 100, clarity: (s.Clarity2012 < 0 ? draws.clarityDown : draws.clarity) ? 0 : s.Clarity2012 / 100,
  };
  return plan.sharpen || plan.smooth || plan.colour || plan.texture || plan.clarity ? plan : null;
}

/**
 * 锐化, 减少杂色, and the stand-ins for 纹理 and 清晰度, in place on RGBA pixels.
 * @param {number} [scale] this picture's pixels per pixel of the full-size photo (radii are given for full size)
 */
export function applyDetail(px, w, h, settings, { scale = 1, draws = engineDraws() } = {}) {
  const plan = detailPlan(settings, draws);
  if (!plan) return px;
  const N = w * h, long = Math.max(w, h);
  let Y = new Float32Array(N);
  for (let i = 0, j = 0; i < N; i++, j += 4) Y[i] = luma(px[j], px[j + 1], px[j + 2]);
  const Y0 = Y;
  if (plan.colour) { // colour speckle: blur what is left after taking the brightness out
    const rad = 3 * scale;
    for (const k of [0, 2]) {
      const C = new Float32Array(N);
      for (let i = 0, j = k; i < N; i++, j += 4) C[i] = px[j] - Y0[i];
      const B = blur(C, w, h, rad);
      for (let i = 0, j = k; i < N; i++, j += 4) px[j] = Y0[i] + C[i] + (B[i] - C[i]) * plan.colour;
    }
    // green follows so that the brightness stays what it was
    for (let i = 0, j = 0; i < N; i++, j += 4) px[j + 1] = (Y0[i] - 0.2126 * px[j] - 0.0722 * px[j + 2]) / 0.7152;
  }
  if (plan.smooth) { // brightness noise: blur flat areas, leave edges
    const B = blur(Y, w, h, 1.5 * scale), out = new Float32Array(N);
    for (let i = 0; i < N; i++) { const d = B[i] - Y[i], e = Math.min(1, Math.abs(d) / plan.keep); out[i] = Y[i] + d * plan.smooth * (1 - e * e); }
    Y = out;
  }
  const add = (amount, radius, limit, weight) => {
    const B = blur(Y, w, h, radius), out = new Float32Array(N);
    for (let i = 0; i < N; i++) { const d = Y[i] - B[i]; out[i] = Y[i] + amount * soft(d, limit) * (weight ? weight(Y[i], d) : 1); }
    Y = out;
  };
  if (plan.clarity) add(0.55 * plan.clarity, 0.03 * long, 60, (y) => { const t = y / 255; return 4 * t * (1 - t); });
  if (plan.texture) add(0.7 * plan.texture, Math.max(1.5, 0.0035 * long), 30);
  if (plan.sharpen && plan.radius * scale >= 0.5) {
    const edge = plan.mask * 24; // 蒙版: flat areas are left alone
    add(plan.sharpen, plan.radius * scale, plan.halo, edge ? (_, d) => Math.min(1, Math.abs(d) / edge) : null);
  }
  for (let i = 0, j = 0; i < N; i++, j += 4) {
    const d = Y[i] - Y0[i];
    if (!d && !plan.colour) continue;
    for (let k = 0; k < 3; k++) { const v = px[j + k] + d; px[j + k] = v < 0 ? 0 : v > 255 ? 255 : Math.round(v); }
  }
  return px;
}

/**
 * The fine detail of a picture, for 蒙版's 纹理, 锐化 and 减少杂色 (core/lrmask.js localAdjust adds
 * more of it or takes it away where a mask is). One byte a pixel, 128 = none: 纹理 in quarter
 * levels, 锐化 in half levels, 减少杂色 in eighths; the live view is given the same bytes as a picture.
 * @param {boolean[]} [need] which of the three are wanted  @returns {{tex, sharp, noise}} Uint8Array or null each
 */
export function localBands(px, w, h, scale = 1, need = [true, true, true]) {
  const N = w * h, Y = new Float32Array(N);
  for (let i = 0, j = 0; i < N; i++, j += 4) Y[i] = luma(px[j], px[j + 1], px[j + 2]);
  const band = (radius, k, f) => {
    const B = blur(Y, w, h, radius), out = new Uint8Array(N);
    for (let i = 0; i < N; i++) { const v = Math.round(128 + k * f(Y[i] - B[i])); out[i] = v < 0 ? 0 : v > 255 ? 255 : v; }
    return out;
  };
  return {
    tex: need[0] ? band(Math.max(1.5, 0.0035 * Math.max(w, h)), 4, (d) => soft(d, 30)) : null,
    sharp: need[1] && scale >= 0.5 ? band(scale, 2, (d) => soft(d, 50)) : null, // like 锐化 itself: too fine to show on a small copy
    noise: need[2] ? band(1.5 * scale, 8, (d) => { const e = Math.min(1, Math.abs(d) / 21); return -d * (1 - e * e); }) : null, // towards the blurred picture, edges kept
  };
}

/** 拍到's own filter chosen to sit under the sliders (Lightroom would call it the profile), whatever its 数量, or null. */
export function filterOf(edit) {
  const p = edit.profile && edit.profile !== 'natural' ? PRESETS[edit.profile] : null;
  return p && !p.lr ? edit.profile : null;
}
/** How much of the filter is laid on (配置文件「数量」): 1 = as it is, 0 = none, 2 = twice as far from the photo. */
export const profileAmount = (edit) => (edit.s && 'ProfileAmount' in edit.s ? Math.min(200, Math.max(0, Number(edit.s.ProfileAmount) || 0)) : 100) / 100;
/** The filter that changes the picture, or null (none chosen, or its 数量 is 0). */
export const profileOf = (edit) => (profileAmount(edit) > 0 ? filterOf(edit) : null);
/** A text that changes whenever applyProfile draws something else. */
export const profileKey = (edit) => { const p = profileOf(edit); return p ? `${p}@${profileAmount(edit)}` : ''; };
/** Lay the filter on RGBA pixels, in place: as much of it as its 数量 says. */
export function applyProfile(px, w, h, edit) {
  const profile = profileOf(edit), k = profileAmount(edit);
  if (!profile) return px;
  if (k === 1) { applyColor(px, w, h, profile); return px; }
  const was = px.slice();
  applyColor(px, w, h, profile);
  for (let i = 0; i < px.length; i += 4) for (let c = i; c < i + 3; c++) px[c] = Math.min(255, Math.max(0, Math.round(was[c] + (px[c] - was[c]) * k)));
  return px;
}
/** The text that changes whenever the step before the colour table has to be done again. */
export function prepKey(edit, draws = engineDraws()) {
  const plan = detailPlan(edit.s, draws), profile = profileKey(edit), rim = defringePlan(edit.s);
  return plan || profile || rim ? JSON.stringify(rim ? [profile, plan, rim] : [profile, plan]) : '';
}
/** Everything before the colour table: the profile, 去边, then the neighbourhood step. In place. */
export function prepPixels(px, w, h, edit, { scale = 1 } = {}) {
  applyProfile(px, w, h, edit);
  defringe(px, w, h, edit.s, scale); // before 锐化, which would make a rim stronger
  return applyDetail(px, w, h, edit.s, { scale });
}

/**
 * The finished photo: draw an edit onto RGBA pixels, in place. The pixels must already be
 * mended (core/lrheal.js), straightened (core/lrwarp.js), cropped and turned (the web layer does
 * that, following core/lrgeom.js). The masks need to know where these pixels lie in the photo:
 * @param {{scale?:number, stats?:{q:Float32Array}, look?:object, photo?:[number, number], crop?:object}} [o]
 *   stats = lookStats of the whole photo, the same numbers the live view was given, so the saved
 *   photo comes out like the live view (see compileEdit); photo = the photo's own size (without it
 *   the masks are left out); crop = the crop the pixels were cut with, when it is not the edit's own
 */
export function renderEdit(px, w, h, edit, { scale = 1, stats, look = compileEdit(edit, stats), photo = null, crop = edit.crop } = {}) {
  lensBlur(px, w, h, edit, { scale, photo, crop }); // 模糊 first: the picture as the lens would have drawn it
  prepPixels(px, w, h, edit, { scale });
  if (photo && edit.masks?.length) applyMasks(px, w, h, edit.masks, cropMatrix(crop, photo[0], photo[1]), photo[0], photo[1], (need) => localBands(px, w, h, scale, need), warpOf(edit, photo[0], photo[1]), shapeOf(edit.portrait, photo[0], photo[1]));
  return applyLook(px, w, h, look, grainFor(w, h));
}

/**
 * A photo just taken: its raw pixels get the filter it was taken with, or the edit 调色 made of that filter. In place.
 * 纹理, 清晰度, 锐化 and 减少杂色 of a preset are too slow for the viewfinder; the photo has them, as it has them in the editor.
 * @param {{scale:number, stats:object, photo:[number, number]}} [cut] these pixels are only the crop of a photo: what renderEdit wants to know of the whole one
 */
export function developPixels(px, w, h, { preset, shot }, cut = null) {
  const lr = PRESETS[preset]?.lr, edit = shot || (lr && detailPlan(lr.settings) ? newEdit(lr) : null);
  return edit ? renderEdit(px, w, h, edit, cut || { stats: lookStats(px, w, h), photo: [w, h] }) : applyColor(px, w, h, preset);
}

/** Counts of each brightness level, per channel, for the histogram. */
export function histogramOf(px) {
  const r = new Uint32Array(256), g = new Uint32Array(256), b = new Uint32Array(256), l = new Uint32Array(256);
  for (let j = 0; j < px.length; j += 4) { r[px[j]]++; g[px[j + 1]]++; b[px[j + 2]]++; l[Math.round(luma(px[j], px[j + 1], px[j + 2]))]++; }
  return { r, g, b, l };
}

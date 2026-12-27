// 拍到 core — turns a parsed Lightroom preset (core/lrpreset.js) into a look that both the
// saved photo (applyLook, plain JS) and the live viewfinder (LOOK_GLSL, WebGL) can draw.
//
// A look has three parts:
//   1. a colour table (lut): everything Lightroom does pixel by pixel, baked once per preset;
//   2. a local part: tools that look at the neighbourhood (highlights, shadows, clarity). They
//      read a small blurred copy of the picture ("base");
//   3. vignette and grain, drawn last;
//   4. a built-in style (Lightroom's "Modern 08" ...) when the preset has one. Lightroom applies it after
//      its vignette, so with both in use the style gets a colour table of its own (lut2), read after the
//      vignette; without a vignette it is simply part of the first table.
// Some sliders (Contrast, Highlights, Shadows) bend to the picture they are used on, as in Lightroom.
// compileLook(parsed, lookStats(pixels, w, h)) bakes the table for that picture; without the second
// argument the table is the one for an average photo, and applyLook bakes the right one itself.
// A live view cannot stop for a whole table, so compileLookSteps bakes it a row at a time
// (core/lrfollow.js keeps the camera's table in step with the picture that way).
// The numbers behind each slider come from measuring Lightroom itself: see docs/PRESET-CALIBRATION.md
// and scripts/lrcal/. Both renderers read the same look, so the preview matches the saved photo.

import { LR_DEFAULTS } from './lrpreset.js';
import { lrPoint, lrAdaptive, lrLocalParams, lrNotes } from './lrmodel.js';
import { lrVignetteParams, lrGrainParams, vignetteField, vignetteTone, grainFade, FX_GLSL, lrP } from './lrfx.js';
import { profileOp } from './lrprofile.js';
import { lookStats } from './lrstats.js';
import { STAT_DEFAULT_Q } from './lrtables.js';

export { lookStats };
const AVERAGE_PHOTO = { q: Float32Array.from(STAT_DEFAULT_Q) };

/** Colour table size per axis. */
export const LOOK_LUT_N = 33;
const TILES = 6; // the table is laid out as a 6×6 grid of blue slices in one texture
/** How many numbers the renderers share (u_lr_p in the shader: six vec4). */
const NP = 24;

/** A preset's settings, and what they do to one colour of one picture (the function the table is baked from). */
function lookParts(parsed, stats) {
  const s = { ...LR_DEFAULTS, ...(parsed.settings || {}) };
  const ctx = { s, curves: parsed.curves || {}, look: parsed.look || null };
  const adaptive = lrAdaptive(s), vig = lrVignetteParams(ctx);
  // the built-in style comes after the vignette: keep it out of the first table when there is a vignette
  const late = vig[0] !== 0 && profileOp(ctx.look) ? lrPoint({ s: { ...LR_DEFAULTS }, curves: {}, look: ctx.look }, null) : null;
  return { ctx, adaptive, vig, late, point: lrPoint(late ? { ...ctx, look: null } : ctx, adaptive ? (stats || AVERAGE_PHOTO) : null) };
}

/** One colour table with n points per axis: fn(r, g, b, out) at every lattice point, a row at a time. */
function* bake(fn, lut, done, total, n) {
  const out = [0, 0, 0];
  let i = 0;
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) {
    for (let r = 0; r < n; r++) {
      fn(r / (n - 1), g / (n - 1), b / (n - 1), out);
      lut[i++] = Math.round(Math.min(1, Math.max(0, out[0])) * 255);
      lut[i++] = Math.round(Math.min(1, Math.max(0, out[1])) * 255);
      lut[i++] = Math.round(Math.min(1, Math.max(0, out[2])) * 255);
    }
    yield (done + i) / total;
  }
}

/**
 * The pixel-by-pixel part of a look for one picture, without a table: fn(r, g, b, out), sRGB 0..1.
 * Cheap to make (no table is baked), so it can answer "would this picture be drawn differently?".
 * @param {object} parsed from parseLrPreset
 * @param {{q:Float32Array}} [stats] lookStats of the picture
 */
export function lookPoint(parsed, stats) {
  return lookParts(parsed, stats).point;
}

/**
 * compileLook a slice at a time: a generator that hands control back after every row of the colour
 * table (33 colours, 1089 rows) with the share that is done (0..1), and returns what compileLook
 * returns. A live view runs it for a few milliseconds per frame.
 * @param {object} parsed
 * @param {{q:Float32Array}} [stats]
 * @param {number} [n] points per axis. Fewer make a rougher table in a fraction of the time (17: an eighth), for the
 *   moments while a slider is moving (core/lrtune.js). Everything that is kept is made with the full number.
 */
export function* compileLookSteps(parsed, stats, n = LOOK_LUT_N) {
  const { ctx, adaptive, vig, late, point } = lookParts(parsed, stats);
  const size = n * n * n * 3, lut = new Uint8Array(size), lut2 = late ? new Uint8Array(size) : null;
  const total = size * (late ? 2 : 1);
  yield* bake(point, lut, 0, total, n);
  if (late) yield* bake(late, lut2, size, total, n);
  const p = new Float32Array(NP);
  const local = lrLocalParams(ctx);      // p[0..7]
  const grain = lrGrainParams(ctx);      // p[16..17]; p[8..15] is the vignette
  p.set(local, 0); p.set(vig, 8); p.set(grain, 16);
  p[19] = late ? 1 : 0;                  // a second table (the built-in style) follows the vignette
  const open = adaptive && !stats;
  return { n, lut, lut2, base: local[0] ? 48 : 0, p, notes: lrNotes(ctx), adaptive: open, parsed: open ? parsed : null };
}

/**
 * @param {{settings:object, curves?:object, look?:{name:string,amount:number}|null}} parsed from parseLrPreset
 * @param {{q:Float32Array}} [stats] lookStats of the picture this look will be drawn on
 * @param {number} [n] points per axis, see compileLookSteps
 * @returns {{n:number, lut:Uint8Array, lut2:Uint8Array|null, base:number, p:Float32Array, notes:string[], adaptive:boolean, parsed:object|null}}
 *   adaptive = the table depends on the picture and was baked for an average photo;
 *   lut2 = the built-in style's own table, read after the vignette (null when it is part of lut)
 */
export function compileLook(parsed, stats, n) {
  const steps = compileLookSteps(parsed, stats, n);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** Size of the blurred copy the local part reads, or null when this look has no local part. */
export function lookBaseSize(look, w, h) {
  if (!look.base) return null;
  const k = look.base / Math.max(w, h);
  return { w: Math.max(2, Math.round(w * k)), h: Math.max(2, Math.round(h * k)) };
}

/** The colour table as one RGB texture: slice b sits at column b % 6, row floor(b / 6). With a second
 *  table (look.lut2) the texture is twice as tall and the second one sits below the first. */
export function lookLutTexture(look) {
  const n = look.n, W = n * TILES, H = n * TILES, tables = look.lut2 ? [look.lut, look.lut2] : [look.lut];
  const data = new Uint8Array(W * H * tables.length * 3);
  tables.forEach((lut, k) => {
    for (let b = 0; b < n; b++) {
      const ox = (b % TILES) * n, oy = k * H + Math.floor(b / TILES) * n;
      for (let g = 0; g < n; g++) {
        const src = ((b * n + g) * n) * 3, dst = ((oy + g) * W + ox) * 3;
        data.set(lut.subarray(src, src + n * 3), dst);
      }
    }
  });
  return { width: W, height: H * tables.length, data };
}

/** Uniform values for LOOK_GLSL. u_lr_p is 24 numbers for a vec4[6]: gl.uniform4fv(location, u_lr_p). */
export function lookUniforms(look) {
  return { u_lr_n: look.n, u_lr_p: look.p };
}

// ---- the shared maths, written once in JS and once in GLSL ----------------------------------
// local part:  gain = localGain(luma of the blurred copy at this pixel), applied before the table
// vignette:    after the table, darkens (or lightens) towards the corners; the maths is in lrfx.js
// style table: after the vignette, when the look has one (lut2)
// grain:       last, the same per-pixel noise as core/color.js grainNoise

const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** p[0]=on, p[1..7] = curve numbers, see lrmodel.js lrLocalParams. Input and output are 0..1. */
function localGain(m, p) {
  // gain that lifts dark surroundings by p[1] and pulls bright surroundings down by p[2]
  const sh = p[1] * Math.pow(1 - m, p[3]);
  const hi = p[2] * Math.pow(m, p[4]);
  return 1 + sh - hi;
}

/** A colour (0..1) through a table, trilinear; o receives 0..255 (not rounded). */
function sample(lut, n, r, g, b, o) {
  const n1 = n - 1, rf = (r < 0 ? 0 : r > 1 ? 1 : r) * n1, gf = (g < 0 ? 0 : g > 1 ? 1 : g) * n1, bf = (b < 0 ? 0 : b > 1 ? 1 : b) * n1;
  const r0 = Math.min(n1 - 1, Math.floor(rf)), g0 = Math.min(n1 - 1, Math.floor(gf)), b0 = Math.min(n1 - 1, Math.floor(bf));
  const tr = rf - r0, tg = gf - g0, tb = bf - b0;
  const i = ((b0 * n + g0) * n + r0) * 3, dg = n * 3, db = n * n * 3;
  for (let c = 0; c < 3; c++) {
    const c00 = lut[i + c] * (1 - tr) + lut[i + 3 + c] * tr;
    const c10 = lut[i + dg + c] * (1 - tr) + lut[i + dg + 3 + c] * tr;
    const c01 = lut[i + db + c] * (1 - tr) + lut[i + db + 3 + c] * tr;
    const c11 = lut[i + db + dg + c] * (1 - tr) + lut[i + db + dg + 3 + c] * tr;
    o[c] = (c00 * (1 - tg) + c10 * tg) * (1 - tb) + (c01 * (1 - tg) + c11 * tg) * tb;
  }
  return o;
}

/**
 * One colour through the look as if it filled the whole picture (so the blurred copy equals the
 * colour itself); no vignette, no grain. Used by the calibration scripts and the tests.
 * @param {object} look
 * @param {number} r 0..255
 * @param {number} g
 * @param {number} b
 * @param {number[]} out receives 0..255 (not rounded)
 */
export function lookColor(look, r, g, b, out) {
  const { n, lut, lut2, p } = look;
  r /= 255; g /= 255; b /= 255;
  if (look.base) {
    const k = localGain(luma(r, g, b), p);
    r = Math.min(1, r * k); g = Math.min(1, g * k); b = Math.min(1, b * k);
  }
  sample(lut, n, r, g, b, out);
  if (lut2) sample(lut2, n, out[0] / 255, out[1] / 255, out[2] / 255, out);
  return out;
}

/**
 * Apply a look to RGBA pixels in place (the saved photo).
 * @param {Uint8ClampedArray|Uint8Array} px
 * @param {number} w
 * @param {number} h
 * @param {object} look from compileLook
 * @param {(x:number,y:number)=>number} [noise] per-pixel noise -0.5..0.5 (core/color.js grainNoise)
 */
export function applyLook(px, w, h, look, noise) {
  if (look.adaptive && look.parsed) look = compileLook(look.parsed, lookStats(px, w, h));
  const { n, lut, lut2, p } = look, v = [0, 0, 0];
  // blurred copy: box-average down to the base size, read back with bilinear interpolation
  let base = null, bw = 0, bh = 0;
  const bs = lookBaseSize(look, w, h);
  if (bs) {
    bw = bs.w; bh = bs.h;
    base = new Float32Array(bw * bh);
    const cnt = new Uint32Array(bw * bh);
    for (let y = 0; y < h; y++) {
      const by = Math.min(bh - 1, Math.floor(y * bh / h));
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, j = by * bw + Math.min(bw - 1, Math.floor(x * bw / w));
        base[j] += luma(px[i], px[i + 1], px[i + 2]); cnt[j]++;
      }
    }
    for (let j = 0; j < base.length; j++) base[j] /= 255 * Math.max(1, cnt[j]);
  }
  const vigOn = p[8] !== 0, grainOn = p[16] > 0 && noise;
  const field = vigOn ? vignetteField(w, h, p) : null;   // ln of the vignette's gain at a pixel
  for (let y = 0; y < h; y++) {
    let fy = 0, y0 = 0, y1 = 0;
    if (base) { const t = (y + 0.5) * bh / h - 0.5; y0 = Math.max(0, Math.min(bh - 1, Math.floor(t))); y1 = Math.min(bh - 1, y0 + 1); fy = Math.max(0, Math.min(1, t - y0)); }
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let r = px[i] / 255, g = px[i + 1] / 255, b = px[i + 2] / 255;
      if (base) {
        const u = (x + 0.5) * bw / w - 0.5;
        const x0 = Math.max(0, Math.min(bw - 1, Math.floor(u))), x1 = Math.min(bw - 1, x0 + 1), fx = Math.max(0, Math.min(1, u - x0));
        const m = (base[y0 * bw + x0] * (1 - fx) + base[y0 * bw + x1] * fx) * (1 - fy) + (base[y1 * bw + x0] * (1 - fx) + base[y1 * bw + x1] * fx) * fy;
        const k = localGain(m, p);
        r = Math.min(1, r * k); g = Math.min(1, g * k); b = Math.min(1, b * k);
      }
      const lng = vigOn ? field(x, y) : 0, grain = grainOn ? noise(x, y) * p[16] : 0;
      sample(lut, n, r, g, b, v);                                  // colour table
      if (vigOn) { v[0] = vignetteTone(v[0], lng, p[13]); v[1] = vignetteTone(v[1], lng, p[13]); v[2] = vignetteTone(v[2], lng, p[13]); }
      if (lut2) sample(lut2, n, v[0] / 255, v[1] / 255, v[2] / 255, v);  // built-in style, after the vignette
      for (let c = 0; c < 3; c++) {
        let t = v[c];
        if (grainOn) t += grain * grainFade(t, p[17]);
        px[i + c] = t < 0 ? 0 : t > 255 ? 255 : Math.round(t);
      }
    }
  }
  return px;
}

/**
 * GLSL ES 1.0 chunk for the viewfinder. Paste it into the fragment shader after the precision
 * line, then call lrLook(). Needs: u_lr_lut = lookLutTexture() as an RGB texture with LINEAR
 * filtering and CLAMP_TO_EDGE; u_lr_base = the picture being drawn (after crop and mirror) scaled
 * down to lookBaseSize(), LINEAR + CLAMP_TO_EDGE (leave unbound when the look has no local part);
 * u_lr_n and u_lr_p = lookUniforms() (u_lr_p with uniform4fv: the shader holds it as vec4 u_lr_p[6]).
 *   vec3 lrLook(vec3 c, vec2 uv, vec2 size, float noise)
 *     c     picture colour 0..1 (sRGB)      uv    position in the output, 0..1, y down
 *     size  output size in pixels          noise the film-grain value for this pixel, -0.5..0.5
 */
export const LOOK_GLSL = `
uniform sampler2D u_lr_lut;
uniform sampler2D u_lr_base;
uniform float u_lr_n;
uniform vec4 u_lr_p[${NP / 4}];
vec3 lrTable(vec3 c, float k) {   // k = which table of the texture: 0 the look, 1 the built-in style below it
  float n = u_lr_n, n1 = n - 1.0, tiles = ${TILES}.0, side = n * tiles, rows = 1.0 + ${lrP(19)};
  vec3 f = clamp(c, 0.0, 1.0) * n1;
  float b0 = min(floor(f.b), n1 - 1.0), tb = f.b - b0;
  vec2 st = (f.rg + 0.5) / side;
  vec2 o0 = vec2(mod(b0, tiles), floor(b0 / tiles)) * n / side;
  vec2 o1 = vec2(mod(b0 + 1.0, tiles), floor((b0 + 1.0) / tiles)) * n / side;
  vec2 a = vec2(1.0, 1.0 / rows), d = vec2(0.0, k / rows);
  return mix(texture2D(u_lr_lut, (o0 + st) * a + d).rgb, texture2D(u_lr_lut, (o1 + st) * a + d).rgb, tb);
}${FX_GLSL}
vec3 lrLook(vec3 c, vec2 uv, vec2 size, float noise) {
  if (${lrP(0)} > 0.5) {
    float m = dot(texture2D(u_lr_base, uv).rgb, vec3(0.2126, 0.7152, 0.0722));
    float k = 1.0 + ${lrP(1)} * pow(1.0 - m, ${lrP(3)}) - ${lrP(2)} * pow(m, ${lrP(4)});
    c = min(c * k, 1.0);
  }
  vec3 v = lrTable(c, 0.0) * 255.0;
  if (${lrP(8)} != 0.0) v = lrVignette(v, uv, size);
  if (${lrP(19)} > 0.5) v = lrTable(v / 255.0, 1.0) * 255.0;
  if (${lrP(16)} > 0.0) v = lrGrain(v, noise);
  return clamp(v, 0.0, 255.0) / 255.0;
}`;

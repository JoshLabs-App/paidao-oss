// 拍到 core — 蒙版 (local adjustments): Lightroom's masks, without the ones that need a new model.
//
// A mask says where (a brush, a gradient, a range of brightness or of colour, or the people a
// model found: 选择主体) and what (its own short list of sliders). Where masks overlap, their sliders add up, as in Lightroom. A mask
// belongs to the photo, not to the crop: every position is a fraction of the picture as shot.
// "Where" may be put together from several selections: the first one, then more that are added
// to it, taken away from it or crossed with it, in order (partsOf). One of them may be a range.
//
// Drawing: the shapes of a mask are rasterised once into small alpha pictures (maskAlpha). Both
// renderers read them at every pixel, add up "alpha × sliders" over the masks and run the sum
// through one piece of arithmetic: localAdjust here (applyMasks, the saved photo) and mkLocal in
// MASK_GLSL (the live view). The two must stay the same line for line.
//
// The numbers are first drafts, like the rest of the Lightroom engine (see core/lrmodel.js).

import { WARP_GLSL, warpPoint } from './lrwarp.js';

export const MAX_MASKS = 8;
export const MAX_PARTS = 6; // the selections one mask can be put together from
export const MASK_TYPES = [
  { id: 'subject', name: '选择主体' }, { id: 'brush', name: '画笔' }, { id: 'linear', name: '线性渐变' }, { id: 'radial', name: '径向渐变' },
  { id: 'color', name: '颜色范围' }, { id: 'lum', name: '亮度范围' },
];
/** How a further selection joins what its mask has selected so far. */
export const PART_OPS = [{ id: 'add', name: '添加' }, { id: 'sub', name: '减去' }, { id: 'and', name: '相交' }];
/** 颜色范围 and 亮度范围 look at the pixel itself and have no shape. A mask holds one of them at most. */
export const isRange = (type) => type === 'lum' || type === 'color';
const L = (key, name, min = -100, max = 100, o = {}) => ({ key, name, min, max, step: 1, digits: 0, def: 0, ...o });
/** The sliders of a mask, in Lightroom's panels and under Lightroom's names for them. */
export const LOCAL_PANELS = [
  { id: 'light', name: '亮度', sliders: [L('LocalExposure2012', '曝光度', -4, 4, { step: 0.05, digits: 2 }), L('LocalContrast2012', '对比度'), L('LocalHighlights2012', '高光'), L('LocalShadows2012', '阴影'), L('LocalWhites2012', '白色色阶'), L('LocalBlacks2012', '黑色色阶')] },
  { id: 'color', name: '颜色', sliders: [L('LocalTemperature', '色温'), L('LocalTint', '色调'), L('LocalSaturation', '饱和度')] },
  { id: 'effects', name: '效果', sliders: [L('LocalTexture', '纹理'), L('LocalClarity2012', '清晰度'), L('LocalDehaze', '去朦胧')] },
  { id: 'detail', name: '细节', sliders: [L('LocalSharpness', '锐化'), L('LocalLuminanceNoise', '减少杂色')] },
];
const SLIDERS = LOCAL_PANELS.flatMap((p) => p.sliders);
/** The order the renderers keep a mask's sliders in (16 numbers a mask, the last two unused). */
export const LOCAL_KEYS = [
  'LocalExposure2012', 'LocalContrast2012', 'LocalHighlights2012', 'LocalShadows2012', 'LocalWhites2012', 'LocalBlacks2012', 'LocalTemperature', 'LocalTint',
  'LocalSaturation', 'LocalClarity2012', 'LocalDehaze', 'LocalTexture', 'LocalSharpness', 'LocalLuminanceNoise',
];
const NV = 16, NR = 8, NK = LOCAL_KEYS.length;

// ---------- the model ----------
const num = (v, d, lo, hi) => { const n = Number(v); return v === null || v === undefined || !Number.isFinite(n) ? d : Math.min(hi, Math.max(lo, n)); };
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const pos = (v, d) => r4(num(v, d, -1, 2)); // a handle may sit a little outside the picture

function cleanStroke(s) {
  if (Object.isFrozen(s)) return s;
  const pts = [];
  for (let i = 0; i + 1 < (s.pts?.length || 0); i += 2) pts.push(pos(s.pts[i], 0.5), pos(s.pts[i + 1], 0.5));
  return Object.freeze({ r: r4(num(s.r, 0.05, 0.004, 0.5)), feather: num(s.feather, 50, 0, 100), flow: num(s.flow, 100, 1, 100), erase: !!s.erase, pts: Object.freeze(pts) });
}
/** Where a mask is. Kept apart from its sliders, so moving a slider never redraws the shape. */
function cleanShape(type, g = {}) {
  if (Object.isFrozen(g)) return g;
  if (type === 'linear') return Object.freeze({ x1: pos(g.x1, 0.5), y1: pos(g.y1, 0.25), x2: pos(g.x2, 0.5), y2: pos(g.y2, 0.75) });
  if (type === 'radial') return Object.freeze({ cx: pos(g.cx, 0.5), cy: pos(g.cy, 0.5), rx: r4(num(g.rx, 0.3, 0.01, 3)), ry: r4(num(g.ry, 0.3, 0.01, 3)), feather: num(g.feather, 50, 0, 100), angle: Math.round(num(g.angle, 0, -180, 180) * 10) / 10 });
  if (type === 'lum') { const lo = num(g.lo, 0, 0, 100), hi = num(g.hi, 100, 0, 100); return Object.freeze({ lo: Math.min(lo, hi), hi: Math.max(lo, hi), soft: num(g.soft, 20, 0, 100) }); }
  if (type === 'color') return Object.freeze({ rgb: Object.freeze([0, 1, 2].map((k) => Math.round(num(g.rgb?.[k], 128, 0, 255)))), tol: num(g.tol, 50, 0, 100) });
  if (type === 'subject') return Object.freeze({ w: Math.round(num(g.w, 1, 1, ATLAS_LONG)), h: Math.round(num(g.h, 1, 1, ATLAS_LONG)), rle: typeof g.rle === 'string' ? g.rle : '' }); // a small picture, packed (packAlpha)
  return Object.freeze({ strokes: Object.freeze((Array.isArray(g.strokes) ? g.strokes : []).filter((s) => s?.pts?.length >= 2).map(cleanStroke)) });
}
const typeOf = (type) => (MASK_TYPES.some((t) => t.id === type) ? type : 'brush');
function cleanPart(p) {
  if (Object.isFrozen(p)) return p;
  const type = typeOf(p.type);
  return Object.freeze({ type, op: PART_OPS.some((o) => o.id === p.op) ? p.op : 'add', g: cleanShape(type, p.g) });
}
const NO_MORE = Object.freeze([]);
/** The selections of a mask after its first one. A second range is dropped. */
function cleanMore(type, list) {
  if (Array.isArray(list) && Object.isFrozen(list)) return list;
  let range = isRange(type);
  const out = [];
  for (const p of Array.isArray(list) ? list : []) {
    if (!p || typeof p !== 'object' || out.length >= MAX_PARTS - 1) continue;
    const part = cleanPart(p);
    if (isRange(part.type)) { if (range) continue; range = true; }
    out.push(part);
  }
  return out.length ? Object.freeze(out) : NO_MORE;
}
function cleanMask(m, i) {
  if (Object.isFrozen(m)) return m;
  const type = typeOf(m.type), v = {};
  for (const s of SLIDERS) { const x = num(m.v?.[s.key], 0, s.min, s.max); if (x) v[s.key] = x; }
  return Object.freeze({
    id: String(m.id || `m${i + 1}`), name: String(m.name || `蒙版 ${i + 1}`).slice(0, 40), type,
    on: m.on !== false, invert: !!m.invert, amount: num(m.amount, 100, 0, 100), v: Object.freeze(v), g: cleanShape(type, m.g), more: cleanMore(type, m.more),
  });
}
/** The masks of an edit, tidied. Clean masks are frozen and pass through untouched. */
export function cleanMasks(list) {
  if (!Array.isArray(list) || !list.length) return [];
  const seen = new Set();
  return list.filter((m) => m && typeof m === 'object').slice(0, MAX_MASKS).map(cleanMask).filter((m) => !seen.has(m.id) && seen.add(m.id));
}
/** A new mask of a type, named and numbered after the ones already there. `g` = where it is. */
export function newMask(type, masks = [], g = {}) {
  let n = masks.length + 1;
  while (masks.some((m) => m.id === `m${n}`)) n++;
  return cleanMask({ id: `m${n}`, name: `${MASK_TYPES.find((t) => t.id === type)?.name || '蒙版'} ${n}`, type, g }, n - 1);
}
/** A copy of a mask with some fields changed (`g` and `v` are merged into what is there). */
export function maskWith(mask, patch) {
  return cleanMask({ ...mask, ...patch, g: patch.g ? { ...mask.g, ...patch.g } : mask.g, v: patch.v ? { ...mask.v, ...patch.v } : mask.v }, 0);
}
export const maskValue = (mask, key) => mask.v[key] ?? 0;
/** The selections a mask is put together from, in order: [{type, op, g}]. The first one is always added. */
export const partsOf = (mask) => [{ type: mask.type, op: 'add', g: mask.g }, ...mask.more];
/** A copy of a mask with one of its selections changed: `g` is merged into its place, `op` is how it joins (not for the first). */
export function partWith(mask, i, patch) {
  if (i === 0) return patch.g ? maskWith(mask, { g: patch.g }) : mask;
  return cleanMask({ ...mask, more: mask.more.map((p, k) => (k === i - 1 ? { type: p.type, op: patch.op || p.op, g: patch.g ? { ...p.g, ...patch.g } : p.g } : p)) }, 0);
}
/** A mask with one more selection, or null when it cannot take it: it is full, or it already has a range. */
export function withPart(mask, type, op, g = {}) {
  if (mask.more.length >= MAX_PARTS - 1 || (isRange(type) && partsOf(mask).some((p) => isRange(p.type)))) return null;
  return cleanMask({ ...mask, more: [...mask.more, { type, op, g }] }, 0);
}
/** A mask without one of its selections. When the first one goes, the next one takes its place; the only one stays. */
export function withoutPart(mask, i) {
  if (!mask.more.length) return mask;
  if (i > 0) return cleanMask({ ...mask, more: mask.more.filter((_, k) => k !== i - 1) }, 0);
  const [first, ...more] = mask.more;
  return cleanMask({ ...mask, type: first.type, g: first.g, more }, 0);
}
/** Does the mask change the picture at all? */
export const maskEdited = (mask) => mask.on && mask.amount > 0 && Object.keys(mask.v).length > 0;

// ---------- the shape as a small picture ----------
export const ATLAS_LONG = 640;
export function atlasSize(rw, rh) {
  const k = Math.min(1, ATLAS_LONG / Math.max(rw, rh));
  return { w: Math.max(1, Math.round(rw * k)), h: Math.max(1, Math.round(rh * k)) };
}
const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
/** 1 inside, falling to 0 at the rim; d = distance / radius, f = how much of the radius is soft (0..1). */
const falloff = (d, f) => (f < 0.001 ? (d < 1 ? 1 : 0) : 1 - smooth((d - (1 - f)) / f));

function paintStroke(acc, tmp, w, h, s) {
  const R = Math.max(0.75, s.r * Math.max(w, h)), f = s.feather / 100, flow = s.flow / 100, p = s.pts;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  const seg = (ax, ay, bx, by) => {
    const lx = Math.max(0, Math.floor(Math.min(ax, bx) - R)), hx = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + R));
    const ly = Math.max(0, Math.floor(Math.min(ay, by) - R)), hy = Math.min(h - 1, Math.ceil(Math.max(ay, by) + R));
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    for (let y = ly; y <= hy; y++) for (let x = lx; x <= hx; x++) {
      const qx = x + 0.5 - ax, qy = y + 0.5 - ay, t = len2 ? Math.min(1, Math.max(0, (qx * dx + qy * dy) / len2)) : 0;
      const a = falloff(Math.hypot(qx - t * dx, qy - t * dy) / R, f), i = y * w + x;
      if (a > tmp[i]) tmp[i] = a;
    }
    if (lx < x0) x0 = lx; if (ly < y0) y0 = ly; if (hx > x1) x1 = hx; if (hy > y1) y1 = hy;
  };
  if (p.length === 2) seg(p[0] * w, p[1] * h, p[0] * w, p[1] * h);
  for (let i = 0; i + 3 < p.length; i += 2) seg(p[i] * w, p[i + 1] * h, p[i + 2] * w, p[i + 3] * h);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { // one stroke is laid on as one coat
    const i = y * w + x, a = tmp[i] * flow;
    if (a) { acc[i] = s.erase ? acc[i] * (1 - a) : acc[i] + (1 - acc[i]) * a; tmp[i] = 0; }
  }
}

let PAINTED = null; // the strokes painted last time, without the newest one: {list, acc, w, h}
function brushAlpha(strokes, w, h) {
  const n = strokes.length, keep = PAINTED && PAINTED.w === w && PAINTED.h === h && PAINTED.list.length < n && PAINTED.list.every((s, i) => s === strokes[i]);
  const acc = keep ? PAINTED.acc.slice() : new Float32Array(w * h), tmp = new Float32Array(w * h);
  for (let i = keep ? PAINTED.list.length : 0; i < n; i++) {
    if (i === n - 1) PAINTED = { list: strokes.slice(0, i), acc: acc.slice(), w, h };
    paintStroke(acc, tmp, w, h, strokes[i]);
  }
  const data = new Uint8Array(w * h);
  for (let i = 0; i < data.length; i++) data[i] = Math.round(acc[i] * 255);
  return data;
}

// ---------- a shape that is itself a picture (选择主体) ----------
const toText = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };
const toBytes = (text) => { try { const s = atob(text), out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; } catch { return new Uint8Array(0); } };
/**
 * A small one-channel picture (0..255 a pixel) as short text that can be kept with the edit:
 * runs of 0 and of 255 are counted (the value, then the length, 7 bits a byte), the soft rim in
 * between is kept pixel by pixel; then base64. @returns {{w, h, rle}} a 选择主体 mask's shape
 */
export function packAlpha(data, w, h) {
  const out = [], n = w * h;
  for (let i = 0; i < n;) {
    const a = data[i];
    if (a > 0 && a < 255) { out.push(a); i++; continue; }
    let run = 1;
    while (i + run < n && data[i + run] === a) run++;
    out.push(a);
    for (let r = run; ; r = Math.floor(r / 128)) { if (r > 127) out.push((r % 128) + 128); else { out.push(r); break; } }
    i += run;
  }
  return { w, h, rle: toText(Uint8Array.from(out)) };
}
/** packAlpha read back: w × h pixels. Text that is cut short or damaged gives 0 from there on. */
export function unpackAlpha(g) {
  const n = g.w * g.h, out = new Uint8Array(n), b = toBytes(g.rle);
  for (let i = 0, j = 0; j < b.length && i < n;) {
    const a = b[j++];
    if (a > 0 && a < 255) { out[i++] = a; continue; }
    let run = 0, k = 1, c;
    do { c = b[j++] ?? 0; run += (c % 128) * k; k *= 128; } while (c > 127 && k < 2 ** 28);
    if (a) out.fill(255, i, Math.min(n, i + run));
    i += run;
  }
  return out;
}
/** A one-channel picture at another size, smoothly. */
function resizeAlpha(data, sw, sh, w, h, scale = 1) {
  if (sw === w && sh === h && scale === 1) return data;
  const a = { w: sw, h: sh, data }, out = new Uint8Array(w * h);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) out[i] = Math.round(sample(a, (x + 0.5) / w, (y + 0.5) / h, scale));
  return out;
}
/** Below this much of the photo, what a model found is noise, not a person. */
export const SUBJECT_MIN = 0.004;
/**
 * 选择主体: what a person-finding model says about a photo, as the shape of a mask.
 * @param {{w:number, h:number, data:ArrayLike<number>}[]} people one soft picture a person,
 *   0..1 a pixel (how sure the model is that the pixel is that person), any size, the whole photo
 * @param rw, rh the photo's own size, in pixels
 * @returns {{w, h, rle}|null} the people together, at the size shapes are kept in; null when
 *   there is nobody (or next to nothing) there
 */
export function subjectShape(people, rw, rh) {
  const { w, h } = atlasSize(rw, rh), all = new Uint8Array(w * h);
  for (const p of people || []) {
    if (!p?.data || !(p.w * p.h > 0) || p.data.length < p.w * p.h) continue;
    const one = resizeAlpha(p.data, p.w, p.h, w, h, 255);
    for (let i = 0; i < all.length; i++) if (one[i] > all[i]) all[i] = one[i];
  }
  let inside = 0;
  for (let i = 0; i < all.length; i++) { // the model's "how sure": unsure is out, sure is in, a narrow soft rim between
    const a = Math.round(255 * smooth((all[i] / 255 - 0.3) / 0.4));
    all[i] = a; if (a > 127) inside++;
  }
  return inside < SUBJECT_MIN * all.length ? null : packAlpha(all, w, h);
}

const ALPHA = new WeakMap(); // by a selection's shape: {w, h, data, p: null}
/** One selection's own shape as a small picture of the whole photo, or null for a range (it has none). Kept until the shape changes. */
function partAlpha(type, g, rw, rh) {
  const { w, h } = atlasSize(rw, rh), hit = ALPHA.get(g);
  if (hit && hit.w === w && hit.h === h) return hit;
  let data = null;
  if (type === 'linear') {
    data = new Uint8Array(w * h);
    const ax = g.x1 * rw, ay = g.y1 * rh, dx = g.x2 * rw - ax, dy = g.y2 * rh - ay, len2 = dx * dx + dy * dy;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      const px = (x + 0.5) / w * rw - ax, py = (y + 0.5) / h * rh - ay;
      data[i] = Math.round(255 * (len2 ? 1 - smooth((px * dx + py * dy) / len2) : 1)); // full at the first point, none past the second
    }
  } else if (type === 'radial') {
    data = new Uint8Array(w * h);
    const f = g.feather / 100, t = (g.angle || 0) * Math.PI / 180, co = Math.cos(t), si = Math.sin(t), ax = g.rx * rw, ay = g.ry * rh; // turned in the photo's own pixels, so a circle stays a circle
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      const dx = ((x + 0.5) / w - g.cx) * rw, dy = ((y + 0.5) / h - g.cy) * rh;
      data[i] = Math.round(255 * falloff(Math.hypot((dx * co + dy * si) / ax, (dy * co - dx * si) / ay), f));
    }
  } else if (type === 'brush') data = brushAlpha(g.strokes, w, h);
  else if (type === 'subject') data = resizeAlpha(unpackAlpha(g), g.w, g.h, w, h);
  const out = { w, h, data, p: null };
  ALPHA.set(g, out);
  return out;
}
/** Several selections as one: see maskAlpha. */
function joinParts(mask, rw, rh, w, h) {
  const N = w * h, a = new Float32Array(N);
  let q = null, p = null;
  for (const part of partsOf(mask)) {
    if (isRange(part.type)) { // from here on a pixel is inside by q + p × range. 减去 reads the range upside down (maskPlan)
      q = new Float32Array(N); p = a;
      if (part.op === 'add') for (let i = 0; i < N; i++) { q[i] = a[i]; p[i] = 1 - a[i]; }
      continue;
    }
    const b = partAlpha(part.type, part.g, rw, rh).data, op = part.op;
    for (const t of q ? [q, p] : [a]) {
      if (op === 'and') for (let i = 0; i < N; i++) t[i] *= b[i] / 255;
      else if (op === 'sub' || t === p) for (let i = 0; i < N; i++) t[i] *= 1 - b[i] / 255;
      else for (let i = 0; i < N; i++) t[i] += (1 - t[i]) * b[i] / 255;
    }
  }
  const bytes = (f) => { const out = new Uint8Array(N); for (let i = 0; i < N; i++) out[i] = Math.round(f[i] * 255); return out; };
  return { w, h, data: bytes(q || a), p: p ? bytes(p) : null };
}
const JOINED = new WeakMap(); // by a mask's further selections: {g, out}
/**
 * Where a mask is, as small pictures of the whole photo (rw × rh = the photo's size). How far a
 * pixel is inside:  data + p × range  (each 0..1). Shapes alone: `data`. A range alone: both are
 * null. Shapes and a range together: both.
 * @returns {{w:number, h:number, data:Uint8Array|null, p:Uint8Array|null}} 0..255 a pixel. Kept until a shape changes.
 */
export function maskAlpha(mask, rw, rh) {
  if (!mask.more.length) return partAlpha(mask.type, mask.g, rw, rh);
  const { w, h } = atlasSize(rw, rh), hit = JOINED.get(mask.more);
  if (hit && hit.g === mask.g && hit.out.w === w && hit.out.h === h) return hit.out;
  const out = joinParts(mask, rw, rh, w, h);
  JOINED.set(mask.more, { g: mask.g, out });
  return out;
}

// ---------- what the renderers are given ----------
/**
 * The masks that are switched on, as numbers. v: 16 a mask (LOCAL_KEYS order, already scaled by
 * 数量; 曝光度 in stops, the rest -1..1). r: 8 a mask = [kind (0 no range, 1 亮度范围, 2 颜色范围;
 * below zero = the range upside down), 反相, a, b, c, red, green, blue]. det = which of 纹理, 锐化,
 * 减少杂色 some mask uses. Returns null when no mask is on.
 */
export function maskPlan(masks) {
  const list = (masks || []).filter((m) => m.on).slice(0, MAX_MASKS);
  if (!list.length) return null;
  const v = new Float32Array(MAX_MASKS * NV), r = new Float32Array(MAX_MASKS * NR);
  const det = [false, false, false];
  let base = false, any = false;
  list.forEach((m, i) => {
    const k = m.amount / 100, range = isRange(m.type) ? m : m.more.find((p) => isRange(p.type)), sign = range?.op === 'sub' ? -1 : 1, g = range?.g;
    LOCAL_KEYS.forEach((key, j) => { const x = (m.v[key] || 0) * k; v[i * NV + j] = j === 0 ? x : x / 100; if (x) any = true; });
    if (v[i * NV + 9]) base = true;
    for (let j = 0; j < 3; j++) if (v[i * NV + 11 + j]) det[j] = true;
    r[i * NR + 1] = m.invert ? 1 : 0;
    if (range?.type === 'lum') r.set([sign, m.invert ? 1 : 0, g.lo / 100, g.hi / 100, Math.max(0.004, g.soft / 200)], i * NR);
    if (range?.type === 'color') r.set([2 * sign, m.invert ? 1 : 0, 0.04 + g.tol / 200, 0, 0, g.rgb[0] / 255, g.rgb[1] / 255, g.rgb[2] / 255], i * NR);
  });
  return { n: list.length, list, v, r, base, any, det };
}

const toLin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const toSrgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const c01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** How far a colour (0..1) is inside a range mask; `r`, `at` = maskPlan().r and the mask's place in it. */
function rangeAlpha(r, at, cr, cg, cb) {
  const y = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
  if (Math.abs(r[at]) > 1.5) {
    const ty = 0.2126 * r[at + 5] + 0.7152 * r[at + 6] + 0.0722 * r[at + 7], h = r[at + 2] / 2;
    const dr = cr - y - r[at + 5] + ty, dg = cg - y - r[at + 6] + ty, db = cb - y - r[at + 7] + ty, dy = (y - ty) * 0.35;
    return 1 - smooth((Math.sqrt(dr * dr + dg * dg + db * db + dy * dy) - h) / h);
  }
  return smooth((y - r[at + 2] + r[at + 4]) / r[at + 4]) * (1 - smooth((y - r[at + 3]) / r[at + 4]));
}

/**
 * The sliders of the masks, summed for one pixel (p, 16 numbers), put on its colour c (0..1), in
 * place. lb = the brightness around it; d = the fine detail there, for 纹理, 锐化 and 减少杂色
 * ([three numbers], see core/lrextra.js localBands; without it those three do nothing).
 */
export function localAdjust(c, p, lb, d) {
  if (p[0] || p[6] || p[7]) { // 色温, 色调, 曝光度: in linear light
    const t = p[6], q = p[7], e = Math.pow(2, p[0]);
    let gr = (1 + 0.28 * t) * (1 + 0.06 * q), gg = 1 - 0.18 * q, gb = (1 - 0.28 * t) * (1 + 0.06 * q);
    const n = 0.2126 * gr + 0.7152 * gg + 0.0722 * gb;
    gr = gr / n * e; gg = gg / n * e; gb = gb / n * e;
    c[0] = toSrgb(c01(toLin(c[0]) * gr)); c[1] = toSrgb(c01(toLin(c[1]) * gg)); c[2] = toSrgb(c01(toLin(c[2]) * gb));
  }
  let y = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  if (p[2] || p[3]) { // 高光, 阴影
    const d = (1 - y) * (1 - y), k = Math.max(0, 1 + (p[3] > 0 ? 1.5 : 0.6) * p[3] * d * d + 0.22 * p[2] * y * y * y);
    c[0] = c01(c[0] * k); c[1] = c01(c[1] * k); c[2] = c01(c[2] * k);
  }
  if (p[4] || p[5]) for (let i = 0; i < 3; i++) { const x = c[i]; c[i] = c01(x + p[5] * 0.18 * (1 - x) * (1 - x) + p[4] * 0.12 * x * x); } // 白色色阶, 黑色色阶
  if (p[1]) { // 对比度
    const k = Math.max(0.1, 1 + 0.6 * p[1]);
    for (let i = 0; i < 3; i++) { const x = c[i]; c[i] = x < 0.5 ? 0.5 * Math.pow(2 * x, k) : 1 - 0.5 * Math.pow(2 * (1 - x), k); }
  }
  y = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  if (p[8]) { const k = Math.max(0, 1 + p[8]); c[0] = y + (c[0] - y) * k; c[1] = y + (c[1] - y) * k; c[2] = y + (c[2] - y) * k; } // 饱和度
  if (p[9]) { const d = p[9] * 0.9 * (y - lb) * 4 * y * (1 - y); c[0] += d; c[1] += d; c[2] += d; } // 清晰度: away from the brightness around
  if (p[10]) { // 去朦胧
    const v = p[10];
    if (v > 0) { const a = 0.1 * v; for (let i = 0; i < 3; i++) c[i] = (c[i] - a) / (1 - a); } else for (let i = 0; i < 3; i++) c[i] += -v * 0.25 * (1 - c[i]);
    for (let i = 0; i < 3; i++) c[i] = c01(c[i]);
    const y1 = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], y2 = c01(0.5 + (y1 - 0.5) * (1 + 0.35 * v)), sat = 1 + (v > 0 ? 0.3 : 0.4) * v;
    for (let i = 0; i < 3; i++) c[i] = y2 + (c[i] - y1) * sat;
  }
  if (d && (p[11] || p[12] || p[13])) { const k = 0.7 * p[11] * d[0] + 1.2 * p[12] * d[1] + p[13] * d[2]; c[0] += k; c[1] += k; c[2] += k; } // 纹理, 锐化, 减少杂色: more of the fine detail, or less
  c[0] = c01(c[0]); c[1] = c01(c[1]); c[2] = c01(c[2]);
}

/** The brightness of a picture, very small (64 × 64 at most): what 清晰度 compares a pixel with. */
function smallLuma(px, w, h) {
  const bw = Math.min(64, w), bh = Math.min(64, h), sum = new Float32Array(bw * bh), cnt = new Uint32Array(bw * bh);
  for (let y = 0, j = 0; y < h; y++) {
    const by = Math.min(bh - 1, Math.floor(y * bh / h)) * bw;
    for (let x = 0; x < w; x++, j += 4) { const i = by + Math.min(bw - 1, Math.floor(x * bw / w)); sum[i] += 0.2126 * px[j] + 0.7152 * px[j + 1] + 0.0722 * px[j + 2]; cnt[i]++; }
  }
  for (let i = 0; i < sum.length; i++) sum[i] /= 255 * (cnt[i] || 1);
  return { w: bw, h: bh, data: sum };
}
/** Read a small one-channel picture at a place given in fractions (0..1), smoothly, edges held. */
function sample(a, u, v, scale) {
  const fx = Math.min(a.w - 1, Math.max(0, u * a.w - 0.5)), fy = Math.min(a.h - 1, Math.max(0, v * a.h - 0.5));
  const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(a.w - 1, x0 + 1), y1 = Math.min(a.h - 1, y0 + 1), tx = fx - x0, ty = fy - y0, d = a.data;
  return ((d[y0 * a.w + x0] * (1 - tx) + d[y0 * a.w + x1] * tx) * (1 - ty) + (d[y1 * a.w + x0] * (1 - tx) + d[y1 * a.w + x1] * tx) * ty) * scale;
}

/**
 * Put the masks on RGBA pixels, in place: the step between the picture and the look.
 * @param {number[]} m where an output pixel is in the photo: [a, b, c, d, e, f] with
 *   u' = a·u + c·v + e, v' = b·u + d·v + f, everything in fractions (core/lrgeom.js cropMatrix)
 * @param rw, rh the photo's own size, in pixels
 * @param {(need:boolean[])=>{tex, sharp, noise}} [bandsOf] gives the fine detail of these pixels when
 *   a mask asks for 纹理, 锐化 or 减少杂色 (core/lrextra.js localBands); called before anything is changed
 * @param [wp] 几何 (core/lrwarp.js warpOf): m then leads to the straightened photo, and wp from there to the photo
 * @param [shape] 瘦脸, 大眼 (core/lrshape.js shapeOf): the masks move with the face
 */
export function applyMasks(px, w, h, masks, m, rw, rh, bandsOf, wp = null, shape = null) {
  const plan = maskPlan(masks);
  if (!plan || !plan.any) return px;
  const { n, v, r } = plan, alphas = plan.list.map((k) => maskAlpha(k, rw, rh)), base = plan.base ? smallLuma(px, w, h) : null;
  const ps = alphas.map((a) => (a.p ? { w: a.w, h: a.h, data: a.p } : null));
  const bands = bandsOf && plan.det.some(Boolean) ? bandsOf(plan.det) : null, d = bands ? [0, 0, 0] : null;
  const p = new Float32Array(NV), c = [0, 0, 0];
  for (let y = 0, j = 0; y < h; y++) {
    const fv = (y + 0.5) / h;
    for (let x = 0; x < w; x++, j += 4) {
      const fu = (x + 0.5) / w;
      let ur = m[0] * fu + m[2] * fv + m[4], vr = m[1] * fu + m[3] * fv + m[5];
      if (wp) [ur, vr] = warpPoint(wp, ur, vr);
      if (shape) [ur, vr] = shape.at(ur, vr);
      c[0] = px[j] / 255; c[1] = px[j + 1] / 255; c[2] = px[j + 2] / 255;
      let any = false;
      for (let i = 0; i < n; i++) {
        let a = alphas[i].data ? sample(alphas[i], ur, vr, 1 / 255) : 0;
        if (r[i * NR]) {
          let range = rangeAlpha(r, i * NR, c[0], c[1], c[2]);
          if (r[i * NR] < 0) range = 1 - range;
          a += (ps[i] ? sample(ps[i], ur, vr, 1 / 255) : 1) * range;
        }
        if (r[i * NR + 1] > 0.5) a = 1 - a;
        if (a <= 0) continue;
        if (!any) { p.fill(0); any = true; }
        for (let k = 0; k < NK; k++) p[k] += a * v[i * NV + k];
      }
      if (!any) continue;
      if (d) { const i = j >> 2; d[0] = bands.tex ? (bands.tex[i] - 128) / 1020 : 0; d[1] = bands.sharp ? (bands.sharp[i] - 128) / 510 : 0; d[2] = bands.noise ? (bands.noise[i] - 128) / 2040 : 0; }
      localAdjust(c, p, base ? sample(base, fu, fv, 1) : 0.5, d);
      px[j] = Math.round(c[0] * 255); px[j + 1] = Math.round(c[1] * 255); px[j + 2] = Math.round(c[2] * 255);
    }
  }
  return px;
}

const SHAPE_ID = new WeakMap();
let shapes = 0;
const shapeId = (g) => SHAPE_ID.get(g) || (SHAPE_ID.set(g, ++shapes), shapes);
/** Changes whenever one of the live view's four shape pictures (tile = 0..3, two masks each) has to be made again. */
export const maskTextureKey = (plan, tile, shape = null) => { const t = plan.list.slice(tile * 2, tile * 2 + 2).map((m) => (m.more.length ? `${shapeId(m.g)}+${shapeId(m.more)}` : isRange(m.type) ? 'r' : shapeId(m.g))).join(','); return t && shape ? `${t}@${shape.key}` : t; };
/** The shapes of two masks as one picture (RGBA, atlasSize): maskAlpha's data and p of the first in red and green, of the second in blue and alpha. With `shape` (core/lrshape.js), as the reshaped faces carry them. */
export function maskTexture(plan, tile, rw, rh, shape = null) {
  const { w, h } = atlasSize(rw, rh), out = new Uint8Array(w * h * 4);
  plan.list.slice(tile * 2, tile * 2 + 2).forEach((m, s) => {
    const a = maskAlpha(m, rw, rh), N = w * h;
    if (a.data) for (let k = 0; k < N; k++) out[k * 4 + s * 2] = a.data[k];
    if (a.p) for (let k = 0; k < N; k++) out[k * 4 + s * 2 + 1] = a.p[k];
    else if (plan.r[(tile * 2 + s) * NR]) for (let k = 0; k < N; k++) out[k * 4 + s * 2 + 1] = 255; // a range alone
  });
  if (shape) {
    const was = out.slice(), b = shape.box, fx = w / rw, fy = h / rh, pic = { w, h, data: null }, one = [0, 1, 2, 3].map((c) => ({ ...pic, data: was.filter((_, i) => i % 4 === c) }));
    for (let y = Math.max(0, Math.floor(b.y * fy)); y < Math.min(h, (b.y + b.ph) * fy); y++) for (let x = Math.max(0, Math.floor(b.x * fx)); x < Math.min(w, (b.x + b.pw) * fx); x++) {
      const [u, v] = shape.at((x + 0.5) / w, (y + 0.5) / h);
      for (let c = 0; c < 4; c++) out[(y * w + x) * 4 + c] = Math.round(sample(one[c], u, v, 1));
    }
  }
  return { w, h, data: out };
}

/**
 * The same thing for WebGL: lrMasks(c, uv, lb) goes between the picture and lrLook. After it,
 * mk_shown says how much of the mask u_mk_show (its place in the plan, or -1) covers this pixel.
 * Uniforms: u_mk_n, u_mk_show, u_mk_mx / u_mk_my (the rows of cropMatrix), u_mk_v[32], u_mk_r[16]
 * (maskPlan's v and r as vec4s), u_mk_a1 / u_mk_a2 (each two maskTexture pictures, one above the
 * other: tiles 0, 1 and 2, 3), u_mk_e (half a row of one such picture, so that reading one never
 * touches the other), u_mk_det (localBands as a picture: 纹理, 锐化, 减少杂色 in red, green, blue),
 * and 几何's u_wp_m / u_wp_k (core/lrwarp.js WARP_GLSL, which is part of this text).
 */
export const MASK_GLSL = `${WARP_GLSL}
uniform sampler2D u_mk_a1;
uniform sampler2D u_mk_a2;
uniform sampler2D u_mk_det;
uniform float u_mk_e;
uniform int u_mk_n;
uniform int u_mk_show;
uniform vec3 u_mk_mx;
uniform vec3 u_mk_my;
uniform vec4 u_mk_v[${MAX_MASKS * 4}];
uniform vec4 u_mk_r[${MAX_MASKS * 2}];
const vec3 MK_Y = vec3(0.2126, 0.7152, 0.0722);
float mk_shown = 0.0;
float mkStep(float t) { t = clamp(t, 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
vec3 mkLin(vec3 v) { return mix(v / 12.92, pow((v + 0.055) / 1.055, vec3(2.4)), step(0.04045, v)); }
vec3 mkSrgb(vec3 v) { return mix(v * 12.92, 1.055 * pow(v, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, v)); }
vec3 mkLocal(vec3 c, vec4 pa, vec4 pb, vec4 pc, vec4 pd, float lb, vec2 uv) {
  if (pa.x != 0.0 || pb.z != 0.0 || pb.w != 0.0) {
    float t = pb.z, q = pb.w;
    vec3 g = vec3((1.0 + 0.28 * t) * (1.0 + 0.06 * q), 1.0 - 0.18 * q, (1.0 - 0.28 * t) * (1.0 + 0.06 * q));
    g = g / dot(g, MK_Y) * exp2(pa.x);
    c = mkSrgb(clamp(mkLin(c) * g, 0.0, 1.0));
  }
  float y = dot(c, MK_Y);
  if (pa.z != 0.0 || pa.w != 0.0) {
    float d = (1.0 - y) * (1.0 - y);
    c = clamp(c * max(0.0, 1.0 + (pa.w > 0.0 ? 1.5 : 0.6) * pa.w * d * d + 0.22 * pa.z * y * y * y), 0.0, 1.0);
  }
  if (pb.x != 0.0 || pb.y != 0.0) c = clamp(c + pb.y * 0.18 * (1.0 - c) * (1.0 - c) + pb.x * 0.12 * c * c, 0.0, 1.0);
  if (pa.y != 0.0) {
    float k = max(0.1, 1.0 + 0.6 * pa.y);
    c = mix(0.5 * pow(2.0 * c, vec3(k)), 1.0 - 0.5 * pow(2.0 * (1.0 - c), vec3(k)), step(0.5, c));
  }
  y = dot(c, MK_Y);
  if (pc.x != 0.0) c = y + (c - y) * max(0.0, 1.0 + pc.x);
  if (pc.y != 0.0) c += pc.y * 0.9 * (y - lb) * 4.0 * y * (1.0 - y);
  if (pc.z != 0.0) {
    float v = pc.z;
    if (v > 0.0) { float a = 0.1 * v; c = (c - a) / (1.0 - a); } else c += -v * 0.25 * (1.0 - c);
    c = clamp(c, 0.0, 1.0);
    float y1 = dot(c, MK_Y), y2 = clamp(0.5 + (y1 - 0.5) * (1.0 + 0.35 * v), 0.0, 1.0);
    c = y2 + (c - y1) * (1.0 + (v > 0.0 ? 0.3 : 0.4) * v);
  }
  if (pc.w != 0.0 || pd.x != 0.0 || pd.y != 0.0) {
    vec3 d = (texture2D(u_mk_det, uv).rgb - 128.0 / 255.0) * vec3(0.25, 0.5, 0.125);
    c += 0.7 * pc.w * d.x + 1.2 * pd.x * d.y + pd.y * d.z;
  }
  return clamp(c, 0.0, 1.0);
}
vec3 lrMasks(vec3 c, vec2 uv, float lb) {
  if (u_mk_n < 1) return c;
  vec2 q = wpPoint(vec2(dot(u_mk_mx, vec3(uv, 1.0)), dot(u_mk_my, vec3(uv, 1.0))));
  float qy = clamp(q.y, u_mk_e, 1.0 - u_mk_e) * 0.5;
  vec4 t0 = texture2D(u_mk_a1, vec2(q.x, qy)), t1 = texture2D(u_mk_a1, vec2(q.x, qy + 0.5));
  vec4 t2 = texture2D(u_mk_a2, vec2(q.x, qy)), t3 = texture2D(u_mk_a2, vec2(q.x, qy + 0.5));
  float aq[8];
  float ap[8];
  aq[0] = t0.r; ap[0] = t0.g; aq[1] = t0.b; ap[1] = t0.a; aq[2] = t1.r; ap[2] = t1.g; aq[3] = t1.b; ap[3] = t1.a;
  aq[4] = t2.r; ap[4] = t2.g; aq[5] = t2.b; ap[5] = t2.a; aq[6] = t3.r; ap[6] = t3.g; aq[7] = t3.b; ap[7] = t3.a;
  float y = dot(c, MK_Y);
  vec4 pa = vec4(0.0), pb = vec4(0.0), pc = vec4(0.0), pd = vec4(0.0);
  for (int i = 0; i < ${MAX_MASKS}; i++) {
    if (i >= u_mk_n) break;
    vec4 r0 = u_mk_r[i * 2], r1 = u_mk_r[i * 2 + 1];
    float a = aq[i], kind = abs(r0.x);
    if (kind > 0.5) {
      float range;
      if (kind > 1.5) {
        float ty = dot(r1.yzw, MK_Y), h = r0.z / 2.0;
        vec3 d = c - y - r1.yzw + ty;
        range = 1.0 - mkStep((sqrt(dot(d, d) + (y - ty) * (y - ty) * 0.1225) - h) / h);
      } else range = mkStep((y - r0.z + r1.x) / r1.x) * (1.0 - mkStep((y - r0.w) / r1.x));
      if (r0.x < 0.0) range = 1.0 - range;
      a += ap[i] * range;
    }
    if (r0.y > 0.5) a = 1.0 - a;
    if (i == u_mk_show) mk_shown = a;
    pa += a * u_mk_v[i * 4]; pb += a * u_mk_v[i * 4 + 1]; pc += a * u_mk_v[i * 4 + 2]; pd += a * u_mk_v[i * 4 + 3];
  }
  if (pa == vec4(0.0) && pb == vec4(0.0) && pc == vec4(0.0) && pd == vec4(0.0)) return c;
  return mkLocal(c, pa, pb, pc, pd, lb, uv);
}`;

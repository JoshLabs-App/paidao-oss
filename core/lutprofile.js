// 拍到 core — colour tables ("LUTs") the user brings, used the way Lightroom uses them: as a profile.
//
// In Lightroom a LUT is not a filter of its own kind. It is a *profile* (配置文件): a named
// colour table that goes on after the sliders, at a strength (数量, 0–200%). A preset points at
// its profile by name (crs:Look). 拍到 keeps the same model: an edit's `look` = {name, amount}
// (core/lredit.js), and the tables 拍到 knows are kept here by that name. The engine's profile
// step (core/lrprofile.js profileOp) reads them, so the viewfinder, the photo, the video and the
// edit page all draw the same thing.
//
// Where the tables come from (.cube, .3dl, HaldCLUT pictures, Lightroom profile .xmp) is
// core/lut.js and core/xmp.js; where they are stored is the web layer (web/lutstore.js).

import { lutSampler, bakeLut3d, lutIsMono } from './lut.js';

/**
 * The most points per axis a kept table has. Lightroom's own profiles stop at 32; .cube files
 * of 33 are the usual size and are kept as they are; larger files are sampled down (the look
 * engine's own table is 33 too, so nothing finer would reach the picture).
 */
export const PROFILE_MAX_N = 33;

/**
 * @typedef {{id:string, name:string, n:number, data:Uint16Array, mono:boolean}} Profile
 *   data: n³ colours, 3 numbers each (0..65535), red changing fastest, then green, then blue
 */

const byId = new Map(), byName = new Map();
let version = 0;

/** Names are matched the way people read them: letter case and extra blanks do not count. */
export const profileKey = (name) => String(name ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Changes whenever a table is added or removed (compiled looks are cached against it). */
export const profilesVersion = () => version;
/** @returns {Profile|null} */
export const profileById = (id) => byId.get(id) || null;
/** The table an edit's or a preset's `look` names, or null when 拍到 does not have it. @returns {Profile|null} */
export const profileNamed = (name) => byName.get(profileKey(name)) || null;
/** Every table, in the order they were added. @returns {Profile[]} */
export const profileList = () => [...byId.values()];

/**
 * A name that no other table has: `want`, or `want 2`, `want 3` … (names are how edits find
 * their table, so two tables must not share one).
 * @param {string} want
 * @param {string} [id] the table the name is for (it may keep its own name)
 */
export function freeProfileName(want, id) {
  const base = String(want ?? '').replace(/\s+/g, ' ').trim().slice(0, 40) || '未命名 LUT';
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : `${base} ${i}`, held = byName.get(profileKey(name));
    if (!held || held.id === id) return name;
  }
}

/**
 * Keep a table. One with the same id is replaced. A table that takes a name another table
 * has takes the name over (callers that do not want that ask freeProfileName first).
 * @param {{id:string, name:string, n:number, data:Uint16Array, mono?:boolean}} p
 * @returns {Profile}
 */
export function addProfile(p) {
  const n = p?.n | 0;
  if (!p?.id || n < 2 || n > PROFILE_MAX_N || !(p.data instanceof Uint16Array) || p.data.length !== n * n * n * 3) throw new Error('not a profile table');
  drop(p.id);
  const entry = { id: String(p.id), name: String(p.name ?? '').replace(/\s+/g, ' ').trim() || '未命名 LUT', n, data: p.data, mono: !!p.mono };
  byId.set(entry.id, entry);
  byName.set(profileKey(entry.name), entry);
  version++;
  return entry;
}
function drop(id) {
  const old = byId.get(id);
  if (!old) return false;
  byId.delete(id);
  if (byName.get(profileKey(old.name)) === old) byName.delete(profileKey(old.name));
  return true;
}
/** Forget a table. Edits that name it are drawn without it from then on. */
export function removeProfile(id) {
  if (!drop(id)) return false;
  version++;
  return true;
}

const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0); // (also turns NaN into 0)

/**
 * A LUT as read from a file (core/lut.js) as a table to keep: on the 0..1 grid, 3D, at most
 * PROFILE_MAX_N points per axis.
 * @param {import('./lut.js').Lut} lut
 * @returns {{n:number, data:Uint16Array, mono:boolean}}
 */
export function profileTable(lut) {
  const unit = lut.min.every((v) => v === 0) && lut.max.every((v) => v === 1);
  const n = lut.kind === '3d' ? Math.min(lut.size, PROFILE_MAX_N) : PROFILE_MAX_N;
  let src = lut;
  if (lut.kind !== '3d' || lut.size !== n || !unit) {
    const s = lutSampler(lut);
    src = bakeLut3d(n, (r, g, b, o) => s(r, g, b, o));
  }
  const data = new Uint16Array(n * n * n * 3);
  for (let i = 0; i < data.length; i++) data[i] = Math.round(clamp01(src.data[i]) * 65535);
  return { n, data, mono: lutIsMono(src) };
}

/** A kept table as a LUT again (for writing a .cube or a Lightroom profile). @returns {import('./lut.js').Lut} */
export function profileLut(p) {
  const data = new Float32Array(p.data.length);
  for (let i = 0; i < data.length; i++) data[i] = p.data[i] / 65535;
  return { kind: '3d', size: p.n, data, min: [0, 0, 0], max: [1, 1, 1], title: p.name };
}

/** The same table gives the same id, so a file imported twice is kept once. @param {string} [more] what else belongs to it (the sliders a profile has beside its table) */
export function profileId(n, data, more = '') {
  let a = 0x811c9dc5 ^ n, b = 0x9e3779b9 ^ n;
  for (let i = 0; i < data.length; i++) {
    a = Math.imul(a ^ data[i], 0x01000193);
    b = Math.imul((b ^ data[i]) + i, 0x85ebca6b); b ^= b >>> 15;
  }
  for (let i = 0; i < more.length; i++) { a = Math.imul(a ^ more.charCodeAt(i), 0x01000193); b = Math.imul(b ^ a, 0x85ebca6b); b ^= b >>> 15; }
  return `lut-${(a >>> 0).toString(16).padStart(8, '0')}${(b >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Read a table at any colour (0..1). Tetrahedral interpolation: the six tetrahedra that share
 * the cube's grey diagonal, which is what film and video tools use for 3D LUTs.
 * @param {Profile} p
 * @param {number[]} o receives [r, g, b], 0..1
 */
export function sampleProfile(p, r, g, b, o) {
  const n = p.n, n1 = n - 1, d = p.data;
  const x = clamp01(r) * n1, y = clamp01(g) * n1, z = clamp01(b) * n1;
  const x0 = Math.min(n1 - 1, Math.floor(x)), y0 = Math.min(n1 - 1, Math.floor(y)), z0 = Math.min(n1 - 1, Math.floor(z));
  const fx = x - x0, fy = y - y0, fz = z - z0;
  const i = ((z0 * n + y0) * n + x0) * 3, dx = 3, dy = n * 3, dz = n * n * 3;
  // the two corners between black (000) and white (111) of this cell, and the three weights in step order
  let p1, p2, f1, f2, f3;
  if (fx > fy) {
    if (fy > fz) { p1 = dx; p2 = dx + dy; f1 = fx; f2 = fy; f3 = fz; }
    else if (fx > fz) { p1 = dx; p2 = dx + dz; f1 = fx; f2 = fz; f3 = fy; }
    else { p1 = dz; p2 = dz + dx; f1 = fz; f2 = fx; f3 = fy; }
  } else if (fz > fy) { p1 = dz; p2 = dz + dy; f1 = fz; f2 = fy; f3 = fx; }
  else if (fz > fx) { p1 = dy; p2 = dy + dz; f1 = fy; f2 = fz; f3 = fx; }
  else { p1 = dy; p2 = dy + dx; f1 = fy; f2 = fx; f3 = fz; }
  const p3 = dx + dy + dz;
  for (let k = 0; k < 3; k++) {
    const c0 = d[i + k], c1 = d[i + p1 + k], c2 = d[i + p2 + k], c3 = d[i + p3 + k];
    o[k] = (c0 + f1 * (c1 - c0) + f2 * (c2 - c1) + f3 * (c3 - c2)) / 65535;
  }
  return o;
}

/**
 * A table worked out from any colour function (for working a profile's own curve into it, or for
 * saving an edit as a LUT): fn(r, g, b, out), all 0..1.
 * @param {(r:number, g:number, b:number, out:number[])=>void} fn
 * @returns {import('./lut.js').Lut} PROFILE_MAX_N points per axis
 */
export function lutOf(fn, title = '') {
  const lut = bakeLut3d(PROFILE_MAX_N, (r, g, b, o) => { fn(r, g, b, o); for (let k = 0; k < 3; k++) o[k] = clamp01(o[k]); });
  lut.title = title;
  return lut;
}

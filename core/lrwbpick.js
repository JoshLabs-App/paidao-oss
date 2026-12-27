// 拍到 core — 白平衡的吸管和「自动」: which 色温 / 色调 turn a colour grey.
// Nothing here knows how white balance is drawn. It asks the renderer (core/lrextra.js) what a
// colour becomes at some 色温 / 色调 and walks to the pair that leaves it without a tint, so the
// answer stays right whichever way the engine draws white balance.

import { newEdit } from './lredit.js';
import { renderEdit } from './lrextra.js';

const LIMIT = 100, STEP = 8, ROUNDS = 5;
const toLin = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
const toSrgb = (x) => 255 * (x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);

/** How far from grey a colour is drawn at (色温, 色调): [log R/G, log B/G]. */
function tintAt(rgb, t, q, stats) {
  const px = new Uint8ClampedArray([rgb[0], rgb[1], rgb[2], 255]);
  renderEdit(px, 1, 1, newEdit({ s: { IncrementalTemperature: t, IncrementalTint: q } }), { stats });
  const g = Math.max(1, px[1]);
  return [Math.log(Math.max(1, px[0]) / g), Math.log(Math.max(1, px[2]) / g)];
}

/**
 * 吸管: the 色温 and 色调 that draw this colour grey.
 * @param {number[]} rgb the colour under the finger before the edit, 0..255
 * @param {{q:Float32Array}} [stats] lookStats of the photo, as the live view has them
 * @returns {{IncrementalTemperature:number, IncrementalTint:number}|null} null where there is nothing to go by (black, or burnt out)
 */
export function wbToNeutral(rgb, stats) {
  const hi = Math.max(rgb[0], rgb[1], rgb[2]), lo = Math.min(rgb[0], rgb[1], rgb[2]);
  if (hi < 16 || lo > 250) return null;
  // a bright colour is worked out a little darker, so no channel hits the ceiling on the way
  const k = hi > 190 ? toLin(190) / toLin(hi) : 1, c = rgb.map((v) => Math.round(toSrgb(toLin(v) * k)));
  const clamp = (v) => Math.min(LIMIT, Math.max(-LIMIT, v));
  let t = 0, q = 0, f = tintAt(c, t, q, stats);
  for (let i = 0; i < ROUNDS && Math.hypot(f[0], f[1]) > 0.004; i++) {
    const st = t + STEP > LIMIT ? -STEP : STEP, sq = q + STEP > LIMIT ? -STEP : STEP;
    const ft = tintAt(c, t + st, q, stats), fq = tintAt(c, t, q + sq, stats);
    const a = (ft[0] - f[0]) / st, b = (fq[0] - f[0]) / sq, d = (ft[1] - f[1]) / st, e = (fq[1] - f[1]) / sq, det = a * e - b * d;
    if (Math.abs(det) < 1e-9) break;
    const nt = clamp(t - (f[0] * e - b * f[1]) / det), nq = clamp(q - (a * f[1] - f[0] * d) / det);
    if (Math.abs(nt - t) < 0.3 && Math.abs(nq - q) < 0.3) { t = nt; q = nq; break; }
    t = nt; q = nq; f = tintAt(c, t, q, stats);
  }
  const out = { IncrementalTemperature: Math.round(t), IncrementalTint: Math.round(q) };
  for (const key of Object.keys(out)) if (Object.is(out[key], -0)) out[key] = 0;
  return out;
}

/**
 * What in a picture was most likely grey. Two guesses are averaged: the pixels that are neither
 * dark, nor burnt out, nor strongly coloured (a grey wall, a road), and the brightest twentieth
 * of the picture (a white shirt, a cloud). With neither, the average of the whole picture.
 * @param {ArrayLike<number>} px RGBA pixels of the unedited picture (a small copy is enough)
 * @returns {number[]|null} [r, g, b] 0..255, a mid grey with the picture's tint
 */
export function neutralOf(px) {
  const hist = new Uint32Array(256);
  let total = 0;
  const usable = (j) => Math.max(px[j], px[j + 1], px[j + 2]) >= 24 && Math.min(px[j], px[j + 1], px[j + 2]) <= 245;
  const lumaOf = (j) => Math.round(0.2126 * px[j] + 0.7152 * px[j + 1] + 0.0722 * px[j + 2]);
  for (let j = 0; j < px.length; j += 4) if (usable(j)) { hist[lumaOf(j)]++; total++; }
  if (!total) return null;
  let cut = 255, above = 0;
  while (cut > 0 && above < total * 0.05) above += hist[cut--];
  const grey = [0, 0, 0, 0], bright = [0, 0, 0, 0], all = [0, 0, 0, 0];
  const add = (s, j) => { s[0] += toLin(px[j]); s[1] += toLin(px[j + 1]); s[2] += toLin(px[j + 2]); s[3]++; };
  for (let j = 0; j < px.length; j += 4) {
    if (!usable(j)) continue;
    const hi = Math.max(px[j], px[j + 1], px[j + 2]), lo = Math.min(px[j], px[j + 1], px[j + 2]);
    add(all, j);
    if (lumaOf(j) > cut) add(bright, j);
    if (hi >= 60 && (hi - lo) / hi <= 0.28) add(grey, j);
  }
  const tint = (s) => [Math.log((s[0] + 1e-6) / (s[1] + 1e-6)), Math.log((s[2] + 1e-6) / (s[1] + 1e-6))];
  const guesses = [grey[3] >= total * 0.03 ? tint(grey) : null, bright[3] ? tint(bright) : null].filter(Boolean);
  if (!guesses.length) guesses.push(tint(all));
  const r = Math.exp(guesses.reduce((n, g) => n + g[0], 0) / guesses.length), b = Math.exp(guesses.reduce((n, g) => n + g[1], 0) / guesses.length);
  const k = 0.2 / Math.max(r, 1, b); // a mid grey, no channel near the ceiling
  return [r * k, k, b * k].map((v) => Math.round(toSrgb(v)));
}

/**
 * 白平衡「自动」: take most of the picture's overall tint away. Lightroom's own is a trained model;
 * this is plain arithmetic that moves 色温 and 色调 the same way.
 * @returns {{IncrementalTemperature:number, IncrementalTint:number}|null}
 */
export function autoWb(px, stats) {
  const grey = neutralOf(px), wb = grey && wbToNeutral(grey, stats);
  if (!wb) return null;
  const part = (v) => { const x = Math.round(v * 0.8); return Object.is(x, -0) ? 0 : x; }; // not all the way: a sunset keeps some of its warmth
  return { IncrementalTemperature: part(wb.IncrementalTemperature), IncrementalTint: part(wb.IncrementalTint) };
}

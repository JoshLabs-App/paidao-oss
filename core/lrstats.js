// 拍到 core — how bright a picture is, as numbers the Lightroom engine can read.
// Lightroom's Contrast, Highlights and Shadows do not treat every picture the same: they look at the
// spread of brightness in the whole picture first (measured, see docs/PRESET-CALIBRATION.md). This file
// boils a picture down to that spread: 129 brightness levels, from the darkest to the brightest part.

import { srgbToLin } from './lrspace.js';

/** The picture is shrunk to this many cells on its long side before it is read. */
export const STAT_SIDE = 96;
/** Brightness is kept as log2(linear luminance + STAT_EPS), so black is about -9 and white is 0. */
export const STAT_EPS = 0.002;
/** How many levels are kept: the darkest cell, the brightest, and 127 evenly spaced in between. */
export const STAT_NQ = 129;

/**
 * @param {Uint8ClampedArray|Uint8Array} px RGBA, sRGB
 * @param {number} w
 * @param {number} h
 * @returns {{q: Float32Array}} q[i] = brightness below which i/128 of the picture lies
 */
export function lookStats(px, w, h) {
  const k = Math.min(1, STAT_SIDE / Math.max(w, h));
  const tw = Math.max(1, Math.round(w * k)), th = Math.max(1, Math.round(h * k)), n = tw * th;
  const acc = new Float64Array(n * 3), cnt = new Uint32Array(n);
  for (let y = 0; y < h; y++) {
    const row = Math.min(th - 1, Math.floor(y * th / h)) * tw;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, j = row + Math.min(tw - 1, Math.floor(x * tw / w));
      acc[j * 3] += px[i]; acc[j * 3 + 1] += px[i + 1]; acc[j * 3 + 2] += px[i + 2]; cnt[j]++;
    }
  }
  const v = new Float32Array(n);
  for (let j = 0; j < n; j++) {
    const c = Math.max(1, cnt[j]) * 255;
    const y = 0.2126 * srgbToLin(acc[j * 3] / c) + 0.7152 * srgbToLin(acc[j * 3 + 1] / c) + 0.0722 * srgbToLin(acc[j * 3 + 2] / c);
    v[j] = Math.log2(y + STAT_EPS);
  }
  v.sort();
  const q = new Float32Array(STAT_NQ);
  for (let i = 0; i < STAT_NQ; i++) {
    const f = (i / (STAT_NQ - 1)) * (n - 1), a = Math.floor(f), b = Math.min(n - 1, a + 1);
    q[i] = v[a] + (v[b] - v[a]) * (f - a);
  }
  return { q };
}

/** Average brightness (mean of the log levels). */
export function statMean(stats) {
  let s = 0;
  for (let i = 0; i < STAT_NQ; i++) s += stats.q[i] * (i === 0 || i === STAT_NQ - 1 ? 0.5 : 1);
  return s / (STAT_NQ - 1);
}

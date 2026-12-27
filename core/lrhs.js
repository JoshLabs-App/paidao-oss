// 拍到 core — Lightroom's Highlights and Shadows sliders.
// Measured on Lightroom itself (docs/PRESET-CALIBRATION.md): on one picture they act as one grey curve, and the
// curve follows the brightness spread of that picture (core/lrstats.js) - the same -90 pulls a sunset down far more
// than a foggy street. The change in log light is proportional to each slider, and the two together do less than
// the two alone:   change(x) = h * A(x) + s * B(x) + g(h, s) * C(x),   h = -Highlights / 100,  s = Shadows / 100,
// g about the smaller of h and s. Highlights above 0 and Shadows below 0 have their own curves (P, M) and just add.
// Dehaze and Clarity get the same treatment for the part of them that is one curve per picture (D, K above 0;
// d, k below 0).
// All these curves are the outputs of a few small networks that read the same ten numbers and are averaged
// (HS_NET in lrtables.js, trained by scripts/lrcal/fit_hs.py on Lightroom's exports). Few inputs and an average
// of several networks on purpose: the curve has to hold on photos the training never saw, and must not jump when
// the picture changes a little.

import { HS_NET, TONE_NODES } from './lrtables.js';
import { STAT_EPS, STAT_NQ } from './lrstats.js';
import { srgbToLin, linToSrgb } from './lrspace.js';

/** Share of the picture darker than brightness x (0..1). q = the picture's 129 levels, made strictly rising. */
function shareBelow(q, x) {
  const n = STAT_NQ;
  if (x <= q[0]) return 0;
  if (x >= q[n - 1]) return 1;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (q[m] <= x) lo = m; else hi = m; }
  return (lo + (x - q[lo]) / (q[hi] - q[lo])) / (n - 1);
}

/** What a network sees of brightness x: x itself, the share of the picture below it, how far it is from a few
 *  of the picture's own levels, and how crowded the spread is around it (over each width in N.dens).
 *  Same order as features() in scripts/lrcal/fit_hs.py. Returns how many numbers were written. */
function features(N, q, x, f) {
  const F = (v) => shareBelow(q, v);
  let j = 0;
  f[j++] = x; f[j++] = F(x);
  for (let i = 0; i < N.kq.length; i++) f[j++] = x - q[N.kq[i]];
  for (let i = 0; i < N.dens.length; i++) { const d = N.dens[i]; f[j++] = (F(x + d / 2) - F(x - d / 2)) / d; }
  return j;
}

/** The curves at one brightness: every network's outputs (one per letter of N.heads), averaged into out. */
function run(N, f, nf, out, a, b) {
  out.fill(0);
  for (const net of N.nets) {
    let cur = a, nxt = b, n = nf;
    for (let i = 0; i < n; i++) cur[i] = (f[i] - N.mu[i]) / N.sd[i];
    for (let l = 0; l < net.length; l++) {
      const W = net[l][0], bias = net[l][1], m = bias.length, last = l === net.length - 1;
      for (let o = 0; o < m; o++) {
        let z = bias[o];
        for (let i = 0; i < n; i++) z += W[o * n + i] * cur[i];
        nxt[o] = last ? z : Math.tanh(z);
      }
      const t = cur; cur = nxt; nxt = t; n = m;
    }
    for (let o = 0; o < out.length; o++) out[o] += cur[o] / N.nets.length;
  }
}

/** 65 output levels (for TONE_NODES) of a curve given as change in log light: sum of weight[letter] * curve. */
function rowFrom(N, stats, weight) {
  const q = new Float64Array(STAT_NQ);
  for (let i = 0; i < STAT_NQ; i++) q[i] = stats.q[i] + i * 1e-7;
  const heads = N.heads, w = new Float64Array(heads.length);
  for (let k = 0; k < heads.length; k++) w[k] = weight[heads[k]] || 0;
  const f = new Float64Array(32), out = new Float64Array(heads.length), a = new Float64Array(64), b = new Float64Array(64);
  const row = new Array(TONE_NODES.length);
  let last = 0;
  for (let i = 0; i < TONE_NODES.length; i++) {
    const x = Math.log2(srgbToLin(TONE_NODES[i] / 255) + STAT_EPS);
    run(N, f, features(N, q, x, f), out, a, b);
    let d = 0;
    for (let k = 0; k < w.length; k++) d += w[k] * out[k];
    const y = Math.pow(2, x + d) - STAT_EPS;
    last = Math.max(last, Math.min(255, linToSrgb(Math.max(0, y)) * 255));   // a curve never turns back
    row[i] = last;
  }
  return row;
}

/**
 * Grey response of Highlights and Shadows on one picture: 65 output levels for TONE_NODES, or null when neither is in use.
 * @param {number} H Highlights2012, -100..100
 * @param {number} S Shadows2012, -100..100
 * @param {{q: Float32Array}} stats lookStats of the picture
 * @param {object} [net] another table of the same shape as HS_NET (the fitting script checks a new one this way)
 */
export function hsRow(H, S, stats, net = HS_NET) {
  const h = Math.min(1, Math.max(-1, -H / 100)), s = Math.min(1, Math.max(-1, S / 100));
  if (!h && !s) return null;
  // both in use: they hold each other back by about the smaller of the two, a little more when the other is larger
  const m = Math.min(h, s), M = Math.max(h, s), g = m > 0 ? m * (1 + net.mutual[h > s ? 0 : 1] * (M - m) / M) : 0;
  return rowFrom(net, stats, { A: Math.max(0, h), P: Math.max(0, -h), B: Math.max(0, s), M: Math.max(0, -s), C: g });
}

/** How strong Dehaze / Clarity below 0 is at a share v (0..1) of -100: the measured points, joined by straight lines. */
function below(points, v) {
  const at = points[0], is = points[1];
  let i = 1;
  while (i < at.length - 1 && at[i] < v) i++;
  return is[i - 1] + (is[i] - is[i - 1]) * Math.min(1, (v - at[i - 1]) / (at[i] - at[i - 1]));
}

/**
 * Grey response of Dehaze and Clarity on one picture, or null when neither is in use. Only the part of the two
 * sliders that acts like one curve on the whole picture - above 0 about half of what Lightroom does; the rest is
 * local contrast. Below 0 the two are not proportional to the slider (HS_NET.down).
 * @param {number} dehaze Dehaze, -100..100
 * @param {number} clarity Clarity2012, -100..100
 * @param {{q: Float32Array}} stats lookStats of the picture
 * @param {object} [net] as for hsRow
 */
export function presenceRow(dehaze, clarity, stats, net = HS_NET) {
  const d = Math.min(1, Math.max(-1, dehaze / 100)), k = Math.min(1, Math.max(-1, clarity / 100));
  if (!d && !k) return null;
  return rowFrom(net, stats, { D: Math.max(0, d), d: d < 0 ? below(net.down.d, -d) : 0, K: Math.max(0, k), k: k < 0 ? below(net.down.k, -k) : 0 });
}

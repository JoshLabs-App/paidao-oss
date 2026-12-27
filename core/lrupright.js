// 拍到 core — Upright: working out from the lines in a picture how it must be tilted to stand straight.
//
// Walls, doors and window frames are upright in the world; in a photo taken looking up they lean
// towards one point far above the picture. Find the straight lines (findLines), find the point the
// near-upright ones aim at and the one the near-level ones aim at (vanish), and build the tilt that
// sends those points infinitely far away, so the lines come out parallel (uprightOf). 引导式 skips
// the looking: the lines are drawn by hand (uprightFromGuides).
//
// Places are counted as core/lrwarp.js counts them: from the middle of the photo, in half
// diagonals, x to the right and y down. The answer is the eight numbers an edit keeps in up.h.
// "Upright" means upright as the picture is looked at: after 裁剪's quarter turns, mirror and 拉直.

import { FOCAL, mul3, inv3, unbendPlace, uprightPlace } from './lrwarp.js';

const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const rad = (d) => d * Math.PI / 180;
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const apply = (m, p) => [m[0] * p[0] + m[1] * p[1] + m[2] * p[2], m[3] * p[0] + m[4] * p[1] + m[5] * p[2], m[6] * p[0] + m[7] * p[1] + m[8] * p[2]];
const MIN_FAR = 1.5;             // a meeting point nearer than this (the camera tipped some 40° up) is not taken for upright lines: left alone
const MAX_ROLL = Math.sin(rad(20)); // nor is a picture turned more than this (a line drawn by hand may ask for more)
const HAND_ROLL = Math.sin(rad(46));
const FIT = Math.sin(rad(1.5));  // how well a line must aim at a point to count for it
const NEAR = Math.tan(rad(32));  // lines within this of upright (or level) are taken for upright (level) ones

// ---------- finding the straight lines ----------
/**
 * The straight edges in a picture.
 * @param px RGBA pixels of a small copy of the photo (long side about 500), w × h
 * @returns {{x1:number, y1:number, x2:number, y2:number, len:number}[]} longest first, in half diagonals from the middle
 */
export function findLines(px, w, h) {
  const n = w * h, grey = new Float32Array(n), soft = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) grey[i] = 0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { // a little blur: noise and JPEG blocks are not lines
    const xa = Math.max(0, x - 1), xb = Math.min(w - 1, x + 1), ya = Math.max(0, y - 1), yb = Math.min(h - 1, y + 1);
    soft[y * w + x] = (4 * grey[y * w + x] + 2 * (grey[y * w + xa] + grey[y * w + xb] + grey[ya * w + x] + grey[yb * w + x]) + grey[ya * w + xa] + grey[ya * w + xb] + grey[yb * w + xa] + grey[yb * w + xb]) / 16;
  }
  const gx = new Float32Array(n), gy = new Float32Array(n), mag = new Float32Array(n);
  let sum = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    gx[i] = soft[i - w + 1] + 2 * soft[i + 1] + soft[i + w + 1] - soft[i - w - 1] - 2 * soft[i - 1] - soft[i + w - 1];
    gy[i] = soft[i + w - 1] + 2 * soft[i + w] + soft[i + w + 1] - soft[i - w - 1] - 2 * soft[i - w] - soft[i - w + 1];
    mag[i] = Math.hypot(gx[i], gy[i]); sum += mag[i];
  }
  const floor = Math.max(40, sum / n * 2.5), edges = [];
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) { // the ridge of each edge only: one pixel wide
    const i = y * w + x, m = mag[i];
    if (m < floor) continue;
    const ax = Math.abs(gx[i]), ay = Math.abs(gy[i]);
    const step = ax > 2.414 * ay ? 1 : ay > 2.414 * ax ? w : (gx[i] > 0) === (gy[i] > 0) ? w + 1 : w - 1;
    if (m >= mag[i - step] && m > mag[i + step]) edges.push(i);
  }
  const TB = 360, cx = w / 2, cy = h / 2, R = Math.hypot(w, h) / 2, RB = Math.ceil(2 * R) + 3, acc = new Uint16Array(TB * RB);
  const cosT = new Float32Array(TB), sinT = new Float32Array(TB), bin = new Int16Array(edges.length);
  for (let t = 0; t < TB; t++) { cosT[t] = Math.cos(t * Math.PI / TB); sinT[t] = Math.sin(t * Math.PI / TB); }
  edges.forEach((i, e) => { // every edge pixel votes for the lines that could pass through it across its own slope
    let a = Math.atan2(gy[i], gx[i]);
    if (a < 0) a += Math.PI;
    const t0 = Math.round(a / Math.PI * TB) % TB, x = i % w - cx, y = Math.floor(i / w) - cy;
    bin[e] = t0;
    for (let d = -2; d <= 2; d++) { const t = (t0 + d + TB) % TB; acc[t * RB + Math.round(x * cosT[t] + y * sinT[t] + R) + 1]++; }
  });
  const long = Math.max(w, h), least = Math.max(14, long * 0.07), peaks = [];
  for (let k = 0; k < acc.length; k++) if (acc[k] >= least) peaks.push(k);
  peaks.sort((a, b) => acc[b] - acc[a]);
  const taken = new Uint8Array(acc.length), used = new Uint8Array(edges.length), out = [];
  for (const k of peaks) {
    if (taken[k] || out.length >= 90) continue;
    const t = Math.floor(k / RB), r = k % RB;
    for (let dt = -5; dt <= 5; dt++) for (let dr = -4; dr <= 4; dr++) { const rr = r + dr; if (rr >= 0 && rr < RB) taken[((t + dt + TB) % TB) * RB + rr] = 1; }
    const c = cosT[t], s = sinT[t], rho = r - 1 - R, on = [];
    for (let e = 0; e < edges.length; e++) {
      if (used[e]) continue;
      const dt = Math.abs(bin[e] - t), i = edges[e], x = i % w - cx, y = Math.floor(i / w) - cy;
      if (Math.min(dt, TB - dt) > 24 || Math.abs(x * c + y * s - rho) > 1.6) continue;
      on.push([y * c - x * s, e]);
    }
    on.sort((a, b) => a[0] - b[0]);
    for (let a = 0; a < on.length;) { // cut where the edge stops for a while; keep the long pieces
      let b = a;
      while (b + 1 < on.length && on[b + 1][0] - on[b][0] <= 9) b++; // another line crossing is no stop
      const len = on[b][0] - on[a][0];
      if (len >= long * 0.09 && b - a + 1 >= len * 0.55) {
        let mx = 0, my = 0, sxx = 0, sxy = 0, syy = 0;
        const m = b - a + 1;
        for (let q = a; q <= b; q++) { const i = edges[on[q][1]]; mx += i % w; my += Math.floor(i / w); used[on[q][1]] = 1; }
        mx /= m; my /= m;
        for (let q = a; q <= b; q++) { const i = edges[on[q][1]], dx = i % w - mx, dy = Math.floor(i / w) - my; sxx += dx * dx; sxy += dx * dy; syy += dy * dy; }
        const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), ux = Math.cos(th), uy = Math.sin(th), half = len / 2; // the line that fits these pixels best
        out.push({ x1: (mx - ux * half - cx) / R, y1: (my - uy * half - cy) / R, x2: (mx + ux * half - cx) / R, y2: (my + uy * half - cy) / R, len: len / R });
      }
      a = b + 1;
    }
  }
  return out.sort((a, b) => b.len - a.len);
}

// ---------- where lines meet ----------
const lineOf = (s) => {
  const l = cross([s.x1, s.y1, 1], [s.x2, s.y2, 1]), n = Math.hypot(l[0], l[1]) || 1, d = Math.hypot(s.x2 - s.x1, s.y2 - s.y1) || 1;
  return { l: l.map((v) => v / n), mx: (s.x1 + s.x2) / 2, my: (s.y1 + s.y2) / 2, dx: (s.x2 - s.x1) / d, dy: (s.y2 - s.y1) / d, len: s.len ?? d };
};
/** Does this line aim at the point v (x, y, z; z = 0: infinitely far that way)? */
function aimsAt(s, v) {
  const ex = v[0] - s.mx * v[2], ey = v[1] - s.my * v[2], n = Math.hypot(ex, ey);
  return n > 1e-9 && Math.abs(ex * s.dy - ey * s.dx) / n < FIT;
}
/** The point that fits a set of lines best: the direction the table Σ w·l·lᵀ squeezes most. */
function bestPoint(lines, start) {
  const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const s of lines) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) m[a * 3 + b] += s.len * s.l[a] * s.l[b];
  for (const d of [0, 4, 8]) m[d] += 1e-9;
  const inv = inv3(m);
  let v = start;
  for (let i = 0; i < 30; i++) { v = apply(inv, v); const n = Math.hypot(v[0], v[1], v[2]) || 1; v = v.map((x) => x / n); }
  return v;
}
/**
 * The point a family of lines aims at (the lines of one direction in the world).
 * @returns {{v:number[], weight:number, n:number}|null} v = (x, y, z); weight = the length of the lines that agree; n = how many
 */
export function vanish(segs) {
  const L = segs.map(lineOf);
  let best = null;
  for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
    const c = cross(L[i].l, L[j].l), n = Math.hypot(c[0], c[1], c[2]);
    if (n < 1e-9) continue;
    const v = c.map((x) => x / n);
    let weight = 0;
    for (const s of L) if (aimsAt(s, v)) weight += s.len;
    if (!best || weight > best.weight) best = { v, weight };
  }
  if (!best) return null;
  const agree = L.filter((s) => aimsAt(s, best.v)), v = agree.length > 2 ? bestPoint(agree, best.v) : best.v;
  return { v, weight: best.weight, n: agree.length };
}

// ---------- the tilt ----------
/**
 * Make the lines that aim at v upright: send v infinitely far away, turn it to straight up and down,
 * and give back the height the tilt took. null when v says the picture was not held anywhere near upright.
 * @param strength 1 = all the way; less leaves a little of the lean (自动)
 */
function standUp(v, strength = 1, roll = MAX_ROLL) {
  const far = Math.abs(v[2]) <= 1e-7 * Math.hypot(v[0], v[1]);
  let ux = v[0], uy = v[1], P = I3, stretch = 1;
  if (!far) {
    const px = v[0] / v[2], py = v[1] / v[2], r = Math.hypot(px, py);
    if (r < MIN_FAR) return null;
    ux = px; uy = py;
    const t = strength / r;
    P = [1, 0, 0, 0, 1, 0, -px / r * t, -py / r * t, 1];
    stretch = Math.sqrt(1 + (FOCAL * t) ** 2);
  }
  const d = Math.hypot(ux, uy) || 1;
  ux /= d; uy /= d;
  if (uy < 0) { ux = -ux; uy = -uy; }
  if (Math.abs(ux) > roll) return null;
  return mul3([1, 0, 0, 0, stretch, 0, 0, 0, 1], mul3([uy, -ux, 0, ux, uy, 0, 0, 0, 1], P));
}
/**
 * Make the lines that aim at v level.
 * @param keep true: what is already upright stays upright (the picture is pushed sideways, not turned)
 */
function layFlat(v, strength = 1, keep = false, roll = MAX_ROLL) {
  const far = Math.abs(v[2]) <= 1e-7 * Math.hypot(v[0], v[1]);
  let ux = v[0], uy = v[1], P = I3, stretch = 1;
  if (!far) {
    const px = v[0] / v[2], py = v[1] / v[2], r = Math.hypot(px, py);
    if (r < MIN_FAR || (keep && Math.abs(px) < MIN_FAR)) return null;
    ux = px; uy = py;
    const t = strength / (keep ? Math.abs(px) : r);
    P = keep ? [1, 0, 0, 0, 1, 0, -Math.sign(px) * t, 0, 1] : [1, 0, 0, 0, 1, 0, -px / r * t, -py / r * t, 1];
    stretch = Math.sqrt(1 + (FOCAL * t) ** 2);
  }
  const d = Math.hypot(ux, uy) || 1;
  ux /= d; uy /= d;
  if (ux < 0) { ux = -ux; uy = -uy; }
  if (Math.abs(uy) > roll) return null;
  const level = keep ? [1, 0, 0, -uy / ux, 1, 0, 0, 0, 1] : [ux, uy, 0, -uy, ux, 0, 0, 0, 1];
  return mul3([stretch, 0, 0, 0, 1, 0, 0, 0, 1], mul3(level, P));
}
const eight = (m) => (m ? m.slice(0, 8).map((x) => x / m[8]) : null);
const upright = (s) => Math.abs(s.x2 - s.x1) <= NEAR * Math.abs(s.y2 - s.y1);
const level = (s) => Math.abs(s.y2 - s.y1) <= NEAR * Math.abs(s.x2 - s.x1);
const sure = (p, least) => (p && p.n >= 2 && p.weight >= least ? p : null);

// ---------- the picture as it is looked at ----------
const QUARTERS = [I3, [0, -1, 0, 1, 0, 0, 0, 0, 1], [-1, 0, 0, 0, -1, 0, 0, 0, 1], [0, 1, 0, -1, 0, 0, 0, 0, 1]];
/** From the photo to the picture as 裁剪 shows it (core/lrgeom.js: mirror, quarter turns clockwise, 拉直), about the middle. */
function seenMatrix(crop) {
  if (!crop) return I3;
  const t = -rad(Number(crop.angle) || 0), c = Math.cos(t), s = Math.sin(t);
  const q = mul3([c, -s, 0, s, c, 0, 0, 0, 1], QUARTERS[(Number(crop.rot) || 0) & 3]);
  return crop.flipH ? mul3(q, [-1, 0, 0, 0, 1, 0, 0, 0, 1]) : q;
}
const seenLine = (q, a, b) => { const p = apply(q, [a[0], a[1], 1]), r = apply(q, [b[0], b[1], 1]); return { x1: p[0], y1: p[1], x2: r[0], y2: r[1] }; };
/** A tilt worked out on the picture as it is looked at, as the photo's own eight numbers. */
const inPhoto = (q, m) => (m ? eight(mul3(inv3(q), mul3(m, q))) : null);

/**
 * Upright for a picture, from its lines.
 * @param lines findLines' answer
 * @param {'auto'|'level'|'vertical'|'full'} mode 水平: only turned until level; 垂直: upright lines made
 *   upright; 完全: level lines made level as well; 自动: like 垂直, a little short of all the way, or 水平 when there is nothing upright
 * @param {{crop?:object, s?:object}} [look] the edit's 裁剪 (how the picture is looked at) and settings (扭曲度)
 * @returns {number[]|null} eight numbers for edit.up.h, or null when the picture has no lines to go by
 */
export function uprightOf(lines, mode, { crop = null, s = null } = {}) {
  const q = seenMatrix(crop), segs = lines.map((l) => ({ ...seenLine(q, unbendPlace(s, l.x1, l.y1), unbendPlace(s, l.x2, l.y2)), len: l.len }));
  const V = sure(vanish(segs.filter(upright)), 0.45), H = sure(vanish(segs.filter(level)), 0.45);
  if (mode === 'level' || (mode === 'auto' && !V)) // which way is up in the middle of the picture
    return inPhoto(q, V ? standUp([V.v[0], V.v[1], 0]) : H ? layFlat([H.v[0], H.v[1], 0]) : null);
  if (!V) return null;
  let m = standUp(V.v, mode === 'auto' ? 0.8 : 1);
  if (m && mode === 'full' && H) { const side = layFlat(apply(m, H.v), 1, true); if (side) m = mul3(side, m); }
  return inPhoto(q, m);
}
/**
 * 引导式: the tilt that makes hand-drawn lines upright and level. One line of a kind turns the
 * picture; two of a kind also take out the lean (they are made parallel).
 * @param guides each [x1, y1, x2, y2] in fractions of the photo of w × h (as an edit keeps them in up.lines)
 * @param {{crop?:object, s?:object}} [look] as for uprightOf
 * @returns {number[]|null} eight numbers; the eight of "no tilt" without guides; null when the guides ask for more than a photo can give
 */
export function uprightFromGuides(guides, w, h, { crop = null, s = null } = {}) {
  const q = seenMatrix(crop);
  const segs = guides.map(([x1, y1, x2, y2]) => seenLine(q, uprightPlace(s, w, h, x1, y1), uprightPlace(s, w, h, x2, y2))).filter((g) => Math.hypot(g.x2 - g.x1, g.y2 - g.y1) > 1e-4);
  const meet = (list) => {
    if (!list.length) return null;
    const L = list.map(lineOf);
    if (L.length === 1) return [L[0].dx, L[0].dy, 0];
    const c = L.length === 2 ? cross(L[0].l, L[1].l) : bestPoint(L, cross(L[0].l, L[1].l)), n = Math.hypot(c[0], c[1], c[2]);
    return n < 1e-9 ? [L[0].dx, L[0].dy, 0] : c.map((x) => x / n);
  };
  const v = meet(segs.filter((g) => Math.abs(g.y2 - g.y1) >= Math.abs(g.x2 - g.x1))), hz = meet(segs.filter((g) => Math.abs(g.y2 - g.y1) < Math.abs(g.x2 - g.x1)));
  if (!v && !hz) return eight(I3);
  let m = v ? standUp(v, 1, HAND_ROLL) : layFlat(hz, 1, false, HAND_ROLL);
  if (m && v && hz) { const side = layFlat(apply(m, hz), 1, true, HAND_ROLL); if (!side) return null; m = mul3(side, m); }
  return inPhoto(q, m);
}

// 拍到 core — 移除 (修复 / 仿制): cover a spot with a piece of the same photo taken from beside it.
//
// A spot is a circle on the photo, or a stroke (a path with the circle's radius as its half
// width: a wire, a scratch), and a second shape of the same size, the source. 仿制 copies the
// source over the spot as it is. 修复 copies its texture and bends its colour and brightness
// to what surrounds the spot, so a patch of bright sky can mend a darker stretch of sky.
// Like a mask, a spot belongs to the photo: positions are fractions of the picture as shot, the
// radius is a fraction of its longer side. Spots are put on in order, before anything else, so a
// later spot may copy from a place an earlier one has mended.
// No model is involved: this is the ordinary healing brush, not Lightroom's generative remove.

export const MAX_SPOTS = 60;
export const MAX_PATH = 120; // the points of a stroke
export const HEAL_MODES = [{ id: 'heal', name: '修复' }, { id: 'clone', name: '仿制' }];
const S = (key, name, min, max, def) => ({ key, name, min, max, step: 1, digits: 0, def });
/** The sliders of a spot. 大小 is shown as 1..100 and kept as a share of the photo's long side. */
export const SPOT_SLIDERS = [S('size', '大小', 1, 100, 20), S('feather', '羽化', 0, 100, 50), S('opacity', '不透明度', 1, 100, 100)];
const R_MIN = 0.004, R_MAX = 0.15;
export const sizeToRadius = (size) => R_MIN + (R_MAX - R_MIN) * Math.pow((size - 1) / 99, 1.6);
export const radiusToSize = (r) => Math.round(1 + 99 * Math.pow(Math.min(1, Math.max(0, (r - R_MIN) / (R_MAX - R_MIN))), 1 / 1.6));

const num = (v, d, lo, hi) => { const n = Number(v); return v === null || v === undefined || !Number.isFinite(n) ? d : Math.min(hi, Math.max(lo, n)); };
const r4 = (v) => Math.round(v * 1e4) / 1e4;
/** A stroke: steps away from the spot's own place (x, y), as fractions of the photo's width and height. Fewer than two different points is no stroke. */
function cleanPath(list) {
  const out = [];
  if (Array.isArray(list)) for (let i = 0; i + 1 < list.length && out.length < MAX_PATH * 2; i += 2) {
    const u = r4(num(list[i], 0, -1, 1)), v = r4(num(list[i + 1], 0, -1, 1));
    if (!out.length || u !== out.at(-2) || v !== out.at(-1)) out.push(u, v);
  }
  return out.length >= 4 ? Object.freeze(out) : null;
}
function cleanSpot(s, i) {
  if (Object.isFrozen(s)) return s;
  const path = cleanPath(s.path);
  return Object.freeze({
    id: String(s.id || `s${i + 1}`), x: r4(num(s.x, 0.5, 0, 1)), y: r4(num(s.y, 0.5, 0, 1)), sx: r4(num(s.sx, 0.6, 0, 1)), sy: r4(num(s.sy, 0.5, 0, 1)),
    r: r4(num(s.r, sizeToRadius(20), R_MIN, R_MAX)), feather: num(s.feather, 50, 0, 100), opacity: num(s.opacity, 100, 1, 100), mode: s.mode === 'clone' ? 'clone' : 'heal',
    ...(path ? { path } : {}),
  });
}
/** The spots of an edit, tidied. Clean spots are frozen and pass through untouched. */
export function cleanSpots(list) {
  if (!Array.isArray(list) || !list.length) return [];
  const seen = new Set();
  return list.filter((s) => s && typeof s === 'object').slice(0, MAX_SPOTS).map(cleanSpot).filter((s) => !seen.has(s.id) && seen.add(s.id));
}
export function newSpot(spots, o) {
  let n = spots.length + 1;
  while (spots.some((s) => s.id === `s${n}`)) n++;
  return cleanSpot({ ...o, id: `s${n}` }, n - 1);
}
export const spotWith = (spot, patch) => cleanSpot({ ...spot, ...patch }, 0);

const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const falloff = (d, f) => (f < 0.001 ? (d < 1 ? 1 : 0) : 1 - smooth((d - (1 - f)) / f));

// ---------- a path: one point (a circle's middle) or more (a stroke), as x, y pairs ----------
function pathDist(p, x, y) {
  if (p.length === 2) return Math.hypot(x - p[0], y - p[1]);
  let best = Infinity;
  for (let i = 0; i + 3 < p.length; i += 2) {
    const dx = p[i + 2] - p[i], dy = p[i + 3] - p[i + 1], qx = x - p[i], qy = y - p[i + 1], len2 = dx * dx + dy * dy;
    const t = len2 ? Math.min(1, Math.max(0, (qx * dx + qy * dy) / len2)) : 0, d = Math.hypot(qx - t * dx, qy - t * dy);
    if (d < best) best = d;
  }
  return best;
}
function pathLength(p) { let n = 0; for (let i = 0; i + 3 < p.length; i += 2) n += Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]); return n; }
/** Points round a path, all at the distance d from it and about `gap` apart: the rim of a stroke that wide. */
function around(p, d, gap) {
  const out = [];
  if (p.length === 2) {
    const K = Math.max(12, Math.round(2 * Math.PI * d / gap));
    for (let i = 0; i < K; i++) { const t = i / K * 2 * Math.PI; out.push(p[0] + Math.cos(t) * d, p[1] + Math.sin(t) * d); }
    return out;
  }
  const keep = (x, y) => { if (pathDist(p, x, y) >= d - 0.75) out.push(x, y); }; // not where the stroke folds back over itself
  const end = (x, y, from) => { const K = Math.max(3, Math.round(Math.PI * d / gap)); for (let i = 0; i <= K; i++) { const t = from + Math.PI * i / K; keep(x + Math.cos(t) * d, y + Math.sin(t) * d); } };
  for (let i = 0; i + 3 < p.length; i += 2) {
    const dx = p[i + 2] - p[i], dy = p[i + 3] - p[i + 1], len = Math.hypot(dx, dy);
    if (!len) continue;
    const ux = dx / len, uy = dy / len, K = Math.max(1, Math.round(len / gap));
    if (i === 0) end(p[0], p[1], Math.atan2(uy, ux) + Math.PI / 2); // the round end behind the first point
    for (let k = 0; k < K; k++) { const x = p[i] + dx * (k + 0.5) / K, y = p[i + 1] + dy * (k + 0.5) / K; keep(x - uy * d, y + ux * d); keep(x + uy * d, y - ux * d); }
    if (i + 4 >= p.length) end(p[i + 2], p[i + 3], Math.atan2(uy, ux) - Math.PI / 2); // and the one past the last
  }
  return out;
}

/**
 * Mend one spot. dst and src are two pieces of the photo of the same size, pw × ph RGBA: the spot
 * lies in dst and the source at the same place in src. dst is changed in place. Pixels with no
 * alpha lie outside the photo and are left alone.
 * @param {{R:number, pts:number[], feather:number, opacity:number, mode:string}} o R = the radius
 *   in pixels; pts = the spot's path in the piece's own pixels (one point = a circle)
 */
export function healPiece(dst, src, pw, ph, o) {
  const R = Math.max(0.5, o.R), f = o.feather / 100, op = o.opacity / 100, p = o.pts;
  const dist = new Float32Array(pw * ph).fill(Infinity); // how far each pixel is from the path, where that is under R
  const near = (ax, ay, bx, by) => {
    const lx = Math.max(0, Math.floor(Math.min(ax, bx) - R)), hx = Math.min(pw - 1, Math.ceil(Math.max(ax, bx) + R)), ly = Math.max(0, Math.floor(Math.min(ay, by) - R)), hy = Math.min(ph - 1, Math.ceil(Math.max(ay, by) + R));
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    for (let y = ly; y <= hy; y++) for (let x = lx; x <= hx; x++) {
      const qx = x - ax, qy = y - ay, t = len2 ? Math.min(1, Math.max(0, (qx * dx + qy * dy) / len2)) : 0, d = Math.hypot(qx - t * dx, qy - t * dy), i = y * pw + x;
      if (d < dist[i]) dist[i] = d;
    }
  };
  if (p.length === 2) near(p[0], p[1], p[0], p[1]);
  for (let i = 0; i + 3 < p.length; i += 2) near(p[i], p[i + 1], p[i + 2], p[i + 3]);
  // 修复: how far the spot's surroundings are from the source's, at points round the rim. Inside,
  // every pixel takes a blend of these, the nearer the stronger: a skin stretched over the hole.
  let grid = null, GX = 0, GY = 0, step = 1;
  if (o.mode !== 'clone') {
    const K = Math.max(12, Math.min(48, Math.round(R * 0.8))), q = Math.max(1, Math.round(R * 0.07)), rim = [];
    const at = around(p, R, Math.max(2 * Math.PI * R / K, (2 * pathLength(p) + 2 * Math.PI * R) / 120));
    for (let i = 0; i < at.length; i += 2) {
      const x = Math.round(at[i]), y = Math.round(at[i + 1]);
      let dr = 0, dg = 0, db = 0, cnt = 0;
      for (let yy = Math.max(0, y - q); yy <= Math.min(ph - 1, y + q); yy++) for (let xx = Math.max(0, x - q); xx <= Math.min(pw - 1, x + q); xx++) {
        const j = (yy * pw + xx) * 4;
        if (!dst[j + 3] || !src[j + 3]) continue;
        dr += dst[j] - src[j]; dg += dst[j + 1] - src[j + 1]; db += dst[j + 2] - src[j + 2]; cnt++;
      }
      if (cnt) rim.push(x, y, dr / cnt, dg / cnt, db / cnt);
    }
    if (rim.length) { // worked out on a coarse grid: the skin is smooth, the grid keeps big spots quick
      step = Math.max(1, Math.floor(R / 24), Math.ceil(Math.max(pw, ph) / 160)); GX = Math.ceil(pw / step) + 2; GY = Math.ceil(ph / step) + 2;
      grid = new Float32Array(GX * GY * 3);
      for (let gy = 0; gy < GY; gy++) for (let gx = 0; gx < GX; gx++) {
        const x = (gx - 1) * step, y = (gy - 1) * step;
        let ws = 0, a = 0, b = 0, d = 0;
        for (let i = 0; i < rim.length; i += 5) { const w = 1 / ((x - rim[i]) ** 2 + (y - rim[i + 1]) ** 2 + 1); ws += w; a += w * rim[i + 2]; b += w * rim[i + 3]; d += w * rim[i + 4]; }
        grid.set([a / ws, b / ws, d / ws], (gy * GX + gx) * 3);
      }
    }
  }
  for (let y = 0, i = 0; y < ph; y++) for (let x = 0; x < pw; x++, i++) {
    if (dist[i] === Infinity) continue;
    const a = falloff(dist[i] / R, f) * op, j = i * 4;
    if (a <= 0 || !src[j + 3] || !dst[j + 3]) continue;
    let o0 = 0, o1 = 0, o2 = 0;
    if (grid) {
      const fx = x / step + 1, fy = y / step + 1, x0 = Math.min(GX - 2, Math.max(0, Math.floor(fx))), y0 = Math.min(GY - 2, Math.max(0, Math.floor(fy)));
      const tx = fx - x0, ty = fy - y0, g = (y0 * GX + x0) * 3, w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
      o0 = grid[g] * w00 + grid[g + 3] * w10 + grid[g + GX * 3] * w01 + grid[g + GX * 3 + 3] * w11;
      o1 = grid[g + 1] * w00 + grid[g + 4] * w10 + grid[g + GX * 3 + 1] * w01 + grid[g + GX * 3 + 4] * w11;
      o2 = grid[g + 2] * w00 + grid[g + 5] * w10 + grid[g + GX * 3 + 2] * w01 + grid[g + GX * 3 + 5] * w11;
    }
    const v0 = dst[j] + (src[j] + o0 - dst[j]) * a, v1 = dst[j + 1] + (src[j + 1] + o1 - dst[j + 1]) * a, v2 = dst[j + 2] + (src[j + 2] + o2 - dst[j + 2]) * a;
    dst[j] = v0 < 0 ? 0 : v0 > 255 ? 255 : Math.round(v0); dst[j + 1] = v1 < 0 ? 0 : v1 > 255 ? 255 : Math.round(v1); dst[j + 2] = v2 < 0 ? 0 : v2 > 255 ? 255 : Math.round(v2);
  }
  return dst;
}
/** healPiece for a circle in the middle of two square pieces, n × n. */
export const healPatch = (dst, src, n, o) => healPiece(dst, src, n, n, { ...o, pts: [(n - 1) / 2, (n - 1) / 2] });

/** A piece of a picture: pw × ph RGBA with its corner at (x0, y0). Outside the picture = no alpha. */
export function cutPiece(px, w, h, x0, y0, pw, ph) {
  const out = new Uint8ClampedArray(pw * ph * 4);
  for (let y = 0; y < ph; y++) {
    const yy = y0 + y;
    if (yy < 0 || yy >= h) continue;
    const a = Math.max(0, -x0), b = Math.min(pw, w - x0);
    if (b > a) out.set(px.subarray((yy * w + x0 + a) * 4, (yy * w + x0 + b) * 4), (y * pw + a) * 4);
  }
  return out;
}
/** The square piece healPatch wants: side n, centred on (cx, cy) in pixels. */
export const cutPatch = (px, w, h, cx, cy, n) => cutPiece(px, w, h, Math.round(cx) - (n - 1) / 2, Math.round(cy) - (n - 1) / 2, n, n);
/** The side of the square piece a round spot needs, for a radius in pixels (always odd). */
export const patchSide = (R) => 2 * Math.ceil(R * 1.12 + 2) + 1;
const ONE = [0, 0];
/**
 * Where a spot's piece lies in a w × h photo: the rectangle that holds it (x0, y0, pw, ph; it may
 * stick out of the photo), its radius R and its path pts in the piece's own pixels, and how far
 * away the source's piece is (ox, oy).
 */
export function spotPiece(s, w, h) {
  const R = s.r * Math.max(w, h), pad = (patchSide(R) - 1) / 2, p = s.path || ONE, cx = s.x * w, cy = s.y * h, pts = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < p.length; i += 2) {
    const x = Math.round(cx + p[i] * w), y = Math.round(cy + p[i + 1] * h);
    pts.push(x, y);
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  x0 -= pad; y0 -= pad;
  for (let i = 0; i < pts.length; i += 2) { pts[i] -= x0; pts[i + 1] -= y0; }
  return { x0, y0, pw: x1 + pad - x0 + 1, ph: y1 + pad - y0 + 1, R, pts, ox: Math.round(s.sx * w) - Math.round(cx), oy: Math.round(s.sy * h) - Math.round(cy) };
}

/** Put every spot on a whole picture, in place (RGBA, w × h = the photo). The plain way; the editor works piece by piece on a canvas instead. */
export function applySpots(px, w, h, spots) {
  for (const s of spots || []) {
    const p = spotPiece(s, w, h), dst = cutPiece(px, w, h, p.x0, p.y0, p.pw, p.ph), src = cutPiece(px, w, h, p.x0 + p.ox, p.y0 + p.oy, p.pw, p.ph);
    healPiece(dst, src, p.pw, p.ph, { R: p.R, pts: p.pts, feather: s.feather, opacity: s.opacity, mode: s.mode });
    for (let y = 0; y < p.ph; y++) {
      const yy = p.y0 + y;
      if (yy < 0 || yy >= h) continue;
      const a = Math.max(0, -p.x0), b = Math.min(p.pw, w - p.x0);
      if (b > a) px.set(dst.subarray((y * p.pw + a) * 4, (y * p.pw + b) * 4), (yy * w + p.x0 + a) * 4);
    }
  }
  return px;
}

/**
 * Where to copy from, for a new spot at (x, y) with radius r (fractions) and, for a stroke, its
 * path: the place nearby whose surroundings look most like the spot's surroundings, and that does
 * not lie on the spot itself. Works on a small copy of the photo.
 * @param px RGBA pixels of the small copy, w × h  @returns {{sx:number, sy:number}}
 */
export function findSource(px, w, h, x, y, r, path = null) {
  const long = Math.max(w, h), R = r * long, cx = x * w, cy = y * h, p = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0, rel = path?.length >= 4 ? path : ONE; i < rel.length; i += 2) {
    const a = cx + rel[i] * w, b = cy + rel[i + 1] * h;
    p.push(a, b);
    if (a < x0) x0 = a; if (a > x1) x1 = a; if (b < y0) y0 = b; if (b > y1) y1 = b;
  }
  const at = (fx, fy) => { const xx = Math.round(fx), yy = Math.round(fy); return xx < 0 || yy < 0 || xx >= w || yy >= h ? -1 : (yy * w + xx) * 4; };
  const ring = [], len = pathLength(p), half = Math.max(x1 - x0, y1 - y0) / 2;
  for (const [k, cnt] of [[1.3, 20], [1.9, 12]]) {
    const pts = around(p, R * k, Math.max(2 * Math.PI * R * k / cnt, (2 * len + 2 * Math.PI * R * k) / 48));
    for (let i = 0; i < pts.length; i += 2) { const j = at(pts[i], pts[i + 1]); if (j >= 0) ring.push(pts[i], pts[i + 1], j); }
  }
  const onItself = (ox, oy) => { for (let i = 0; i < p.length; i += 2) if (pathDist(p, p[i] + ox, p[i + 1] + oy) < 1.9 * R) return true; return false; };
  const steps = [2.4, 3.3, 4.6, 6.5].map((k) => k * R);
  if (half > R) steps.push(2 * R + half * 0.6, 2 * R + half * 1.2, 2 * R + half * 2); // a long stroke may have to look further
  let best = null, bestScore = Infinity;
  for (const dist of steps) for (let i = 0; i < 16; i++) {
    const t = i / 16 * 2 * Math.PI, ox = Math.cos(t) * dist, oy = Math.sin(t) * dist;
    if (x0 + ox - R < 0 || y0 + oy - R < 0 || x1 + ox + R > w || y1 + oy + R > h) continue; // the whole source must lie in the photo
    if (p.length > 2 && onItself(ox, oy)) continue;
    let sum = 0, cnt = 0;
    for (let k = 0; k < ring.length; k += 3) {
      const j = at(ring[k] + ox, ring[k + 1] + oy);
      if (j < 0) continue;
      const a = ring[k + 2], dr = px[a] - px[j], dg = px[a + 1] - px[j + 1], db = px[a + 2] - px[j + 2];
      sum += dr * dr + dg * dg + db * db; cnt++;
    }
    if (cnt < ring.length / 6) continue; // (three numbers a ring point) fewer than half of them fell in the photo
    const score = sum / cnt * (1 + 0.04 * dist / R); // a little in favour of the nearer place
    if (score < bestScore) { bestScore = score; best = [ox, oy]; }
  }
  if (!best) { // no room around it: step towards the middle of the photo
    const dx = w / 2 - (x0 + x1) / 2, dy = h / 2 - (y0 + y1) / 2, d = Math.hypot(dx, dy) || 1, far = Math.max(2.4 * R, Math.min(d, 3 * R));
    best = [dx / d * far, dy / d * far];
  }
  const fit = (v) => Math.min(1, Math.max(0, v));
  return { sx: fit((cx + best[0]) / w), sy: fit((cy + best[1]) / h) };
}

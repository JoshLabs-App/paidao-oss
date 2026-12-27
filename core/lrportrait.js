// 拍到 core — 人像: gentle retouching of the faces in a photo (匀肤, 祛痘, 亮眼, 白牙, 黑眼圈).
// The two sliders that move pixels instead (瘦脸, 大眼) are kept here with the others and drawn by core/lrshape.js.
//
// A face is kept in the edit as a few outlines on the photo (fractions of the picture as shot),
// so once it has been found the retouching works without the model. For each face the photo is
// cut out once, at a size where the face is FACE_W pixels wide, and every slider gets a layer:
// what it would add to the picture at full strength (faceLayers). Moving a slider only weighs the
// layers again (mixLayers) and lays the sum over the picture (addDelta). A layer holds nothing
// finer than pores, so it can be stretched over a picture of any size: the pores, hairs and
// lashes underneath stay the photo's own, and the live view and the saved photo use the same sum.
// Order: after 移除, before everything that changes colour.

export const MAX_FACES = 8;
export const FACE_W = 420; // a face is worked on at most this many pixels wide
const S = (key, name, max = 100) => ({ key, name, min: 0, max, step: 1, digits: 0, def: 0 });
export const PORTRAIT_SLIDERS = [S('smooth', '匀肤'), S('spots', '祛痘'), S('circles', '去黑眼圈'), S('eyes', '亮眼'), S('teeth', '白牙')];
export const SKIN_KEYS = PORTRAIT_SLIDERS.map((s) => s.key);
/** 脸型: never part of 一键自然. */
export const SHAPE_SLIDERS = [S('slim', '瘦脸'), S('big', '大眼')];
export const PORTRAIT_KEYS = [...SKIN_KEYS, ...SHAPE_SLIDERS.map((s) => s.key)];
/** 整体强度: weighs all the sliders of a face together. */
export const PORTRAIT_AMOUNT = { ...S('amount', '整体强度'), def: 100 };
/** 一键自然. */
export const NATURAL = Object.freeze({ smooth: 45, spots: 90, circles: 45, eyes: 30, teeth: 40 });

// ---------- the outlines, from the 478 points of the face model ----------
export const RING = {
  oval: [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109],
  eyeR: [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246],
  eyeL: [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466],
  browR: [70, 63, 105, 66, 107, 55, 65, 52, 53, 46],
  browL: [300, 293, 334, 296, 336, 285, 295, 282, 283, 276],
  lips: [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185],
  mouth: [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191],
  nose: [60, 75, 20, 238, 79, 98, 97, 2, 326, 327, 290, 305, 250, 458, 309], // the nostrils (their hull is taken)
};
const REGIONS = Object.keys(RING);
const LID = 9; // the first nine points of an eye ring are its lower lid, corner to corner

const num = (v, d, lo, hi) => { const n = Number(v); return v === null || v === undefined || !Number.isFinite(n) ? d : Math.min(hi, Math.max(lo, n)); };
const r4 = (v) => Math.round(v * 1e4) / 1e4;

/** The outlines of a face. @param {{x:number, y:number}[]} points the model's points, as fractions of the photo */
export function faceShape(points) {
  const g = {};
  for (const k of REGIONS) g[k] = RING[k].flatMap((i) => [r4(points[i].x), r4(points[i].y)]);
  return g;
}
export function boundsOf(p) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}
/** Are these two shapes the same person's face? */
export function sameFace(a, b) {
  const p = boundsOf(a.oval), q = boundsOf(b.oval);
  return Math.abs(p.cx - q.cx) < 0.4 * Math.min(p.w, q.w) && Math.abs(p.cy - q.cy) < 0.4 * Math.min(p.h, q.h);
}

function cleanShape(g) {
  const out = {};
  for (const k of REGIONS) {
    if (!Array.isArray(g?.[k]) || g[k].length !== RING[k].length * 2) return null;
    out[k] = Object.freeze(g[k].map((v) => r4(num(v, 0, -1, 2))));
  }
  const b = boundsOf(out.oval);
  return b.w > 0 && b.h > 0 ? Object.freeze(out) : null;
}
function cleanFace(f) {
  if (Object.isFrozen(f)) return f;
  const g = Object.isFrozen(f.g) ? f.g : cleanShape(f.g), v = {};
  for (const k of PORTRAIT_KEYS) { const n = num(f.v?.[k], 0, 0, 100); if (n) v[k] = n; }
  return g && Object.keys(v).length ? Object.freeze({ g, v: Object.freeze(v), amount: num(f.amount, 100, 0, 100) }) : null;
}
/** The faces of an edit, tidied. A face nothing is done to is not kept. Clean faces pass through untouched. */
export function cleanPortrait(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((f) => f && typeof f === 'object').slice(0, MAX_FACES).map(cleanFace).filter(Boolean);
}

// ---------- pictures of one number a pixel ----------
/** Three box blurs, close to a Gaussian of this sigma. */
export function soften(src, w, h, sigma) {
  const r = Math.max(0, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
  if (!r) return src.slice();
  let a = src, b = new Float32Array(src.length), t = new Float32Array(src.length);
  const pass = (from, to, n, m, step, jump) => { // n lines of m pixels
    const k = 1 / (2 * r + 1);
    for (let i = 0; i < n; i++) {
      const o = i * jump, last = o + (m - 1) * step;
      let sum = from[o] * r;
      for (let j = 0; j < r; j++) sum += from[o + Math.min(m - 1, j) * step];
      for (let j = 0; j < m; j++) {
        sum += from[j + r < m ? o + (j + r) * step : last];
        to[o + j * step] = sum * k;
        sum -= from[j - r > 0 ? o + (j - r) * step : o];
      }
    }
  };
  for (let n = 0; n < 3; n++) { pass(a, t, h, w, 1, w); pass(t, b, w, h, w, 1); a = b; }
  return b;
}
/** Fill an outline [x, y, ...] (pixels) with 1. */
function fill(out, w, h, p) {
  const n = p.length / 2;
  for (let y = 0; y < h; y++) {
    const xs = [], yy = y + 0.5;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const y0 = p[j * 2 + 1], y1 = p[i * 2 + 1];
      if ((y0 <= yy) !== (y1 <= yy)) xs.push(p[j * 2] + (yy - y0) / (y1 - y0) * (p[i * 2] - p[j * 2]));
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) for (let x = Math.max(0, Math.ceil(xs[i] - 0.5)); x <= Math.min(w - 1, Math.floor(xs[i + 1] - 0.5)); x++) out[y * w + x] = 1;
  }
  return out;
}
function hull(p) {
  const pts = [];
  for (let i = 0; i < p.length; i += 2) pts.push([p[i], p[i + 1]]);
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list) => { const o = []; for (const q of list) { while (o.length > 1 && (o.at(-1)[0] - o.at(-2)[0]) * (q[1] - o.at(-2)[1]) <= (o.at(-1)[1] - o.at(-2)[1]) * (q[0] - o.at(-2)[0])) o.pop(); o.push(q); } o.pop(); return o; };
  return [...half(pts), ...half([...pts].reverse())].flat();
}
/** The same outline, larger or smaller about its middle by d pixels each way. */
function grow(p, d) {
  const b = boundsOf(p), fx = b.w ? (b.w + 2 * d) / b.w : 1, fy = b.h ? (b.h + 2 * d) / b.h : 1;
  return p.map((v, i) => (i % 2 ? b.cy + (v - b.cy) * fy : b.cx + (v - b.cx) * fx));
}
const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

// ---------- where a face is cut out ----------
/** The piece of a w × h photo a face is worked on: x, y, pw, ph in the photo's pixels, and its own size mw × mh. */
export function faceBox(g, w, h) {
  const b = boundsOf(g.oval), fw = Math.max(b.w * w, b.h * h * 0.6), pad = fw * 0.18;
  const x = Math.max(0, Math.floor(b.x0 * w - pad)), y = Math.max(0, Math.floor(b.y0 * h - pad));
  const pw = Math.max(1, Math.min(w, Math.ceil(b.x1 * w + pad)) - x), ph = Math.max(1, Math.min(h, Math.ceil(b.y1 * h + pad)) - y), q = Math.min(1, FACE_W / fw);
  return { x, y, pw, ph, mw: Math.max(1, Math.round(pw * q)), mh: Math.max(1, Math.round(ph * q)), F: fw * q };
}

/**
 * What each slider adds at full strength.
 * @param {Uint8ClampedArray} px the face's piece of the photo, box.mw × box.mh RGBA
 * @param {object} g the face's outlines  @param box faceBox(g, w, h)  @param {number} w @param {number} h the photo's size
 * @returns {{[key:string]:Float32Array}} three numbers (r, g, b) a pixel for each slider
 */
export function faceLayers(px, g, box, w, h) {
  const W = box.mw, H = box.mh, N = W * H, F = box.F;
  const at = (p) => p.map((v, i) => (i % 2 ? (v * h - box.y) * H / box.ph : (v * w - box.x) * W / box.pw));
  const P = Object.fromEntries(Object.entries(g).map(([k, p]) => [k, at(p)]));
  const area = (polys, feather) => { const m = new Float32Array(N); for (const p of polys) fill(m, W, H, p); return soften(m, W, H, feather); };
  const C = [0, 1, 2].map((c) => { const o = new Float32Array(N); for (let i = 0; i < N; i++) o[i] = px[i * 4 + c]; return o; });
  const A = C.map((c) => soften(c, W, H, 0.006 * F)); // everything but the pores
  const layer = () => new Float32Array(N * 3);

  // --- skin: inside the face, off the eyes, brows, lips and nostrils, and coloured like the cheeks
  const face = area([P.oval], 0.02 * F);
  const off = area([grow(P.eyeL, 0.022 * F), grow(P.eyeR, 0.022 * F), grow(P.browL, 0.02 * F), grow(P.browR, 0.02 * F), grow(P.lips, 0.015 * F), grow(hull(P.nose), 0.012 * F)], 0.012 * F);
  const soft = C.map((c) => soften(c, W, H, 0.022 * F)), tone = skinTone(soft, face, off);
  const skin = new Float32Array(N), bare = new Float32Array(N); // bare = the same place whatever its colour: a red spot is skin too
  if (tone) for (let i = 0; i < N; i++) {
    const inside = Math.max(0, face[i] * 2 - 1) * Math.max(0, 1 - 2 * off[i]);
    if (!inside) continue;
    bare[i] = inside;
    const r = soft[0][i], gg = soft[1][i], b = soft[2][i], s = r + gg + b + 1, y = luma(r, gg, b);
    const far = Math.hypot((r / s - tone.r) * 1, (gg / s - tone.g) * 1.4);
    skin[i] = inside * (1 - smooth(0.045, 0.09, far)) * smooth(0.28, 0.48, y / tone.y);
  }
  // blurs that only look at skin, so that brows and hair do not run into it
  const over = (list, mask, sigma) => { const m = soften(mask, W, H, sigma); return list.map((c) => { const t = new Float32Array(N); for (let i = 0; i < N; i++) t[i] = c[i] * mask[i]; const o = soften(t, W, H, sigma); for (let i = 0; i < N; i++) o[i] = m[i] > 0.02 ? o[i] / m[i] : c[i]; return o; }); };

  // --- 祛痘: small round places darker or redder than the skin around them.
  // A mole (very dark, and no redder than the skin) belongs to the face and stays.
  const spots = layer(), near = over(A, skin, 0.03 * F), round = soften(skin, W, H, 0.03 * F), hit = new Uint8Array(N), depth = new Float32Array(N), blush = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    if (bare[i] < 0.55 || round[i] < 0.4) continue; // a very red spot does not look like skin itself: what is round it has to
    const dr = A[0][i] - near[0][i], dg = A[1][i] - near[1][i], db = A[2][i] - near[2][i];
    const dark = -luma(dr, dg, db), red = dr - dg;
    if (dark + 0.8 * Math.max(0, red) > 0.045 * near[0][i]) { hit[i] = 1; depth[i] = dark / near[0][i]; blush[i] = red / near[0][i]; }
  }
  const spotMask = soften(roundSpots(hit, W, H, F, (q) => { let d = 0, r = 0; for (const i of q) { d = Math.max(d, depth[i]); r += blush[i] / q.length; } return d < 0.1 || r > 0.1 * d; }), W, H, 0.006 * F); // with a rim round each, where its colour fades out
  const clear = new Float32Array(N);
  for (let i = 0; i < N; i++) { spotMask[i] = Math.min(1, spotMask[i] * 1.8); clear[i] = skin[i] * (1 - spotMask[i]) + 1e-4 * skin[i]; }
  const patch = over(A, clear, 0.026 * F), base = A.map((c) => c.slice()); // base = the skin without its spots
  for (let i = 0; i < N; i++) {
    const m = spotMask[i] * bare[i];
    if (m > 0) for (let c = 0; c < 3; c++) { const d = (patch[c][i] - A[c][i]) * m; spots[i * 3 + c] = d + (A[c][i] - C[c][i]) * m * 0.85; base[c][i] += d; } // its own fine marks go as well
  }

  // --- 匀肤: take out the blotches between the pores and the shape of the face
  const even = layer(), wide = over(base, skin, 0.045 * F);
  for (let i = 0; i < N; i++) {
    if (skin[i] <= 0) continue;
    const dr = wide[0][i] - base[0][i], dg = wide[1][i] - base[1][i], db = wide[2][i] - base[2][i], dy = luma(dr, dg, db);
    const t = dy / 15, light = dy * Math.exp(-t * t), m = skin[i]; // big steps are the nose and the jaw, not blotches
    even[i * 3] = m * (0.85 * light + 0.8 * lim(dr - dy) + 0.3 * lim(A[0][i] - C[0][i]));
    even[i * 3 + 1] = m * (0.85 * light + 0.8 * lim(dg - dy) + 0.3 * lim(A[1][i] - C[1][i]));
    even[i * 3 + 2] = m * (0.85 * light + 0.8 * lim(db - dy) + 0.3 * lim(A[2][i] - C[2][i]));
  }

  // On a face turned far away the model may put the hidden eye on the temple: only an outline with something dark in it is an eye.
  const seen = [P.eyeL, P.eyeR].filter((p) => {
    const inside = fill(new Float32Array(N), W, H, p), ys = [];
    for (let i = 0; i < N; i++) if (inside[i]) ys.push(luma(A[0][i], A[1][i], A[2][i]));
    return tone && ys.length > 3 && ys.sort((a, b) => a - b)[Math.floor(ys.length * 0.15)] < 0.62 * tone.y;
  });

  // --- 去黑眼圈: the hollow under each eye, lifted towards the cheek below it
  const circles = layer(), low = over(A, skin, 0.016 * F);
  for (const eye of seen) {
    const lid = eye.slice(0, LID * 2), a = [lid[0], lid[1]], b = lid.slice(-2), len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 4) continue;
    let nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len; // down the face, away from the eye
    const mid = [(P.lips[0] + P.lips[20]) / 2, (P.lips[1] + P.lips[21]) / 2];
    if (nx * (mid[0] - a[0]) + ny * (mid[1] - a[1]) < 0) { nx = -nx; ny = -ny; }
    const shift = (d) => lid.map((v, i) => v + (i % 2 ? ny : nx) * d), back = (p) => { const o = []; for (let i = p.length - 2; i >= 0; i -= 2) o.push(p[i], p[i + 1]); return o; };
    const under = area([[...shift(0.02 * len), ...back(shift(0.5 * len))]], 0.09 * len), cheek = area([[...shift(0.62 * len), ...back(shift(1.0 * len))]], 1);
    const ref = [0, 0, 0]; let n = 0;
    for (let i = 0; i < N; i++) { const m = cheek[i] * skin[i]; if (m > 0.5) { n++; for (let c = 0; c < 3; c++) ref[c] += low[c][i]; } }
    if (n < 12) continue;
    for (let c = 0; c < 3; c++) ref[c] /= n;
    const ry = luma(...ref);
    for (let i = 0; i < N; i++) {
      const m = under[i] * skin[i];
      if (m <= 0.01) continue;
      const y = luma(low[0][i], low[1][i], low[2][i]), up = Math.min(38, Math.max(0, ry - y)) * 0.75;
      if (!up) continue;
      const k = (y + up) / Math.max(1, y), tint = 0.5 * smooth(0, 10, ry - y);
      for (let c = 0; c < 3; c++) { const lit = low[c][i] * k; circles[i * 3 + c] += m * (lit + (ref[c] * (y + up) / ry - lit) * tint - low[c][i]); }
    }
  }

  // --- 亮眼: more light in the iris and the white, a little less yellow and red in the white
  const eyes = layer(), inEye = area(seen, 0.006 * F);
  for (let i = 0; i < N; i++) {
    const m = inEye[i];
    if (m <= 0.01) continue;
    const r = C[0][i], gg = C[1][i], b = C[2][i], y = luma(r, gg, b), t = y / 255, k = 1 + 0.75 * smooth(0.06, 0.3, t) * (1 - t) ** 1.5; // lashes and the pupil stay dark
    const grey = 0.4 * smooth(0.3, 0.55, t);
    eyes[i * 3] = m * ((r + (y - r) * grey) * k - r); eyes[i * 3 + 1] = m * ((gg + (y - gg) * grey) * k - gg); eyes[i * 3 + 2] = m * ((b + (y - b) * grey) * k - b);
  }

  // --- 白牙: inside the open mouth, what is light and not red
  const teeth = layer(), mb = boundsOf(P.mouth);
  if (tone && mb.h > 0.02 * F) {
    const inMouth = area([grow(P.mouth, 0.004 * F)], 0.005 * F);
    for (let i = 0; i < N; i++) {
      const m = inMouth[i];
      if (m <= 0.01) continue;
      const r = A[0][i], gg = A[1][i], b = A[2][i], y = luma(r, gg, b);
      const tooth = m * smooth(0.5, 0.75, y / tone.y) * (1 - smooth(0.2, 0.32, (r - gg) / Math.max(1, r)));
      if (tooth <= 0) continue;
      const lift = 1 + 0.16 * (1 - y / 255), to = [y + (r - y) * 0.35, y + (gg - y) * 0.35, y + (b - y) * 0.3];
      for (let c = 0; c < 3; c++) teeth[i * 3 + c] = tooth * (to[c] * lift - A[c][i]);
    }
  }
  return { smooth: even, spots, circles, eyes, teeth };
}
const lim = (d) => d / (1 + Math.abs(d) / 24); // large steps count for less

/** The usual colour of this face's skin: the middle of the cheeks' and forehead's brightness and colour. */
function skinTone(soft, face, off) {
  const ys = [], rs = [], gs = [];
  for (let i = 0; i < face.length; i += 5) {
    if (face[i] < 0.95 || off[i] > 0.05) continue;
    const r = soft[0][i], g = soft[1][i], b = soft[2][i], s = r + g + b + 1;
    ys.push(luma(r, g, b)); rs.push(r / s); gs.push(g / s);
  }
  if (ys.length < 20) return null;
  const mid = (a, q = 0.5) => a.sort((x, y) => x - y)[Math.floor(a.length * q)];
  return { y: Math.max(8, mid(ys, 0.6)), r: mid(rs), g: mid(gs) };
}
/** Of the marked pixels, those in small round patches (a spot), not in lines (a wrinkle, a hair) or large areas (a shadow, a beard). */
function roundSpots(hit, w, h, F, wanted) {
  const out = new Float32Array(hit.length), seen = new Uint8Array(hit.length), most = (0.055 * F) ** 2, least = Math.max(3, (0.007 * F) ** 2), rim = Math.max(1, Math.round(0.014 * F));
  for (let s = 0; s < hit.length; s++) {
    if (!hit[s] || seen[s]) continue;
    const q = [s];
    let x0 = w, x1 = 0, y0 = h, y1 = 0;
    seen[s] = 1;
    for (let n = 0; n < q.length; n++) {
      const i = q[n], x = i % w, y = (i - x) / w;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy, j = yy * w + xx;
        if (xx >= 0 && yy >= 0 && xx < w && yy < h && hit[j] && !seen[j]) { seen[j] = 1; q.push(j); }
      }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (q.length < least || q.length > most || Math.max(bw, bh) > 2.4 * Math.min(bw, bh) || q.length < 0.42 * bw * bh || !wanted(q)) continue;
    for (const i of q) { const x = i % w, y = (i - x) / w; for (let dy = -rim; dy <= rim; dy++) for (let dx = -rim; dx <= rim; dx++) { const xx = x + dx, yy = y + dy; if (dx * dx + dy * dy <= rim * rim && xx >= 0 && yy >= 0 && xx < w && yy < h) out[yy * w + xx] = 1; } }
  }
  return out;
}

/** Does this face's skin change at all (or only its shape)? */
export const skinEdited = (face) => face.amount > 0 && SKIN_KEYS.some((k) => face.v[k]);
/** The layers of a face, weighed by its sliders: one sum to lay over the picture, or null for nothing. */
export function mixLayers(layers, face) {
  const a = face.amount / 100, on = SKIN_KEYS.filter((k) => face.v[k] && a > 0);
  if (!on.length) return null;
  const out = new Float32Array(layers.smooth.length);
  for (const k of on) { const L = layers[k], f = face.v[k] / 100 * a; for (let i = 0; i < out.length; i++) out[i] += L[i] * f; }
  return out;
}

/**
 * Lay a face's sum over a piece of the picture on screen (or of the finished one), in place.
 * @param px RGBA of the piece, pw × ph, whose corner is at (x0, y0) of the picture
 * @param {number[]} m from the picture's pixels to the photo's pixels (a, b, c, d, e, f)
 * @param {((x:number, y:number)=>number[])|null} [bend] 几何 (core/lrwarp.js): m then leads to the straightened photo, and bend from there to the photo
 */
export function addDelta(px, pw, ph, x0, y0, m, sum, box, bend = null) {
  const W = box.mw, H = box.mh, kx = W / box.pw, ky = H / box.ph;
  const ax = m[0] * kx, ay = m[1] * ky;
  for (let y = 0; y < ph; y++) {
    const X = x0 + 0.5, Y = y0 + y + 0.5;
    let u = (m[0] * X + m[2] * Y + m[4] - box.x) * kx - 0.5, v = (m[1] * X + m[3] * Y + m[5] - box.y) * ky - 0.5;
    for (let x = 0, j = y * pw * 4; x < pw; x++, j += 4, u += ax, v += ay) {
      if (bend) { const q = bend(m[0] * (X + x) + m[2] * Y + m[4], m[1] * (X + x) + m[3] * Y + m[5]); u = (q[0] - box.x) * kx - 0.5; v = (q[1] - box.y) * ky - 0.5; }
      if (!(u > 0 && v > 0 && u < W - 1 && v < H - 1)) continue;
      const iu = u | 0, iv = v | 0, fu = u - iu, fv = v - iv, i = (iv * W + iu) * 3, d = W * 3;
      const w3 = fu * fv, w1 = fu - w3, w2 = fv - w3, w0 = 1 - fu - w2, k = i + d;
      px[j] += sum[i] * w0 + sum[i + 3] * w1 + sum[k] * w2 + sum[k + 3] * w3; // Uint8ClampedArray rounds and clamps
      px[j + 1] += sum[i + 1] * w0 + sum[i + 4] * w1 + sum[k + 1] * w2 + sum[k + 4] * w3;
      px[j + 2] += sum[i + 2] * w0 + sum[i + 5] * w1 + sum[k + 2] * w2 + sum[k + 5] * w3;
    }
  }
  return px;
}
/**
 * The part of a w × h picture a face covers: whole pixels, or null when it lies outside. inv = from the photo's pixels to the picture's.
 * @param {((x:number, y:number)=>number[])|null} [unbend] 几何: from the photo to the straightened photo, which inv then takes to the picture
 */
export function coverOf(box, inv, w, h, unbend = null) {
  const xs = [], ys = [], n = unbend ? 8 : 1, pad = unbend ? 2 : 0; // a straightened box has curved sides: follow them
  for (let i = 0; i <= n; i++) for (const [fx, fy] of [[i / n, 0], [i / n, 1], [0, i / n], [1, i / n]]) {
    let x = box.x + fx * box.pw, y = box.y + fy * box.ph;
    if (unbend) [x, y] = unbend(x, y);
    xs.push(inv[0] * x + inv[2] * y + inv[4]); ys.push(inv[1] * x + inv[3] * y + inv[5]);
  }
  const x0 = Math.max(0, Math.floor(Math.min(...xs)) - pad), y0 = Math.max(0, Math.floor(Math.min(...ys)) - pad), x1 = Math.min(w, Math.ceil(Math.max(...xs)) + pad), y1 = Math.min(h, Math.ceil(Math.max(...ys)) + pad);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

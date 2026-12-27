// 拍到 core — the arithmetic of 裁剪: turn in quarter turns, flip, straighten, crop.
//
// The picture is first turned and flipped (rot quarter turns clockwise, after an optional mirror).
// That is the "turned picture"; every number below is measured on it:
//   cx, cy   centre of the crop, as a share of the turned picture's width and height
//   w, h     size of the crop, as a share of the turned picture's width and height
//   angle    拉直, degrees (-45..45): the crop box is turned by this much on the picture, so the
//            picture is seen turned the other way (+ = counter-clockwise; the 拉直 slider shows -angle)
// A point (u, v) of the output, counted in pixels from the crop's centre, shows the turned
// picture at  centre + R(angle) · (u, v).  The crop box never leaves the picture.

export const DEFAULT_CROP = Object.freeze({ cx: 0.5, cy: 0.5, w: 1, h: 1, angle: 0, rot: 0, flipH: false, aspect: 'original' });
/** 长宽比 choices. Upright shapes; swapAspect gives the lying-down one (4:5 ↔ 5:4). */
export const ASPECTS = [
  { id: 'original', name: '原始' }, { id: 'free', name: '自由' }, { id: '1:1', name: '1 × 1' },
  { id: '4:5', name: '4 × 5' }, { id: '3:4', name: '3 × 4' }, { id: '2:3', name: '2 × 3' }, { id: '9:16', name: '9 × 16' },
];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const rad = (deg) => deg * Math.PI / 180;
const EPS = 1e-6;

export function normCrop(c) {
  c = c || {};
  const n = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== undefined ? Number(v) : d);
  const r = (v) => Math.round(v * 1e7) / 1e7; // turning there and back gives the same numbers again
  return {
    cx: r(clamp(n(c.cx, 0.5), 0, 1)), cy: r(clamp(n(c.cy, 0.5), 0, 1)),
    w: r(clamp(n(c.w, 1), 0.02, 1)), h: r(clamp(n(c.h, 1), 0.02, 1)),
    angle: Math.round(clamp(n(c.angle, 0), -45, 45) * 100) / 100 || 0,
    rot: ((Math.round(n(c.rot, 0)) % 4) + 4) % 4,
    flipH: !!c.flipH,
    aspect: /^(original|free|\d+:\d+)$/.test(c.aspect || '') ? c.aspect : 'original',
  };
}
/** Has the picture been cropped, turned, flipped or straightened? (the chosen 长宽比 alone does not count) */
export function cropEdited(c) {
  const d = DEFAULT_CROP;
  return Math.abs(c.cx - d.cx) > EPS || Math.abs(c.cy - d.cy) > EPS || Math.abs(c.w - 1) > EPS || Math.abs(c.h - 1) > EPS
    || Math.abs(c.angle) > EPS || c.rot !== 0 || c.flipH;
}

/** Size of the turned picture. */
export const orientedSize = (crop, w, h) => (crop.rot % 2 ? { w: h, h: w } : { w, h });
/** The crop in pixels of the turned picture. */
export function cropPixels(crop, w, h) {
  const o = orientedSize(crop, w, h);
  return { ow: o.w, oh: o.h, W: crop.w * o.w, H: crop.h * o.h, cx: crop.cx * o.w, cy: crop.cy * o.h };
}
/** Whole-pixel size of the finished picture, long side at most maxLong. k = finished pixels per picture pixel. */
export function outputSize(crop, w, h, maxLong = Infinity) {
  const { W, H } = cropPixels(crop, w, h);
  const k = Math.min(1, maxLong / Math.max(W, H));
  return { w: Math.max(1, Math.round(W * k)), h: Math.max(1, Math.round(H * k)), k };
}

export const swapAspect = (id) => { const m = /^(\d+):(\d+)$/.exec(id || ''); return m ? `${m[2]}:${m[1]}` : id; };
/** width / height for a 长宽比, or null for 自由. */
export function aspectRatio(id, ow, oh) {
  if (id === 'free') return null;
  const m = /^(\d+):(\d+)$/.exec(id || '');
  return m ? m[1] / m[2] : ow / oh;
}

/** The biggest crop of a given shape that fits in the picture when straightened by `angle`. */
export function maxCropSize(ow, oh, ratio, angle = 0) {
  const c = Math.cos(rad(Math.abs(angle))), s = Math.sin(rad(Math.abs(angle)));
  const H = Math.min(ow / (ratio * c + s), oh / (ratio * s + c));
  return { W: ratio * H, H };
}
/** The upright box around the (turned) crop: how much room it needs in the picture. */
function box(W, H, angle) {
  const c = Math.cos(rad(Math.abs(angle))), s = Math.sin(rad(Math.abs(angle)));
  return { bw: W * c + H * s, bh: W * s + H * c };
}
export function cropInside(crop, w, h, slack = 0.01) {
  const p = cropPixels(crop, w, h), b = box(p.W, p.H, crop.angle);
  return p.cx - b.bw / 2 >= -slack && p.cx + b.bw / 2 <= p.ow + slack && p.cy - b.bh / 2 >= -slack && p.cy + b.bh / 2 <= p.oh + slack;
}
/** Shrink (keeping the shape) and move the crop until it lies inside the picture. */
export function fitCrop(crop, w, h) {
  const p = cropPixels(crop, w, h);
  let b = box(p.W, p.H, crop.angle);
  const k = Math.min(1, p.ow / b.bw, p.oh / b.bh);
  const W = p.W * k, H = p.H * k;
  b = box(W, H, crop.angle);
  return {
    ...crop, w: W / p.ow, h: H / p.oh,
    cx: clamp(p.cx, b.bw / 2, p.ow - b.bw / 2) / p.ow, cy: clamp(p.cy, b.bh / 2, p.oh - b.bh / 2) / p.oh,
  };
}
/** Is the crop as big as its shape allows at this angle? (then straightening keeps it as big as possible) */
export function isMaxCrop(crop, w, h) {
  const p = cropPixels(crop, w, h), m = maxCropSize(p.ow, p.oh, p.W / p.H, crop.angle);
  return p.H >= m.H * 0.995;
}

/** 拉直. A crop that filled the picture keeps filling it; a smaller one only shrinks if it has to. */
export function withAngle(crop, angle, w, h) {
  const next = { ...crop, angle: clamp(angle, -45, 45) };
  if (isMaxCrop(crop, w, h)) {
    const p = cropPixels(crop, w, h), m = maxCropSize(p.ow, p.oh, p.W / p.H, next.angle);
    next.w = m.W / p.ow; next.h = m.H / p.oh;
  }
  return fitCrop(next, w, h);
}
/** 长宽比: the biggest crop of that shape around the current centre. 自由 keeps the crop as it is. */
export function withAspect(crop, id, w, h) {
  const o = orientedSize(crop, w, h), r = aspectRatio(id, o.w, o.h);
  if (!r) return { ...crop, aspect: 'free' };
  const m = maxCropSize(o.w, o.h, r, crop.angle);
  return fitCrop({ ...crop, aspect: id, w: m.W / o.w, h: m.H / o.h }, w, h);
}
/** 旋转: a quarter turn, clockwise for dir > 0. */
export function rotate90(crop, dir = 1) {
  const cw = dir > 0;
  return {
    ...crop, rot: (crop.rot + (cw ? 1 : 3)) % 4,
    cx: cw ? 1 - crop.cy : crop.cy, cy: cw ? crop.cx : 1 - crop.cx,
    w: crop.h, h: crop.w, aspect: swapAspect(crop.aspect),
  };
}
/** 翻转 as seen on screen: 'h' mirrors left and right, 'v' top and bottom. */
export function flipCrop(crop, axis = 'h') {
  const hz = axis === 'h';
  return {
    ...crop, flipH: !crop.flipH, rot: ((hz ? 4 : 6) - crop.rot) % 4, angle: -crop.angle || 0,
    cx: hz ? 1 - crop.cx : crop.cx, cy: hz ? crop.cy : 1 - crop.cy,
  };
}

/** Screen movement (pixels) to movement on the turned picture; z = screen pixels per picture pixel. */
function toPicture(angle, sx, sy, z) {
  const c = Math.cos(rad(angle)), s = Math.sin(rad(angle));
  return [(c * sx - s * sy) / z, (s * sx + c * sy) / z];
}
/** Drag the picture under the crop box by (sx, sy) screen pixels. `from` = the crop when the drag began. */
export function panCrop(from, sx, sy, z, w, h) {
  const p = cropPixels(from, w, h), [dx, dy] = toPicture(from.angle, sx, sy, z), b = box(p.W, p.H, from.angle);
  return {
    ...from,
    cx: clamp(p.cx - dx, b.bw / 2, Math.max(b.bw / 2, p.ow - b.bw / 2)) / p.ow,
    cy: clamp(p.cy - dy, b.bh / 2, Math.max(b.bh / 2, p.oh - b.bh / 2)) / p.oh,
  };
}
/**
 * Drag a handle of the crop box. (hx, hy) says which one: -1 / 0 / 1 for left / middle / right
 * and top / middle / bottom. The opposite side stays where it is. With a fixed 长宽比 the shape
 * is kept (a corner follows whichever way the finger went further). Neither side gets shorter
 * than 6% of the picture's short side, and the box stops at the picture's edge.
 */
export function resizeCrop(from, hx, hy, sx, sy, z, w, h) {
  const p = cropPixels(from, w, h);
  const ratio = aspectRatio(from.aspect, p.ow, p.oh) && p.W / p.H;
  const min = Math.min(p.ow, p.oh) * 0.06;
  let W = Math.max(min, p.W + hx * sx / z), H = Math.max(min, p.H + hy * sy / z);
  if (ratio) {
    const byX = p.W + hx * sx / z, byY = (p.H + hy * sy / z) * ratio; // the width each direction asks for
    W = hx && hy ? (Math.abs(byX - p.W) >= Math.abs(byY - p.W) ? byX : byY) : hx ? byX : byY;
    W = Math.max(W, min, min * ratio);
    H = W / ratio;
  }
  // the centre moves half of what the dragged side moved, along the crop's own axes
  const at = (tw, th) => {
    const W1 = p.W + (W - p.W) * tw, H1 = p.H + (H - p.H) * th;
    const [dx, dy] = toPicture(from.angle, hx * (W1 - p.W) / 2 * z, hy * (H1 - p.H) / 2 * z, z);
    return { ...from, w: W1 / p.ow, h: H1 / p.oh, cx: (p.cx + dx) / p.ow, cy: (p.cy + dy) / p.oh };
  };
  if (cropInside(at(1, 1), w, h)) return at(1, 1);
  const far = (f) => { // as far towards the wanted size as still fits
    if (cropInside(f(1), w, h)) return 1;
    let lo = 0, hi = 1;
    for (let i = 0; i < 14; i++) { const t = (lo + hi) / 2; if (cropInside(f(t), w, h)) lo = t; else hi = t; }
    return lo;
  };
  if (ratio) { const t = far((t) => at(t, t)); return at(t, t); }
  const tw = far((t) => at(t, 0)), th = far((t) => at(tw, t)); // 自由: each side stops on its own
  return at(tw, th);
}

// ---------- from the photo to the finished picture, and back ----------
// A place is moved with six numbers [a, b, c, d, e, f], the way a canvas does it:
//   x' = a·x + c·y + e,   y' = b·x + d·y + f
const mul = (m, n) => [ // n first, then m
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const turn = (t) => { const c = Math.cos(t), s = Math.sin(t); return [c, s, -s, c, 0, 0]; };
const QUARTERS = [[1, 0, 0, 1, 0, 0], [0, 1, -1, 0, 0, 0], [-1, 0, 0, -1, 0, 0], [0, -1, 1, 0, 0, 0]];
export const applyAffine = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export function invertAffine(m) {
  const det = m[0] * m[3] - m[1] * m[2] || 1e-12;
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}
/**
 * Where the photo's pixels go in the finished picture (w × h = the photo's own size).
 * @returns {{m:number[], w:number, h:number, k:number}} m = the canvas matrix; w, h = the finished size; k = its scale
 */
export function cropTransform(crop, w, h, maxLong = Infinity) {
  const o = outputSize(crop, w, h, maxLong), p = cropPixels(crop, w, h);
  let m = mul([o.k, 0, 0, o.k, o.w / 2, o.h / 2], turn(-rad(crop.angle)));
  m = mul(m, [1, 0, 0, 1, p.ow / 2 - p.cx, p.oh / 2 - p.cy]);
  m = mul(m, QUARTERS[crop.rot]);
  if (crop.flipH) m = mul(m, [-1, 0, 0, 1, 0, 0]);
  return { m: mul(m, [1, 0, 0, 1, -w / 2, -h / 2]), w: o.w, h: o.h, k: o.k };
}
/** From a place in the finished picture to the place in the photo it shows, both as fractions (0..1). */
export function cropMatrix(crop, w, h, maxLong = Infinity) {
  const t = cropTransform(crop, w, h, maxLong), i = invertAffine(t.m);
  return [i[0] * t.w / w, i[1] * t.w / h, i[2] * t.h / w, i[3] * t.h / h, i[4] / w, i[5] / h];
}

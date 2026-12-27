// 拍到 core — 瘦脸 and 大眼: moving a face's outline a little.
//
// Both are one field over the photo: at(u, v) says which place of the photo is seen at (u, v)
// (fractions). It is nothing at all away from the face, has no steps, and never folds: a place is
// seen once. The live view and the saved photo move the picture's pixels with it (shiftGrid,
// reshape) after the skin has been retouched and 几何 and 裁剪 are done; whatever else lies on the
// photo by place (蒙版, the people of 模糊, a finger on the picture) asks the same field, so it stays on
// what it was put on.
// 瘦脸 draws the jaw and the lower cheeks towards the line from forehead to chin, each side by a
// part of its own width: a side turned away moves less. Eyes, nose, mouth and the tip of the chin
// keep their size. 大眼 is a weak lens over each eye, gone before it reaches the brow.
// The caps below are on purpose: past them it shows, and straight lines behind the face bend.
import { boundsOf } from './lrportrait.js';

export const SLIM = 0.13; // at 100 the jaw comes in by this part of the face's half width
export const EYE = 0.2;   // at 100 the middle of the eye is drawn 1 / (1 - EYE) as large
const EYE_REACH = 0.85;   // the lens ends this many eye widths from the middle of the eye
const OUT = 1.8;          // 瘦脸 ends this many half widths from the middle of the face
const LOW = 1.6;          // ... and this many times the way from the eyes to the chin
const ROWS = 32, TOP = -0.1;
const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

const IDS = new WeakMap();
let ids = 0;
const idOf = (g) => IDS.get(g) || (IDS.set(g, ++ids), ids);
const strength = (f, key) => (f.v[key] || 0) / 100 * f.amount / 100;

/** What 瘦脸 needs to know of a face, in the photo's pixels. */
function frameOf(g, w, h) {
  const o = g.oval, top = [o[0] * w, o[1] * h], chin = [o[36] * w, o[37] * h], e = [...g.eyeL, ...g.eyeR];
  const len = Math.hypot(chin[0] - top[0], chin[1] - top[1]);
  let ex = 0, ey = 0;
  for (let i = 0; i < e.length; i += 2) { ex += e[i] * w * 2 / e.length; ey += e[i + 1] * h * 2 / e.length; }
  const ax = (chin[0] - top[0]) / len, ay = (chin[1] - top[1]) / len; // down the middle of the face
  const eyes = (ex - top[0]) * ax + (ey - top[1]) * ay, D = len - eyes;
  if (!(len > 0 && D > 0.2 * len)) return null;
  // the outline as (t, s): t = 0 at the eyes and 1 at the chin, s = how far to the side
  const pts = [];
  for (let i = 0; i < o.length; i += 2) { const x = o[i] * w - top[0], y = o[i + 1] * h - top[1]; pts.push([(x * ax + y * ay - eyes) / D, y * ax - x * ay]); }
  const sides = [1, -1].map((dir) => { // half the width at ROWS + 1 heights from the eyes to the chin
    const row = new Float32Array(ROWS + 1);
    for (let r = 0; r <= ROWS; r++) for (let i = 0, j = pts.length - 1, t = r / ROWS; i < pts.length; j = i++) {
      const [t0, s0] = pts[j], [t1, s1] = pts[i];
      if ((t0 <= t) !== (t1 <= t)) row[r] = Math.max(row[r], dir * (s0 + (t - t0) / (t1 - t0) * (s1 - s0)));
    }
    return { row, wide: Math.max(...row) };
  });
  const mean = (sides[0].wide + sides[1].wide) / 2;
  if (!(mean > 0)) return null;
  for (const s of sides) { s.move = SLIM * Math.min(s.wide, 1.15 * mean); s.row = s.row.map((v) => Math.max(v, 0.5 * s.wide, 0.05 * mean)); } // at the chin the outline runs to nothing: stop at half
  return { x: top[0] + eyes * ax, y: top[1] + eyes * ay, ax, ay, D, sides, reach: OUT * Math.max(sides[0].wide, sides[1].wide, 0.05 * mean) };
}
/** The two eyes as [x, y, reach, weight] in the photo's pixels. The far eye of a turned face, which the model only guesses at, counts for less. */
function lensesOf(g, w, h) {
  const eyes = [g.eyeL, g.eyeR].map((p) => {
    const q = p.map((v, i) => v * (i % 2 ? h : w)), b = boundsOf(q); // points 0 and 8 are the corners
    return { x: b.cx, y: b.cy, len: Math.hypot(q[16] - q[0], q[17] - q[1]) };
  });
  const most = Math.max(eyes[0].len, eyes[1].len);
  return most > 0 ? eyes.map((e) => [e.x, e.y, EYE_REACH * e.len, smooth(0.35, 0.65, e.len / most)]).filter((e) => e[2] > 0 && e[3] > 0) : [];
}

/**
 * How the faces of an edit are reshaped on a photo of w × h, or null when none is.
 * @param {{g:object, v:object, amount:number}[]} faces edit.portrait (core/lrportrait.js cleanPortrait)
 * @returns {{key:string, at:(u:number,v:number)=>number[], back:(u:number,v:number)=>number[], box:{x:number,y:number,pw:number,ph:number}, face:number}|null}
 *   at = the place of the photo seen there; back = where a place of the photo is seen; box = everything
 *   that moves, in the photo's pixels; face = the width of the smallest face; key changes when the field does
 */
export function shapeOf(faces, w, h) {
  const parts = [], key = [], box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  let face = Infinity;
  const cover = (x, y) => { box.x0 = Math.min(box.x0, x); box.y0 = Math.min(box.y0, y); box.x1 = Math.max(box.x1, x); box.y1 = Math.max(box.y1, y); };
  for (const f of faces || []) {
    const slim = strength(f, 'slim'), big = strength(f, 'big');
    if (!slim && !big) continue;
    const F = slim ? frameOf(f.g, w, h) : null, lenses = big ? lensesOf(f.g, w, h) : [];
    if (F) for (const t of [TOP, LOW]) for (const s of [-1, 1]) cover(F.x + F.ax * t * F.D - F.ay * s * F.reach, F.y + F.ay * t * F.D + F.ax * s * F.reach);
    for (const [x, y, r] of lenses) { cover(x - r, y - r); cover(x + r, y + r); }
    parts.push({ F, slim, lenses, big });
    key.push(`${idOf(f.g)}:${slim}:${big}`);
    face = Math.min(face, boundsOf(f.g.oval).w * w);
  }
  if (!(box.x1 > box.x0)) return null;
  const at = (u, v) => {
    const x = u * w, y = v * h;
    if (!(x > box.x0 && x < box.x1 && y > box.y0 && y < box.y1)) return [u, v];
    let dx = 0, dy = 0;
    for (const { F, slim, lenses, big } of parts) {
      if (F) {
        const rx = x - F.x, ry = y - F.y, t = (rx * F.ax + ry * F.ay) / F.D, s = ry * F.ax - rx * F.ay;
        if (t > TOP && t < LOW) {
          const side = F.sides[s > 0 ? 0 : 1], r = Math.min(ROWS, Math.max(0, t * ROWS)), i = Math.min(ROWS - 1, r | 0), q = Math.abs(s) / (side.row[i] + (side.row[i + 1] - side.row[i]) * (r - i));
          if (q > 0.3 && q < OUT) {
            const d = Math.sign(s) * slim * side.move * (q < 1 ? smooth(0.3, 1, q) : 1 - smooth(1, OUT, q)) * smooth(TOP, 0.6, t) * (1 - smooth(1, LOW, t));
            dx -= F.ay * d; dy += F.ax * d; // look further out: what is there comes in
          }
        }
      }
      for (const [cx, cy, reach, weight] of lenses) {
        const ex = x - cx, ey = y - cy, q = (ex * ex + ey * ey) / (reach * reach);
        if (q < 1) { const k = EYE * big * weight * (1 - q) * (1 - q); dx -= ex * k; dy -= ey * k; }
      }
    }
    return dx || dy ? [u + dx / w, v + dy / h] : [u, v];
  };
  const back = (u, v) => { let p = [u, v]; for (let i = 0; i < 12; i++) { const q = at(p[0], p[1]); p = [u - (q[0] - p[0]), v - (q[1] - p[1])]; } return p; };
  return { key: key.join('|'), at, back, box: { x: box.x0, y: box.y0, pw: box.x1 - box.x0, ph: box.y1 - box.y0 }, face };
}

/**
 * The field on a coarse grid over a piece of the picture on screen (or of the finished one), in that picture's pixels.
 * @param {(x:number, y:number)=>number[]} toPhoto  @param {(u:number, v:number)=>number[]} toPicture between the picture's pixels and fractions of the photo
 * @param {{x:number, y:number, w:number, h:number}} on the piece  @param {number} step pixels between the grid's lines
 */
export function shiftGrid(shape, toPhoto, toPicture, on, step) {
  const gw = Math.ceil(on.w / step) + 1, gh = Math.ceil(on.h / step) + 1, d = new Float32Array(gw * gh * 2);
  for (let j = 0, i = 0; j < gh; j++) for (let k = 0; k < gw; k++, i += 2) {
    const X = on.x + k * step + 0.5, Y = on.y + j * step + 0.5, [u, v] = toPhoto(X, Y), q = shape.at(u, v);
    if (q[0] === u && q[1] === v) continue;
    const p = toPicture(q[0], q[1]);
    d[i] = p[0] - X; d[i + 1] = p[1] - Y;
  }
  return { gw, gh, step, d };
}
/**
 * Move a piece of the picture by a grid. Nothing is known past the piece's edge (a crop may run through
 * the face), so near it the field dies away instead of smearing the last row.
 * @param {Uint8ClampedArray} px RGBA, w × h  @param {boolean} [sharp] the finished photo: keeps the grain, slower
 * @returns {Uint8ClampedArray} the moved piece
 */
export function reshape(px, w, h, grid, sharp = false) {
  const out = px.slice(), { gw, step, d } = grid;
  let most = 0;
  for (const v of d) most = Math.max(most, Math.abs(v));
  if (most < 0.05) return out;
  const edge = 3 * most, W4 = w * 4, wx = new Float32Array(4), wy = new Float32Array(4);
  const cubic = (o, f) => { o[0] = f * (-0.5 + f * (1 - 0.5 * f)); o[1] = 1 + f * f * (1.5 * f - 2.5); o[2] = f * (0.5 + f * (2 - 1.5 * f)); o[3] = f * f * (0.5 * f - 0.5); };
  for (let y = 0; y < h; y++) {
    const gj = Math.floor(y / step), fy = y / step - gj, row = gj * gw * 2;
    for (let cell = 0; cell * step < w; cell++) {
      const a = row + cell * 2, c = a + gw * 2;
      if (!(d[a] || d[a + 1] || d[a + 2] || d[a + 3] || d[c] || d[c + 1] || d[c + 2] || d[c + 3])) continue;
      const lx = d[a] + (d[c] - d[a]) * fy, rx = d[a + 2] + (d[c + 2] - d[a + 2]) * fy, ly = d[a + 1] + (d[c + 1] - d[a + 1]) * fy, ry = d[a + 3] + (d[c + 3] - d[a + 3]) * fy;
      for (let x = cell * step, x1 = Math.min(w, x + step), n = 0; x < x1; x++, n++) {
        const fx = n / step;
        let mx = lx + (rx - lx) * fx, my = ly + (ry - ly) * fx;
        const near = Math.min(x, y, w - 1 - x, h - 1 - y);
        if (near < edge) { const k = smooth(0, edge, near); mx *= k; my *= k; }
        if (Math.abs(mx) < 0.02 && Math.abs(my) < 0.02) continue;
        const sx = Math.min(w - 1.001, Math.max(0, x + mx)), sy = Math.min(h - 1.001, Math.max(0, y + my)), ix = sx | 0, iy = sy | 0, tx = sx - ix, ty = sy - iy, o = y * W4 + x * 4, i = iy * W4 + ix * 4;
        if (sharp && ix > 0 && iy > 0 && ix < w - 2 && iy < h - 2) {
          cubic(wx, tx); cubic(wy, ty);
          for (let b = 0; b < 3; b++) {
            let sum = 0;
            for (let r = 0, p = i + b - W4 - 4; r < 4; r++, p += W4) sum += wy[r] * (wx[0] * px[p] + wx[1] * px[p + 4] + wx[2] * px[p + 8] + wx[3] * px[p + 12]);
            out[o + b] = sum;
          }
        } else {
          const w3 = tx * ty, w1 = tx - w3, w2 = ty - w3, w0 = 1 - tx - w2;
          for (let b = 0; b < 3; b++) out[o + b] = px[i + b] * w0 + px[i + b + 4] * w1 + px[i + b + W4] * w2 + px[i + b + W4 + 4] * w3;
        }
      }
    }
  }
  return out;
}

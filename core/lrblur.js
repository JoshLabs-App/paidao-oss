// 拍到 core — 模糊 (Lightroom's 镜头模糊, for photos of people): the background behind the people
// in a photo is thrown out of focus, as a wide lens would do it. Who is a person comes from the
// same finder as the 选择主体 mask (core/lrmask.js subjectShape). Nothing here knows how far away
// things really are, so a simple rule stands in for it: the people stay sharp; the ground at
// their feet is as far away as they are and is blurred only a little; the further above (or
// below) their feet something is in the photo, the more it is blurred. When the people are cut
// off by the bottom of the photo, no such ground is in sight and all the background is blurred alike.
//
// edit.blur = {amount 0..100, shape 'disc'|'soft', boost 0..100, g}; g = the people (subjectShape).
import { maskAlpha } from './lrmask.js';
import { cropMatrix } from './lrgeom.js';
import { warpOf, warpPoint } from './lrwarp.js';
import { shapeOf } from './lrshape.js';

export const BLUR_SHAPES = [{ id: 'disc', name: '圆形' }, { id: 'soft', name: '柔和' }];
export const BLUR_DEFAULTS = { amount: 50, shape: 'disc', boost: 0 };
const REACH = 0.02; // the blur's radius at 模糊量 100, as a part of the photo's diagonal
const SMALL = 8;    // the blur is worked out on a copy so small that its radius is this many pixels
const NEAR = 0.1;   // how much of the blur the ground right at the people's feet gets

const pct = (v, d) => (Number.isFinite(Number(v)) ? Math.min(100, Math.max(0, Math.round(Number(v)))) : d);
/** A blur as it is kept with an edit, or null when there is none (it needs the people's shape). */
export function cleanBlur(b) {
  const g = b?.g;
  if (!g || typeof g !== 'object' || !(g.w >= 1 && g.w <= 4096 && g.h >= 1 && g.h <= 4096) || typeof g.rle !== 'string') return null;
  return { amount: pct(b.amount, BLUR_DEFAULTS.amount), shape: BLUR_SHAPES.some((s) => s.id === b.shape) ? b.shape : 'disc', boost: pct(b.boost, 0), g: b.g };
}
const IDS = new WeakMap();
let ids = 0;
/** The text that changes whenever the blur draws something else ('' = no blur). */
export function blurKey(edit) {
  const b = edit?.blur;
  if (!b || !b.amount) return '';
  if (!IDS.has(b.g)) IDS.set(b.g, ++ids);
  return `${b.amount}|${b.shape}|${b.boost}|${IDS.get(b.g)}`;
}

const LIN = Float32Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
const toSrgb = (v) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);

const STAND = new WeakMap();
/** Where the people end at the bottom and how tall they are (parts of the photo's height); cut = they run out of the photo at the bottom. */
function standing(a) {
  if (STAND.has(a)) return STAND.get(a);
  let top = -1, bottom = -1;
  for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) if (a.data[y * a.w + x] > 127) { if (top < 0) top = y; bottom = y; break; }
  const st = top < 0 ? null : { feet: (bottom + 1) / a.h, tall: (bottom + 1 - top) / a.h, cut: (bottom + 1) / a.h > 0.985 };
  STAND.set(a, st);
  return st;
}

/** A disc laid over every pixel of a small picture with four numbers a pixel (sums, not averages: the fourth number is the weight). */
function disc(src, sw, sh, rs) {
  const out = new Float32Array(src.length), R = Math.floor(rs), row = (sw + 1) * 4, sums = new Float64Array(row * sh);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) for (let c = 0; c < 4; c++) sums[y * row + (x + 1) * 4 + c] = sums[y * row + x * 4 + c] + src[(y * sw + x) * 4 + c];
  for (let dy = -R; dy <= R; dy++) {
    const half = Math.floor(Math.sqrt(rs * rs - dy * dy) + 0.5);
    for (let y = Math.max(0, -dy); y < Math.min(sh, sh - dy); y++) {
      const from = (y + dy) * row;
      for (let x = 0; x < sw; x++) {
        const a = from + Math.max(0, x - half) * 4, b = from + Math.min(sw, x + half + 1) * 4, o = (y * sw + x) * 4;
        out[o] += sums[b] - sums[a]; out[o + 1] += sums[b + 1] - sums[a + 1]; out[o + 2] += sums[b + 2] - sums[a + 2]; out[o + 3] += sums[b + 3] - sums[a + 3];
      }
    }
  }
  return out;
}

/**
 * 模糊, in place on RGBA pixels that are already straightened and cropped (as core/lrextra.js renderEdit gets them).
 * @param {{scale?:number, photo?:[number, number], crop?:object}} [o] scale = this picture's pixels per pixel of the
 *   photo; photo = the photo's own size (without it nothing is done: where the people are is kept in parts of the
 *   photo); crop = the crop these pixels were cut with, when it is not the edit's own
 */
export function lensBlur(px, w, h, edit, { scale = 1, photo = null, crop = edit.crop } = {}) {
  const b = edit.blur;
  if (!b || !b.amount || !photo) return px;
  const [rw, rh] = photo, r = b.amount / 100 * REACH * Math.hypot(rw, rh) * scale;
  if (r < 0.6) return px;
  const al = maskAlpha({ type: 'subject', g: b.g, more: [] }, rw, rh), st = al?.data ? standing(al) : null;
  if (!st) return px;
  // 1. every pixel: how much of it is a person, and how far out of focus the background is there (both 0..255)
  const N = w * h, who = new Uint8Array(N), far = new Uint8Array(N), m = cropMatrix(crop, rw, rh), wp = warpOf(edit, rw, rh), shape = shapeOf(edit.portrait, rw, rh), reach = Math.max(0.08, st.tall * 0.6);
  for (let y = 0, i = 0; y < h; y++) {
    const fv = (y + 0.5) / h;
    for (let x = 0; x < w; x++, i++) {
      const fu = (x + 0.5) / w;
      let u = m[0] * fu + m[2] * fv + m[4], v = m[1] * fu + m[3] * fv + m[5];
      if (wp) [u, v] = warpPoint(wp, u, v);
      if (shape) [u, v] = shape.at(u, v); // 瘦脸: the people's outline is where the face went
      far[i] = st.cut ? 255 : 255 * Math.min(1, NEAR + (1 - NEAR) * Math.abs(v - st.feet) / reach);
      if (u <= 0 || v <= 0 || u >= 1 || v >= 1) continue;
      const ax = Math.min(al.w - 1, Math.max(0, u * al.w - 0.5)), ay = Math.min(al.h - 1, Math.max(0, v * al.h - 0.5));
      const x0 = Math.floor(ax), y0 = Math.floor(ay), x1 = Math.min(al.w - 1, x0 + 1), y1 = Math.min(al.h - 1, y0 + 1), tx = ax - x0, ty = ay - y0;
      const top = al.data[y0 * al.w + x0] + (al.data[y0 * al.w + x1] - al.data[y0 * al.w + x0]) * tx, bot = al.data[y1 * al.w + x0] + (al.data[y1 * al.w + x1] - al.data[y1 * al.w + x0]) * tx;
      who[i] = top + (bot - top) * ty;
    }
  }
  // 2. a small copy in light as it adds up, the people left out (so that their colours do not run into the
  //    background), bright points counted for more when 高光 is up: they become the round lights of a real lens
  const f = Math.min(1, SMALL / r), sw = Math.max(1, Math.round(w * f)), sh = Math.max(1, Math.round(h * f)), small = new Float32Array(sw * sh * 4), lift = b.boost / 100 * 12;
  const cellX = new Int32Array(w);
  for (let x = 0; x < w; x++) cellX[x] = Math.min(sw - 1, Math.floor(x * sw / w));
  for (let y = 0, i = 0; y < h; y++) {
    const cy = Math.min(sh - 1, Math.floor(y * sh / h)) * sw;
    for (let x = 0; x < w; x++, i++) {
      const R = LIN[px[i * 4]], G = LIN[px[i * 4 + 1]], B = LIN[px[i * 4 + 2]], o = (cy + cellX[x]) * 4;
      let k = (255 - who[i]) / 255 + 0.002;
      if (lift) { const t = (0.2126 * R + 0.7152 * G + 0.0722 * B - 0.6) / 0.4; if (t > 0) k *= 1 + lift * t * t; }
      small[o] += R * k; small[o + 1] += G * k; small[o + 2] += B * k; small[o + 3] += k;
    }
  }
  // 3. the blurred background, fully and half way (for the ground near the people's feet)
  const rs = r * f, soften = (src, q) => (b.shape === 'soft' ? disc(disc(src, sw, sh, q * 0.707), sw, sh, q * 0.707) : disc(src, sw, sh, q));
  const colours = (sum) => { const c = new Float32Array(sw * sh * 3); for (let i = 0; i < sw * sh; i++) for (let k = 0; k < 3; k++) c[i * 3 + k] = toSrgb(sum[i * 4 + k] / sum[i * 4 + 3]); return c; };
  const full = colours(soften(small, rs)), half = st.cut ? null : colours(soften(small, rs / 2));
  // 4. back at full size: the people as they were, the background from the blurred copies
  const x0s = new Int32Array(w), x1s = new Int32Array(w), txs = new Float32Array(w);
  for (let x = 0; x < w; x++) { const gx = Math.min(sw - 1, Math.max(0, (x + 0.5) * sw / w - 0.5)); x0s[x] = Math.floor(gx); x1s[x] = Math.min(sw - 1, x0s[x] + 1); txs[x] = gx - x0s[x]; }
  for (let y = 0, i = 0; y < h; y++) {
    const gy = Math.min(sh - 1, Math.max(0, (y + 0.5) * sh / h - 0.5)), ya = Math.floor(gy), yb = Math.min(sh - 1, ya + 1), ty = gy - ya;
    for (let x = 0; x < w; x++, i++) {
      if (who[i] === 255) continue;
      const a = (ya * sw + x0s[x]) * 3, bb = (ya * sw + x1s[x]) * 3, c = (yb * sw + x0s[x]) * 3, d = (yb * sw + x1s[x]) * 3, tx = txs[x], keep = who[i] / 255, L = far[i] / 255;
      for (let k = 0; k < 3; k++) {
        const here = px[i * 4 + k], t1 = full[a + k] + (full[bb + k] - full[a + k]) * tx, b1 = full[c + k] + (full[d + k] - full[c + k]) * tx;
        let soft = t1 + (b1 - t1) * ty;
        if (half && L < 0.999) {
          const t2 = half[a + k] + (half[bb + k] - half[a + k]) * tx, b2 = half[c + k] + (half[d + k] - half[c + k]) * tx, mid = t2 + (b2 - t2) * ty;
          soft = L <= 0.5 ? here + (mid - here) * L * 2 : mid + (soft - mid) * (L - 0.5) * 2;
        }
        px[i * 4 + k] = soft + (here - soft) * keep;
      }
    }
  }
  return px;
}

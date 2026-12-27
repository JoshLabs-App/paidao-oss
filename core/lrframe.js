// 拍到 core — 边框: room around the finished photo.
//
// The photo itself is never made smaller: the border is added outside it. Everything is counted in
// parts of the photo's shorter side, so the live view and the saved photo agree.
import { FONTS } from './lrtype.js';

export const FRAMES = [{ id: 'even', name: '等宽' }, { id: 'square', name: '方形' }, { id: 'tall', name: '竖版 3:4' }, { id: 'instant', name: '拍立得' }];
export const FRAME_COLOURS = [{ id: 'white', name: '白', css: '#ffffff' }, { id: 'cream', name: '米', css: '#f3f0ea' }, { id: 'grey', name: '灰', css: '#8c8a86' }, { id: 'black', name: '黑', css: '#0d0d0c' }, { id: 'photo', name: '模糊原图', css: '' }];
export const FRAME_SIZE = { key: 'frame-size', name: '宽度', min: 0, max: 100, step: 1, digits: 0, def: 30 };
export const MAX_CAPTION = 24;
export const FRAME_AREA = 16e6; // the finished picture has at most this many pixels: phones draw no larger canvas

/** @returns {{type:string, size:number, colour:string, caption:string}|null} the same object when it is clean already */
export function cleanFrame(f) {
  if (!f || !FRAMES.some((x) => x.id === f.type)) return null;
  if (Object.isFrozen(f)) return f;
  const size = Number(f.size);
  return Object.freeze({
    type: f.type, size: Number.isFinite(size) && f.size !== null ? Math.min(100, Math.max(0, Math.round(size))) : FRAME_SIZE.def,
    colour: FRAME_COLOURS.some((c) => c.id === f.colour) ? f.colour : 'white', caption: [...String(f.caption ?? '').replace(/\s+/g, ' ').trim()].slice(0, MAX_CAPTION).join(''),
  });
}
/** Where a photo of w × h sits in its border: W × H the whole, x, y the photo's corner, foot = the room under it. Whole pixels. */
export function frameLayout(f, w, h) {
  if (!f) return { W: w, H: h, x: 0, y: 0, foot: 0 };
  const short = Math.min(w, h), m = Math.round(short * (0.005 + 0.155 * f.size / 100));
  let W = w + 2 * m, H = h + 2 * m, y = m;
  if (f.type === 'square') W = H = Math.max(W, H);
  if (f.type === 'tall') { if (W * 4 > H * 3) H = Math.round(W * 4 / 3); else W = Math.round(H * 3 / 4); }
  if (f.type === 'instant') H = h + m + Math.round(Math.max(2.6 * m, 0.16 * short)); else y = Math.floor((H - h) / 2);
  return { W, H, x: Math.floor((W - w) / 2), y, foot: H - h - y };
}
/** How much smaller a bordered picture has to be drawn to stay under FRAME_AREA (1 = as it is). */
export const frameScale = (lay) => Math.min(1, Math.sqrt(FRAME_AREA / (lay.W * lay.H)));

/**
 * Draw the border, W × H from the corner of the context (in its own units), without the photo.
 * @param {(ctx:object, W:number, H:number)=>void} blurred fills W × H with the photo out of focus (colour 'photo')
 */
export function drawFrame(ctx, f, lay, blurred) {
  if (f.colour === 'photo') blurred(ctx, lay.W, lay.H);
  else { ctx.fillStyle = FRAME_COLOURS.find((c) => c.id === f.colour).css; ctx.fillRect(0, 0, lay.W, lay.H); }
  if (f.type !== 'instant' || !f.caption) return;
  ctx.save();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = f.colour === 'white' || f.colour === 'cream' ? '#161514' : '#ffffff';
  const room = lay.W * 0.86, font = (px) => `400 ${px}px ${FONTS[0].css}`;
  let px = lay.foot * 0.3;
  ctx.font = font(px);
  const wide = ctx.measureText(f.caption).width;
  if (wide > room) { px *= room / wide; ctx.font = font(px); }
  ctx.fillText(f.caption, lay.W / 2, lay.H - lay.foot * 0.5);
  ctx.restore();
}

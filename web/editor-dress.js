// 文字 and 边框 on the picture: two layers over and under the live view's canvas, and the same drawing
// on the saved photo. What they look like is core/lrtype.js and core/lrframe.js.
import { drawTexts } from './core/lrtype.js';
import { drawFrame, frameLayout, frameScale } from './core/lrframe.js';

const BACK_LONG = 1600; // the border on screen is drawn at most this large
const canvasOf = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };

/** 模糊原图: the photo so small that nothing can be made out, brought up again in steps, a little darker. */
function blurredBack(photo) {
  return (ctx, W, H) => {
    let from = photo, w = photo.width, h = photo.height;
    const end = 14 / Math.max(w, h), step = (k) => { const c = canvasOf(w * k, h * k), g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(from, 0, 0, c.width, c.height); from = c; w = c.width; h = c.height; };
    const long = Math.max(w, h);
    while (Math.max(w, h) > 2 * long * end) step(0.5);
    for (let i = 0; i < 5; i++) step(2);
    const k = Math.max(W / w, H / h) * 1.08; // the soft rim stays outside
    ctx.save(); ctx.imageSmoothingQuality = 'high';
    ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
    ctx.drawImage(from, (W - w * k) / 2, (H - h * k) / 2, w * k, h * k);
    ctx.fillStyle = 'rgba(0, 0, 0, .12)'; ctx.fillRect(0, 0, W, H);
    ctx.restore();
  };
}

/** The finished photo with its words and its border. Without either: the canvas itself. */
export function dressed(canvas, edit) {
  if (edit.texts) drawTexts(canvas.getContext('2d'), edit.texts, canvas.width, canvas.height);
  if (!edit.frame) return canvas;
  const lay = frameLayout(edit.frame, canvas.width, canvas.height), k = frameScale(lay), c = canvasOf(lay.W * k, lay.H * k), g = c.getContext('2d');
  g.scale(c.width / lay.W, c.height / lay.H);
  drawFrame(g, edit.frame, lay, blurredBack(canvas));
  g.imageSmoothingQuality = 'high';
  g.drawImage(canvas, lay.x, lay.y);
  return c;
}

/** The layers around the live view's canvas. */
export class Dress {
  constructor(canvas) {
    const layer = () => { const c = canvasOf(1, 1); c.className = 'ed-layer'; c.hidden = true; return c; };
    this.back = layer(); this.words = layer(); this.key = '';
    canvas.before(this.back); canvas.after(this.words);
  }
  /** Draw what the edit has around and on `canvas`. drawn = a text that changes whenever the canvas shows something else. */
  draw(canvas, edit, { off = false, before = false, drawn = '' } = {}) {
    const texts = !off && !before && edit.texts, frame = !off && edit.frame, w = canvas.width, h = canvas.height;
    this.words.hidden = !texts; this.back.hidden = !frame;
    if (texts) {
      if (this.words.width !== w || this.words.height !== h) { this.words.width = w; this.words.height = h; }
      const g = this.words.getContext('2d');
      g.clearRect(0, 0, w, h);
      drawTexts(g, texts, w, h);
    }
    const key = frame ? `${JSON.stringify(frame)}|${w}x${h}|${frame.colour === 'photo' ? drawn : ''}` : '';
    if (key === this.key) return;
    this.key = key;
    if (!frame) return;
    const lay = frameLayout(frame, w, h), k = Math.min(1, BACK_LONG / Math.max(lay.W, lay.H));
    this.back.width = Math.round(lay.W * k); this.back.height = Math.round(lay.H * k);
    const g = this.back.getContext('2d');
    g.scale(this.back.width / lay.W, this.back.height / lay.H);
    drawFrame(g, frame, lay, blurredBack(canvas));
  }
}

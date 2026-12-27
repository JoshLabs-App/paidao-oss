// 拍到 core — 文字: words written on a photo.
//
// A text belongs to the finished picture, not to the photo: its place is kept in parts of the
// cropped picture and its size in parts of the shorter side, so the live view and the saved
// photo look alike at any size, and flipping the photo never mirrors the words. It is drawn last
// but for the border (core/lrframe.js), over all colour work. The fonts are the phone's own.
export const MAX_TEXTS = 12;
export const MAX_LETTERS = 200;
export const FONTS = [
  { id: 'serif', name: '宋体', css: '"Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", "Noto Serif CJK SC", "SimSun", serif' },
  { id: 'sans', name: '黑体', css: '-apple-system, "PingFang SC", "Noto Sans SC", "Noto Sans CJK SC", "Helvetica Neue", sans-serif' },
  { id: 'latin', name: '西文', css: '"Didot", "Bodoni 72", "Playfair Display", "Noto Serif Display", "Times New Roman", serif' },
];
/** The colours to write in: data, like the bands of 混色. */
export const TEXT_COLOURS = [
  { id: '#ffffff', name: '白' }, { id: '#161514', name: '黑' }, { id: '#e6d6ad', name: '米金' }, { id: '#c23b2b', name: '朱红' },
  { id: '#f2c94c', name: '黄' }, { id: '#eab5b5', name: '粉' }, { id: '#4f7f57', name: '绿' }, { id: '#3a6ea5', name: '蓝' },
];
export const TEXT_STYLES = [{ id: 'plain', name: '无' }, { id: 'shadow', name: '阴影' }, { id: 'outline', name: '描边' }, { id: 'plate', name: '底色' }];
export const ALIGNS = [{ id: 'left', name: '左齐' }, { id: 'center', name: '居中' }, { id: 'right', name: '右齐' }];
const S = (key, name, min, max, def) => ({ key, name, min, max, step: 1, digits: 0, def });
export const TEXT_SLIDERS = [S('size', '大小', 1, 100, 30), S('turn', '旋转', -180, 180, 0), S('gap', '字距', 0, 100, 0), S('opacity', '不透明度', 10, 100, 100)];
const LINE = 1.35; // from one line to the next, in letter heights

const num = (v, d, lo, hi) => { const n = Number(v); return v === null || v === undefined || !Number.isFinite(n) ? d : Math.min(hi, Math.max(lo, n)); };
const pick = (list, id) => (list.some((x) => x.id === id) ? id : list[0].id);
const letters = (s) => (typeof Intl !== 'undefined' && Intl.Segmenter ? [...new Intl.Segmenter('zh', { granularity: 'grapheme' }).segment(s)].map((x) => x.segment) : [...s]);

function cleanText(t) {
  if (Object.isFrozen(t)) return t;
  const words = letters(String(t.words ?? '').replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ')).slice(0, MAX_LETTERS).join('').replace(/^\n+|\s+$/g, '');
  if (!words.trim()) return null;
  const out = {
    id: String(t.id), words, x: num(t.x, 0.5, 0, 1), y: num(t.y, 0.5, 0, 1), font: pick(FONTS, t.font), colour: pick(TEXT_COLOURS, t.colour), style: pick(TEXT_STYLES, t.style),
    align: ALIGNS.some((a) => a.id === t.align) ? t.align : 'center', bold: !!t.bold, upright: !!t.upright,
  };
  for (const s of TEXT_SLIDERS) out[s.key] = Math.round(num(t[s.key], s.def, s.min, s.max) * 10) / 10;
  return Object.freeze(out);
}
export function cleanTexts(list) {
  return Array.isArray(list) ? list.filter((t) => t && typeof t === 'object').slice(0, MAX_TEXTS).map(cleanText).filter(Boolean) : [];
}
export function newText(list, words, more = {}) {
  let n = 1;
  while (list.some((t) => t.id === `t${n}`)) n++;
  return cleanText({ ...more, id: `t${n}`, words });
}
export const textWith = (t, patch) => cleanText({ ...t, ...patch });

/** Letter height in pixels of a picture whose shorter side is `short`, and back. */
export const letterPx = (size, short) => short * (0.015 + 0.385 * (size / 100) ** 1.6);
export const sizeOf = (px, short) => Math.min(100, Math.max(1, 100 * (Math.max(0, px / short - 0.015) / 0.385) ** (1 / 1.6)));

const TURNED = /^[「」『』（）()《》〈〉【】〔〕…—–\-~～]$/; // signs that lie on their side in upright lines
const CORNER = /^[，。、．]$/;                             // signs that sit in the upper right corner there
export const fontOf = (t, px) => `${t.bold ? 700 : 400} ${px}px ${FONTS.find((f) => f.id === t.font).css}`;

/**
 * Where every piece of a text goes, about its middle, before it is turned.
 * @param {(s:string)=>number} measure the width of a string in the text's font at `px`
 * @returns {{w:number, h:number, px:number, bits:{s:string, x:number, y:number, turn?:boolean}[]}} x, y = the middle of a piece from the left, and the middle of its line
 */
export function layoutText(t, px, measure) {
  const lines = t.words.split('\n'), gap = t.gap / 100 * px, bits = [];
  if (t.upright) { // columns from right to left
    const step = px * 1.08 + gap, cols = lines.map(letters), long = Math.max(...cols.map((c) => c.length)), h = long * step - gap, w = lines.length * px * LINE;
    cols.forEach((col, c) => {
      const x = w / 2 - (c + 0.5) * px * LINE, room = h - (col.length * step - gap), y0 = -h / 2 + (t.align === 'left' ? 0 : t.align === 'right' ? room : room / 2);
      col.forEach((s, i) => { if (s.trim()) bits.push({ s, x: x + (CORNER.test(s) ? 0.55 * px : 0), y: y0 + i * step + px * 0.54 - (CORNER.test(s) ? 0.5 * px : 0), ...(TURNED.test(s) ? { turn: true } : {}) }); });
    });
    return { w, h, px, bits };
  }
  const rows = lines.map((s) => { const parts = gap ? letters(s) : [s], ws = parts.map(measure); return { parts, ws, w: ws.reduce((a, b) => a + b, 0) + gap * Math.max(0, parts.length - 1) }; });
  const w = Math.max(...rows.map((r) => r.w)), h = rows.length * px * LINE;
  rows.forEach((r, n) => {
    let x = t.align === 'left' ? -w / 2 : t.align === 'right' ? w / 2 - r.w : -r.w / 2;
    r.parts.forEach((s, i) => { if (s.trim()) bits.push({ s, x: x + r.ws[i] / 2, y: -h / 2 + (n + 0.5) * px * LINE }); x += r.ws[i] + gap; });
  });
  return { w, h, px, bits };
}
/** The layout of a text on a picture of w × h, measured with a 2D context (its font is left set). */
export function placeText(ctx, t, w, h) {
  const px = letterPx(t.size, Math.min(w, h));
  ctx.font = fontOf(t, px);
  return layoutText(t, px, (s) => ctx.measureText(s).width);
}
/** Is this colour light? (what goes behind or around a text is the opposite) */
export const isLight = (hex) => { const n = parseInt(hex.slice(1), 16); return 0.299 * (n >> 16) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255) > 140; };

/** Write the texts on a picture of w × h pixels. */
export function drawTexts(ctx, texts, w, h) {
  for (const t of texts) {
    ctx.save();
    const { bits, px, w: bw, h: bh } = placeText(ctx, t, w, h), contrast = isLight(t.colour) ? '#161514' : '#ffffff';
    ctx.translate(t.x * w, t.y * h); ctx.rotate(t.turn * Math.PI / 180);
    ctx.globalAlpha = t.opacity / 100;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    if (t.style === 'plate') { ctx.fillStyle = contrast; ctx.fillRect(-bw / 2 - px * 0.45, -bh / 2 - px * 0.12, bw + px * 0.9, bh + px * 0.24); }
    if (t.style === 'shadow') { ctx.shadowColor = isLight(t.colour) ? 'rgba(0, 0, 0, .6)' : 'rgba(255, 255, 255, .7)'; ctx.shadowBlur = px * 0.2; ctx.shadowOffsetY = px * 0.04; }
    const each = (f) => { for (const b of bits) { if (!b.turn) f(b.s, b.x, b.y); else { ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(Math.PI / 2); f(b.s, 0, 0); ctx.restore(); } } };
    if (t.style === 'outline') { ctx.strokeStyle = contrast; ctx.lineWidth = px * 0.14; each((s, x, y) => ctx.strokeText(s, x, y)); }
    ctx.fillStyle = t.colour;
    each((s, x, y) => ctx.fillText(s, x, y));
    ctx.restore();
  }
}

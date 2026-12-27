// 拍到 core — 拼图: two to nine photos in one picture.
//
// A layout is a list of cells in parts of the sheet (0..1). Each cell shows the middle of its photo,
// filled from edge to edge; a photo can be moved and enlarged inside its cell. 长图 puts whole photos
// under each other at one width. The preview and the saved picture use the same numbers.
export const COLLAGE_MIN = 2, COLLAGE_MAX = 9;
export const COLLAGE_RATIOS = [{ id: '3:4', name: '3:4' }, { id: '1:1', name: '1:1' }, { id: '4:3', name: '4:3' }, { id: '9:16', name: '9:16' }, { id: '4:5', name: '4:5' }];
export const COLLAGE_COLOURS = [{ id: '#ffffff', name: '白' }, { id: '#f3f0ea', name: '米' }, { id: '#8c8a86', name: '灰' }, { id: '#0d0d0c', name: '黑' }];
const S = (key, name, def) => ({ key, name, min: 0, max: 100, step: 1, digits: 0, def });
export const COLLAGE_SLIDERS = [S('gap', '间距', 20), S('round', '圆角', 0)];
const LONG_SIDE = 3600, AREA = 16e6, LONG_WIDTH = 1600, LONG_MAX = 15000;

/** Rows of n cells each, all rows the same height unless `heights` says otherwise. */
const rows = (counts, heights = counts.map(() => 1)) => {
  const all = heights.reduce((a, b) => a + b, 0), out = [];
  let y = 0;
  counts.forEach((n, r) => { const h = heights[r] / all; for (let i = 0; i < n; i++) out.push([i / n, y, 1 / n, h]); y += h; });
  return out;
};
const cols = (counts, widths) => rows(counts, widths).map(([x, y, w, h]) => [y, x, h, w]);
const BY_COUNT = {
  2: [rows([2]), rows([1, 1]), cols([1, 1], [2, 1]), rows([1, 1], [2, 1])],
  3: [rows([1, 2], [3, 2]), cols([1, 2], [3, 2]), rows([2, 1], [2, 3]), rows([3]), rows([1, 1, 1])],
  4: [rows([2, 2]), rows([1, 3], [2, 1]), cols([1, 3], [2, 1]), rows([1, 2, 1])],
  5: [rows([2, 3]), rows([1, 4], [3, 1]), cols([2, 3]), rows([2, 1, 2])],
  6: [rows([2, 2, 2]), rows([3, 3]), rows([1, 2, 3], [3, 2, 1.5]), [[0, 0, 2 / 3, 2 / 3], [2 / 3, 0, 1 / 3, 1 / 3], [2 / 3, 1 / 3, 1 / 3, 1 / 3], [0, 2 / 3, 1 / 3, 1 / 3], [1 / 3, 2 / 3, 1 / 3, 1 / 3], [2 / 3, 2 / 3, 1 / 3, 1 / 3]]],
  7: [rows([2, 3, 2]), rows([1, 3, 3], [2, 1, 1]), cols([3, 4])],
  8: [rows([3, 2, 3]), rows([2, 2, 2, 2]), cols([1, 3, 4], [2, 1, 1])],
  9: [rows([3, 3, 3]), rows([1, 4, 4], [2, 1, 1]), rows([2, 3, 4])],
};
/** The layouts for n photos: [{id, cells}], and 长图 (cells null) at the end. */
export const layoutsFor = (n) => [...(BY_COUNT[n] || []).map((cells, i) => ({ id: `${n}-${i}`, cells })), { id: 'long', cells: null }];

const num = (v, d, lo, hi) => (Number.isFinite(Number(v)) && v !== null ? Math.min(hi, Math.max(lo, Number(v))) : d);
/** One photo's place in its cell: z = how much it is enlarged (1 = just fills it), x, y = how far it is moved, -1..1 of what there is to see. */
export const cleanSpot = (p = {}) => ({ z: num(p.z, 1, 1, 6), x: num(p.x, 0, -1, 1), y: num(p.y, 0, -1, 1) });
export function newCollage(n) { return { layout: `${n}-0`, ratio: '3:4', gap: 20, round: 0, colour: '#ffffff', spots: Array.from({ length: n }, () => cleanSpot()) }; }

/**
 * The sheet in pixels.
 * @param {{layout:string, ratio:string, gap:number, round:number}} c  @param {number[]} aspects width / height of each photo, in order
 * @param {number} [long] the longest side wanted (default: the size it is saved at)
 * @returns {{W:number, H:number, r:number, cells:{x:number, y:number, w:number, h:number}[]}} r = the radius of the corners
 */
export function collageLayout(c, aspects, long = Infinity) {
  const n = aspects.length, layout = layoutsFor(n).find((l) => l.id === c.layout) || layoutsFor(n)[0], share = 0.06 * c.gap / 100;
  if (!layout.cells) {
    const W0 = 1000, g = share * W0, tall = aspects.map((a) => (W0 - 2 * g) / a), H0 = tall.reduce((a, b) => a + b, 0) + g * (n + 1);
    const k = Math.min(LONG_WIDTH / W0, LONG_MAX / H0, Math.sqrt(AREA / (W0 * H0)), long / Math.max(W0, H0)), W = Math.round(W0 * k), H = Math.round(H0 * k);
    let y = g;
    const cells = tall.map((h) => { const top = Math.round(y * k), x = Math.round(g * k); y += h + g; return { x, y: top, w: W - 2 * x, h: Math.round((y - g) * k) - top }; });
    return { W, H, r: radius(c, cells), cells };
  }
  const [a, b] = (COLLAGE_RATIOS.find((r) => r.id === c.ratio) || COLLAGE_RATIOS[0]).id.split(':').map(Number), side = Math.min(LONG_SIDE, long, Math.sqrt(AREA * Math.max(a, b) / Math.min(a, b)));
  const W = Math.round(side * a / Math.max(a, b)), H = Math.round(side * b / Math.max(a, b)), g = share * Math.min(W, H);
  const at = (v, all) => Math.round(g / 2 + v * (all - g) + g / 2), to = (v, all) => Math.round(g / 2 + v * (all - g) - g / 2); // the same gap between two cells and at the edge
  const cells = layout.cells.map(([x, y, w, h]) => ({ x: at(x, W), y: at(y, H), w: to(x + w, W) - at(x, W), h: to(y + h, H) - at(y, H) }));
  return { W, H, r: radius(c, cells), cells };
}
const radius = (c, cells) => c.round / 100 * 0.3 * Math.min(...cells.map((q) => Math.min(q.w, q.h)));

/** The part of a photo (iw × ih) a cell shows: sx, sy, sw, sh in the photo's pixels. */
export function cellSource(iw, ih, cell, spot) {
  const k = Math.max(cell.w / iw, cell.h / ih) * spot.z, sw = Math.min(iw, cell.w / k), sh = Math.min(ih, cell.h / k);
  return { sx: (iw - sw) / 2 * (1 - spot.x), sy: (ih - sh) / 2 * (1 - spot.y), sw, sh };
}
/** The photo dragged by dx, dy (pixels of the sheet), or enlarged by f about the cell's middle. */
export function moveSpot(iw, ih, cell, spot, dx, dy, f = 1) {
  const z = Math.min(6, Math.max(1, spot.z * f)), k = Math.max(cell.w / iw, cell.h / ih) * z, rx = (iw * k - cell.w) / 2, ry = (ih * k - cell.h) / 2;
  const was = Math.max(cell.w / iw, cell.h / ih) * spot.z, ox = spot.x * (iw * was - cell.w) / 2 * z / spot.z, oy = spot.y * (ih * was - cell.h) / 2 * z / spot.z;
  return cleanSpot({ z, x: rx > 0.5 ? (ox + dx) / rx : 0, y: ry > 0.5 ? (oy + dy) / ry : 0 });
}
/** Which cell a point of the sheet is in, or -1. */
export const cellAt = (cells, x, y) => cells.findIndex((c) => x >= c.x && y >= c.y && x < c.x + c.w && y < c.y + c.h);

/** Draw one photo into its cell. @param img anything drawImage takes, iw × ih */
export function drawCell(ctx, img, iw, ih, cell, spot, r) {
  const { sx, sy, sw, sh } = cellSource(iw, ih, cell, spot), { x, y, w, h } = cell;
  ctx.save();
  if (r > 0.5) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); ctx.clip(); }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
  ctx.restore();
}

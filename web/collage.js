// 拼图: pick two to nine photos in the album, lay them out on one sheet, keep the sheet as a new
// photo. It then opens in the editor, where words, a border and colours can be put on it. The
// photos themselves are not changed. The arithmetic is core/collage.js.
import {
  COLLAGE_MIN, COLLAGE_MAX, COLLAGE_RATIOS, COLLAGE_COLOURS, COLLAGE_SLIDERS, layoutsFor, newCollage, collageLayout, moveSpot, cleanSpot, cellAt, drawCell,
} from './core/collage.js';
import { listItems, addItem } from './album.js';
import { canvasBlob, stamp, thumbOf } from './files.js';
import { el, icon, makeSlider } from './editor-panels.js';

const SHOW_LONG = 1400, PIECE_LONG = 1100; // the sheet on screen, and a photo on it, are drawn at most this large
const C = { hooks: null, root: null, ui: {}, picking: false, picked: [], open: false, busy: false, run: 0, state: null, photos: [], sel: -1, lay: null, raf: 0 };

/** @param hooks {show, toast, ready(item):Promise (a photo that is still being finished, once it is), saved(item, what):Promise, done(item):void, back():void} from web/app.js */
export function initCollage(hooks) {
  C.hooks = hooks;
  C.root = document.getElementById('collage');
  buildPicker(); buildPage();
}
export const collageBusy = () => C.open;
/** Android's back button and Esc. */
export function collageBack() {
  if (C.open) { if (!C.busy) leave(); return true; }
  if (C.picking) { stopPicking(); return true; }
  return false;
}

// ---------- picking photos: the album itself, with numbers on the cards ----------
const grid = () => document.getElementById('a-grid');
function buildPicker() {
  const u = C.ui, start = document.getElementById('a-collage');
  u.start = start;
  u.count = el('span', { role: 'status' });
  u.next = el('button', { class: 'btn solid', onclick: () => openCollage() }, '拼起来');
  u.bar = el('div', { class: 'pickbar', hidden: true }, u.count, el('button', { class: 'btn line', onclick: stopPicking }, '取消'), u.next);
  document.getElementById('album').append(u.bar);
  start.onclick = startPicking;
  grid().addEventListener('click', (e) => { // before the card's own click, which would open the photo
    if (!C.picking) return;
    e.stopPropagation(); e.preventDefault();
    const card = e.target.closest('.aitem');
    if (!card) return;
    const id = Number(card.dataset.id), at = C.picked.indexOf(id);
    if (card.dataset.type !== 'photo') return C.hooks.toast('拼图只能用照片');
    if (at >= 0) C.picked.splice(at, 1); else if (C.picked.length >= COLLAGE_MAX) return C.hooks.toast(`最多选 ${COLLAGE_MAX} 张`); else C.picked.push(id);
    mark();
  }, true);
}
function mark() {
  for (const card of grid().querySelectorAll('.aitem')) {
    const n = C.picked.indexOf(Number(card.dataset.id)) + 1;
    card.classList.toggle('picked', n > 0); card.setAttribute('aria-pressed', n > 0 ? 'true' : 'false');
    card.querySelector('.pbadge')?.remove();
    if (n) card.querySelector('.img').append(el('span', { class: 'pbadge' }, String(n)));
  }
  C.ui.count.textContent = C.picked.length ? `已选 ${C.picked.length} 张` : `选 ${COLLAGE_MIN} 到 ${COLLAGE_MAX} 张`;
  C.ui.next.disabled = C.picked.length < COLLAGE_MIN;
}
function startPicking() {
  const n = [...grid().querySelectorAll('.aitem')].filter((c) => c.dataset.type === 'photo').length;
  if (n < COLLAGE_MIN) return C.hooks.toast('相册里至少要有两张照片才能拼图');
  C.picking = true; C.picked = [];
  C.ui.bar.hidden = false; grid().classList.add('picking'); mark();
}
/** Also called whenever the album is drawn again. */
export function stopPicking() {
  if (!C.picking) return;
  C.picking = false; C.picked = [];
  C.ui.bar.hidden = true; grid().classList.remove('picking');
  for (const card of grid().querySelectorAll('.aitem')) { card.classList.remove('picked'); card.removeAttribute('aria-pressed'); card.querySelector('.pbadge')?.remove(); }
}

// ---------- the sheet ----------
const ctx = { get edit() { return C.state; }, set(s) { C.state = s; draw(); refresh(); } };
function buildPage() {
  const u = C.ui;
  u.status = el('div', { class: 'ed-status', role: 'status' });
  u.sheet = el('canvas', { class: 'mk-photo paper-edge' });
  u.ring = el('i', { class: 'cl-ring', hidden: true });
  u.stage = el('div', { class: 'mk-stage' }, u.sheet, u.ring);
  u.layouts = el('div', { class: 'ed-chips cl-layouts', role: 'group', 'aria-label': '版式' });
  u.ratios = el('div', { class: 'ed-chips', role: 'group', 'aria-label': '长宽比' });
  u.colours = el('div', { class: 'ed-chips', role: 'group', 'aria-label': '底色' });
  u.sliders = COLLAGE_SLIDERS.map((s) => makeSlider(s, ctx, { read: (c) => c[s.key], write: (c, v) => ({ ...c, [s.key]: v }) }));
  u.note = el('p', { class: 'ed-note' });
  u.save = el('button', { class: 'btn solid light', onclick: save }, '保存');
  C.root.replaceChildren(
    el('header', { class: 'ed-top' }, el('button', { class: 'glyph', 'aria-label': '返回', onclick: () => collageBack() }, icon('back')), u.status, el('span', { class: 'glyph' })),
    u.stage, el('div', { class: 'mk-panel' }, el('div', { class: 'ed-body mk-body' }, u.layouts, u.ratios, u.colours, ...u.sliders.map((s) => s.el), u.note), el('div', { class: 'actions mk-actions' }, u.save)));
  bindTouch();
  new ResizeObserver(() => { if (C.open) placeRing(); }).observe(u.stage);
  addEventListener('keydown', (e) => { if (C.open && e.key === 'Escape') { e.preventDefault(); collageBack(); } });
}
/** One photo, small enough to keep nine of them. */
async function piece(item) {
  const bmp = await createImageBitmap(item.blob);
  try {
    const k = Math.min(1, PIECE_LONG / Math.max(bmp.width, bmp.height)), c = el('canvas', { width: Math.max(1, Math.round(bmp.width * k)), height: Math.max(1, Math.round(bmp.height * k)) }), g = c.getContext('2d');
    g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, c.width, c.height);
    return { item, small: c, w: bmp.width, h: bmp.height };
  } finally { bmp.close?.(); }
}
async function openCollage() {
  if (C.busy || C.picked.length < COLLAGE_MIN) return;
  const ids = [...C.picked], run = ++C.run;
  stopPicking();
  C.open = true; C.busy = true; C.photos = []; C.sel = -1; C.state = null;
  C.ui.sheet.width = C.ui.sheet.height = 1; C.ui.ring.hidden = true;
  C.hooks.show('collage'); C.ui.status.textContent = '正在打开…'; C.ui.save.disabled = true;
  const all = new Map((await listItems().catch(() => [])).map((x) => [x.id, x]));
  let lost = 0;
  for (const id of ids) { try { C.photos.push(await piece(await C.hooks.ready(all.get(id)))); } catch (e) { console.error(e); lost++; } }
  if (run !== C.run) return;
  C.busy = false;
  if (C.photos.length < COLLAGE_MIN) { C.hooks.toast('这些照片打不开'); return leave(); }
  if (lost) C.hooks.toast(`有 ${lost} 张打不开，没有放进来`);
  C.state = newCollage(C.photos.length);
  C.ui.status.textContent = `拼图 · ${C.photos.length} 张`; C.ui.save.disabled = false;
  refresh(); draw();
}
function shut() { C.run++; C.open = C.busy = false; C.photos = []; C.state = null; C.sel = -1; cancelAnimationFrame(C.raf); C.raf = 0; }
function leave() { shut(); C.hooks.back(); }

function change(patch) { C.state = { ...C.state, ...patch }; refresh(); draw(); }
function draw() { C.raf ||= requestAnimationFrame(() => { C.raf = 0; paint(); }); }
function paint() {
  if (!C.state) return;
  const c = C.ui.sheet, lay = C.lay = collageLayout(C.state, C.photos.map((p) => p.w / p.h), SHOW_LONG);
  if (c.width !== lay.W || c.height !== lay.H) { c.width = lay.W; c.height = lay.H; }
  const g = c.getContext('2d');
  g.fillStyle = C.state.colour; g.fillRect(0, 0, lay.W, lay.H);
  C.photos.forEach((p, i) => drawCell(g, p.small, p.small.width, p.small.height, lay.cells[i], C.state.spots[i], lay.r));
  placeRing();
}
function placeRing() {
  const { ring, sheet, stage } = C.ui, q = C.lay?.cells[C.sel];
  ring.hidden = !q;
  if (!q) return;
  const r = sheet.getBoundingClientRect(), s = stage.getBoundingClientRect(), k = r.width / sheet.width;
  Object.assign(ring.style, { left: `${r.left - s.left + q.x * k}px`, top: `${r.top - s.top + q.y * k}px`, width: `${q.w * k}px`, height: `${q.h * k}px` });
}
/** A layout as a small drawing. */
function sketch(layout, n) {
  const cells = layout.cells || Array.from({ length: Math.min(n, 4) }, (_, i) => [0.22, i / Math.min(n, 4), 0.56, 1 / Math.min(n, 4)]);
  const s = el('span', { class: 'ed-icon' });
  s.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${cells.map(([x, y, w, h]) => `<rect x="${(2 + x * 20 + 0.7).toFixed(2)}" y="${(2 + y * 20 + 0.7).toFixed(2)}" width="${(w * 20 - 1.4).toFixed(2)}" height="${(h * 20 - 1.4).toFixed(2)}"/>`).join('')}</svg>`;
  return s;
}
function refresh() {
  const u = C.ui, c = C.state;
  if (!c) return;
  const n = C.photos.length, at = [u.layouts.scrollLeft, u.ratios.scrollLeft], long = c.layout === 'long', chip = (on, act, attrs, ...kids) => el('button', { class: on ? 'on' : '', 'aria-pressed': on ? 'true' : 'false', onclick: act, ...attrs }, ...kids);
  u.layouts.replaceChildren(...layoutsFor(n).map((l, i) => chip(l.id === c.layout, () => change({ layout: l.id, spots: c.spots.map(() => cleanSpot()) }), { 'aria-label': l.cells ? `版式 ${i + 1}` : '长图', 'data-layout': l.id }, sketch(l, n), l.cells ? null : '长图')));
  u.ratios.hidden = long;
  u.ratios.replaceChildren(...COLLAGE_RATIOS.map((r) => chip(r.id === c.ratio, () => change({ ratio: r.id }), {}, r.name)));
  u.colours.replaceChildren(...COLLAGE_COLOURS.map((x) => chip(x.id === c.colour, () => change({ colour: x.id }), {}, el('i', { class: 'ed-swatch', style: `background:${x.id}` }), x.name)));
  [u.layouts.scrollLeft, u.ratios.scrollLeft] = at;
  for (const s of u.sliders) s.update();
  u.note.textContent = C.sel >= 0 ? '再点另一张，两张互换位置；点自己取消。' : '拖动照片调整露出的部分，两指放大；点一张再点另一张，互换位置。';
}

// ---------- fingers on the sheet: drag, pinch, tap two to swap ----------
function bindTouch() {
  const st = C.ui.stage, pts = new Map();
  let from = null;
  const where = (x, y) => { const r = C.ui.sheet.getBoundingClientRect(), k = C.ui.sheet.width / r.width; return { x: (x - r.left) * k, y: (y - r.top) * k, k }; };
  const begin = () => {
    const p = [...pts.values()], x = p.reduce((a, q) => a + q.x, 0) / p.length, y = p.reduce((a, q) => a + q.y, 0) / p.length;
    const at = from?.at >= 0 ? from.at : cellAt(C.lay.cells, where(x, y).x, where(x, y).y);
    from = { at, x, y, d: p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0, spot: C.state.spots[at], moved: from?.moved || p.length > 1 };
  };
  const put = (dx, dy, f, at = from.at, spot = from.spot) => {
    const p = C.photos[at], next = moveSpot(p.w, p.h, C.lay.cells[at], spot, dx, dy, f);
    C.state = { ...C.state, spots: C.state.spots.map((s, i) => (i === at ? next : s)) };
    draw();
  };
  st.addEventListener('pointerdown', (e) => {
    if (!C.state || !C.lay || C.busy || pts.size > 1) return;
    try { st.setPointerCapture(e.pointerId); } catch { /* not a live pointer */ }
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) from = null;
    begin();
  });
  st.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId) || !from || !C.state) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const p = [...pts.values()], x = p.reduce((a, q) => a + q.x, 0) / p.length, y = p.reduce((a, q) => a + q.y, 0) / p.length;
    if (!from.moved && Math.hypot(x - from.x, y - from.y) < 7) return;
    from.moved = true;
    if (from.at < 0 || C.state.layout === 'long') return; // 长图 shows whole photos
    const k = where(0, 0).k;
    put((x - from.x) * k, (y - from.y) * k, from.d && p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) / from.d : 1);
  });
  const up = (e) => {
    if (!pts.delete(e.pointerId) || !from) return;
    if (pts.size) return begin(); // one finger of a pinch stays: go on from here
    const f = from;
    from = null;
    if (f.moved || e.type !== 'pointerup' || !C.state) return;
    if (C.sel < 0 || f.at < 0 || f.at === C.sel) C.sel = C.sel === f.at ? -1 : f.at;
    else { const a = C.sel, b = f.at; [C.photos[a], C.photos[b]] = [C.photos[b], C.photos[a]]; C.sel = -1; C.state = { ...C.state, spots: C.state.spots.map((s, i) => (i === a || i === b ? cleanSpot() : s)) }; }
    refresh(); draw();
  };
  st.addEventListener('pointerup', up); st.addEventListener('pointercancel', up);
  st.addEventListener('wheel', (e) => {
    if (!C.state || !C.lay || C.busy || C.state.layout === 'long') return;
    e.preventDefault();
    const q = where(e.clientX, e.clientY), at = cellAt(C.lay.cells, q.x, q.y);
    if (at >= 0) put(0, 0, e.deltaY < 0 ? 1.1 : 1 / 1.1, at, C.state.spots[at]);
  }, { passive: false });
}

// ---------- saving ----------
async function save() {
  if (C.busy || !C.state) return;
  C.busy = true; C.ui.save.disabled = true; C.ui.status.textContent = '正在保存…';
  const run = C.run;
  try {
    const lay = collageLayout(C.state, C.photos.map((p) => p.w / p.h)), c = el('canvas', { width: lay.W, height: lay.H }), g = c.getContext('2d');
    g.fillStyle = C.state.colour; g.fillRect(0, 0, lay.W, lay.H);
    for (let i = 0; i < C.photos.length; i++) { // one full-size photo in memory at a time
      const bmp = await createImageBitmap(C.photos[i].item.blob);
      drawCell(g, bmp, bmp.width, bmp.height, lay.cells[i], C.state.spots[i], lay.r);
      bmp.close?.();
    }
    const raw = await canvasBlob(c, 'image/jpeg', 0.95);
    if (!raw) throw new Error('could not be written');
    const item = { type: 'photo', created: Date.now(), raw, blob: raw, thumb: await thumbOf(c, lay.W, lay.H), preset: 'natural', mime: 'image/jpeg', name: `paidao-${stamp()}-拼图.jpg`, w: lay.W, h: lay.H };
    item.id = await addItem(item);
    await C.hooks.saved(item, '拼图');
    if (run !== C.run) return;
    shut();
    C.hooks.done(item);
  } catch (e) {
    console.error(e);
    C.hooks.toast('保存失败：手机空间可能不够了');
    C.busy = false; C.ui.save.disabled = false; C.ui.status.textContent = `拼图 · ${C.photos.length} 张`;
  }
}

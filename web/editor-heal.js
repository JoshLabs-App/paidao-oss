// 移除 on screen: tap a blemish to mend it, or drag along something long (a wire, a scratch) to
// mend a stroke; drag the dashed shape to choose where the mending copies from. The arithmetic is
// core/lrheal.js; this file puts the spots on a full-size copy of the photo (healCanvas, used by
// editor-view.js) and shows them as rings and strokes over the picture.
import { healPiece, spotPiece, findSource, newSpot, spotWith, HEAL_MODES, SPOT_SLIDERS, sizeToRadius, radiusToSize, MAX_SPOTS, MAX_PATH } from './core/lrheal.js';
import { newEdit, resetGroup } from './core/lredit.js';
import { el, makeSlider } from './editor-panels.js';

const IDS = new WeakMap();
let seq = 0;
/** Changes whenever the list of spots draws a different picture. */
export const spotsKey = (spots) => (spots?.length ? spots.map((s) => IDS.get(s) || (IDS.set(s, ++seq), seq)).join(',') : '');

/**
 * The photo with its spots mended, on a canvas of the photo's own size. Only the pieces that
 * spots cover are touched: what the spots of last time (`prev`) changed is put back first.
 */
export function healCanvas(c, bmp, spots, prev = []) {
  const w = bmp.width, h = bmp.height;
  const fresh = c.width !== w || c.height !== h;
  if (fresh) { c.width = w; c.height = h; }
  const g = c.getContext('2d', { willReadFrequently: true });
  if (fresh) g.drawImage(bmp, 0, 0);
  else for (const s of prev) {
    const p = spotPiece(s, w, h), x0 = Math.max(0, p.x0), y0 = Math.max(0, p.y0), x1 = Math.min(w, p.x0 + p.pw), y1 = Math.min(h, p.y0 + p.ph);
    if (x1 > x0 && y1 > y0) g.drawImage(bmp, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);
  }
  for (const s of spots) {
    const p = spotPiece(s, w, h), dst = g.getImageData(p.x0, p.y0, p.pw, p.ph), src = g.getImageData(p.x0 + p.ox, p.y0 + p.oy, p.pw, p.ph);
    healPiece(dst.data, src.data, p.pw, p.ph, { R: p.R, pts: p.pts, feather: s.feather, opacity: s.opacity, mode: s.mode });
    g.putImageData(dst, p.x0, p.y0);
  }
  return c;
}

const GRAB = 26; // how near a finger has to be to take hold of a ring, in screen pixels
/** How far a point is from a line through points [x, y, x, y, ...]. */
function lineDist(p, x, y) {
  let best = Math.hypot(x - p[0], y - p[1]);
  for (let i = 0; i + 3 < p.length; i += 2) {
    const dx = p[i + 2] - p[i], dy = p[i + 3] - p[i + 1], qx = x - p[i], qy = y - p[i + 1], len2 = dx * dx + dy * dy, t = len2 ? Math.min(1, Math.max(0, (qx * dx + qy * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(qx - t * dx, qy - t * dy));
  }
  return best;
}

export class HealTool {
  /**
   * @param {HTMLElement} stage
   * @param {import('./editor-view.js').EditorView} view
   * @param {{edit:object, set:(edit:object, o:{label?:string, done?:boolean})=>void}} ctx the editor
   * @param {{toast:(text:string, ms?:number)=>void}} hooks
   */
  constructor(stage, view, ctx, hooks) {
    this.stage = stage; this.view = view; this.ctx = ctx; this.hooks = hooks;
    this.sel = null; this.next = { size: 20, feather: 50, opacity: 100, mode: 'heal' }; this.drag = null; this.stroke = null;
    this.layer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.layer.setAttribute('class', 'ed-overlay');
    this.layer.setAttribute('aria-hidden', 'true');
    this.layer.style.display = 'none';
    stage.append(this.layer);
    this.panel = this.buildPanel();
  }
  get spots() { return this.ctx.edit?.spots || []; }
  get spot() { return this.spots.find((s) => s.id === this.sel) || null; }
  open() { this.active = true; this.layer.style.display = ''; this.view.tool = this; this.place(); }
  close() { this.active = false; this.layer.style.display = 'none'; this.view.tool = null; this.drag = null; this.stroke = null; }
  withSpots(spots) { return newEdit({ ...this.ctx.edit, spots }); }
  change(patch, label, done = true) {
    const s = this.spot;
    if (!s) return;
    this.ctx.set(this.withSpots(this.spots.map((x) => (x === s ? spotWith(s, patch) : x))), { label, done });
  }

  // ---------- the rings over the picture ----------
  /** A spot on screen: its place and its source's, the radius, and for a stroke its line and its source's line (stage pixels). */
  ring(s) {
    const [x, y] = this.view.toStage(s.x, s.y), [sx, sy] = this.view.toStage(s.sx, s.sy), g = { x, y, sx, sy, R: this.radius(s.r), line: null, from: null };
    if (s.path) {
      g.line = []; g.from = [];
      for (let i = 0; i < s.path.length; i += 2) { g.line.push(...this.view.toStage(s.x + s.path[i], s.y + s.path[i + 1])); g.from.push(...this.view.toStage(s.sx + s.path[i], s.sy + s.path[i + 1])); }
    }
    return g;
  }
  /** A spot's radius (a share of the photo's long side) on screen. */
  radius(r) { return Math.max(5, r * Math.max(this.view.bmp.width, this.view.bmp.height) * this.view.photoScale()); }
  place() {
    if (!this.active || !this.view.bmp || !this.view.want) return;
    const swath = (line, R, cls = '') => `<polyline class="swath ${cls}" style="stroke-width:${(2 * R).toFixed(1)}px" points="${line.map((v) => v.toFixed(1)).join(' ')}"/>`;
    let out = '';
    for (const s of this.spots) {
      const g = this.ring(s), on = s.id === this.sel;
      if (on) {
        const d = Math.hypot(g.sx - g.x, g.sy - g.y) || 1, ux = (g.sx - g.x) / d, uy = (g.sy - g.y) / d;
        if (d > 2 * g.R) out += `<line class="link" x1="${g.x + ux * g.R}" y1="${g.y + uy * g.R}" x2="${g.sx - ux * g.R}" y2="${g.sy - uy * g.R}"/>`;
        out += g.line ? `${swath(g.from, g.R, 'from')}${swath(g.line, g.R)}<polyline class="source" points="${g.from.join(' ')}"/><polyline class="spot on" points="${g.line.join(' ')}"/>` : `<circle class="source" cx="${g.sx}" cy="${g.sy}" r="${g.R}"/>`;
      }
      if (!on || !g.line) out += `<circle class="spot${on ? ' on' : ''}" cx="${g.x}" cy="${g.y}" r="${on ? g.R : Math.min(g.R, 9)}"/>`;
    }
    if (this.stroke) out += swath(this.stroke, this.radius(sizeToRadius(this.next.size))); // the stroke being drawn
    this.layer.innerHTML = out;
  }

  // ---------- one finger on the picture (called by the view) ----------
  down(e) {
    const r = this.stage.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, cur = this.spot;
    const near = (g, line, px, py) => (line ? lineDist(line, x, y) : Math.hypot(px - x, py - y)) <= Math.max(GRAB, g.R);
    this.drag = { x: e.clientX, y: e.clientY, moved: false, edit: this.ctx.edit, what: null, pts: [x, y], path: [this.view.toPhoto(e.clientX, e.clientY)] };
    if (cur) {
      const g = this.ring(cur);
      if (near(g, g.from, g.sx, g.sy)) this.drag.what = 'source'; else if (near(g, g.line, g.x, g.y)) this.drag.what = 'spot';
    }
    if (!this.drag.what) {
      const hit = [...this.spots].reverse().find((s) => { const g = this.ring(s); return Math.hypot(g.x - x, g.y - y) <= Math.max(14, Math.min(g.R, 9)); }); // a smaller target: spots may lie close together
      if (hit) { this.sel = hit.id; this.drag.what = 'spot'; this.panel.refresh(); this.place(); }
    }
    if (this.drag.what) { const s = this.spot; this.drag.from = s; this.drag.at = this.view.toPhoto(e.clientX, e.clientY); }
    return true;
  }
  move(e) {
    const d = this.drag;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
    d.moved = true;
    if (!d.what) { // beside every spot: a stroke along something long
      const r = this.stage.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, gap = Math.max(4, this.radius(sizeToRadius(this.next.size)) * 0.35);
      if (Math.hypot(x - d.pts.at(-2), y - d.pts.at(-1)) >= gap && d.path.length < MAX_PATH) { d.pts.push(x, y); d.path.push(this.view.toPhoto(e.clientX, e.clientY)); }
      this.stroke = [...d.pts, x, y];
      return this.place();
    }
    const [u, v] = this.view.toPhoto(e.clientX, e.clientY), du = u - d.at[0], dv = v - d.at[1], s = d.from;
    // the spot takes its source along; the source moves alone
    this.change(d.what === 'source' ? { sx: s.sx + du, sy: s.sy + dv } : { x: s.x + du, y: s.y + dv, sx: s.sx + du, sy: s.sy + dv }, '移除', false);
    this.place();
  }
  up(e) {
    const d = this.drag;
    this.drag = null; this.stroke = null;
    if (!d) return;
    if (d.what) { if (d.moved) this.ctx.set(this.ctx.edit, { label: d.what === 'source' ? '移除：取样位置' : '移除：移动', done: true }); return; }
    // a tap on the picture: a new round spot there. A drag: a new stroke along it
    const end = this.view.toPhoto(e.clientX, e.clientY), inside = ([a, b]) => a >= 0 && b >= 0 && a <= 1 && b <= 1;
    if (d.moved && (d.path.length < MAX_PATH)) d.path.push(end);
    const way = d.moved ? d.path.filter(inside) : [];
    const [u, v] = way.length > 1 ? way[0] : end;
    if (!inside([u, v])) return this.place();
    if (this.spots.length >= MAX_SPOTS) { this.place(); return this.hooks.toast(`一张照片最多 ${MAX_SPOTS} 处`, 1800); }
    const r = sizeToRadius(this.next.size), img = this.view.photoSmall(this.spots), path = way.length > 1 ? way.flatMap(([a, b]) => [a - u, b - v]) : null;
    const spot = newSpot(this.spots, { x: u, y: v, r, path, ...findSource(img.data, img.width, img.height, u, v, r, path), feather: this.next.feather, opacity: this.next.opacity, mode: this.next.mode });
    this.sel = spot.id;
    this.ctx.set(this.withSpots([...this.spots, spot]), { label: '移除', done: true });
  }
  cancel() { const d = this.drag; this.drag = null; this.stroke = null; if (d?.what && d.moved) this.ctx.set(d.edit, { done: false }); this.place(); }

  // ---------- the panel ----------
  buildPanel() {
    const box = el('div', { class: 'ed-heal' }), head = el('div', { class: 'ed-row' }), note = el('p', { class: 'ed-note' }), body = el('div', { class: 'ed-body' });
    const value = (k) => (this.spot ? (k === 'size' ? radiusToSize(this.spot.r) : this.spot[k]) : this.next[k]);
    const sliders = SPOT_SLIDERS.map((spec) => makeSlider(spec, this.ctx, {
      read: () => value(spec.key),
      write: (edit, v) => { this.next[spec.key] = v; const s = this.spot; return s ? this.withSpots(this.spots.map((x) => (x === s ? spotWith(s, spec.key === 'size' ? { r: sizeToRadius(v) } : { [spec.key]: v }) : x))) : edit; },
    }));
    body.append(...sliders.map((s) => s.el), note);
    box.append(head, body);
    const refresh = () => {
      if (!this.ctx.edit) return;
      if (this.sel && !this.spot) this.sel = null; // it was undone or reset away
      const mode = value('mode'), n = this.spots.length;
      head.replaceChildren(
        ...HEAL_MODES.map((m) => el('button', { class: `ed-toggle${m.id === mode ? ' on' : ''}`, 'aria-pressed': m.id === mode ? 'true' : 'false', onclick: () => { this.next.mode = m.id; if (this.spot) this.change({ mode: m.id }, m.name); else refresh(); } }, m.name)),
        el('button', { class: 'ed-text', disabled: !this.spot, onclick: () => { const s = this.spot; this.sel = null; this.ctx.set(this.withSpots(this.spots.filter((x) => x !== s)), { label: '删除这一处', done: true }); } }, '删除'),
        el('button', { class: 'ed-text tight', disabled: !n, onclick: () => { this.sel = null; this.ctx.set(resetGroup(this.ctx.edit, 'heal'), { label: '清除全部移除', done: true }); } }, '全部清除'),
      );
      note.textContent = n ? (this.spot ? '实线是修掉的地方，虚线是取样的地方，都可以拖。' : `已修 ${n} 处。点圆点选中一处；点别处、或按住拖过一条，再加一处。`) : '点一下照片上要去掉的地方；电线、划痕这种长的，按住顺着拖过去。修复会顺着周围的明暗和颜色补上，仿制是原样照搬。';
      for (const s of sliders) s.update();
      this.place();
    };
    this.panel = { el: box, refresh, live: () => { for (const s of sliders) s.update(); this.place(); } };
    return this.panel;
  }
}

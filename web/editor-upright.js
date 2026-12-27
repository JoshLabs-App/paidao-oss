// 拍到 — Upright in the photo page (the 几何 tab). 自动 / 水平 / 垂直 / 完全 are worked out from
// the straight lines of the picture, which are looked for once per photo; 引导式 from lines drawn
// on the picture by hand, shown here as guides with a round handle at each end. The arithmetic is
// core/lrupright.js; an edit keeps the answer in edit.up (core/lrwarp.js).
import { findLines, uprightOf, uprightFromGuides } from './core/lrupright.js';
import { UPRIGHT_MODES, MAX_GUIDES } from './core/lrwarp.js';
import { withUpright, valueOf } from './core/lredit.js';
import { el } from './editor-panels.js';

const LONG = 480;     // the long side of the copy of the photo the lines are looked for in
const GRAB = 22;      // px: how near a finger must be to a guide's end to take hold of it
const NEAR = 14;      // px: how near to a guide a tap must be to choose it
const SHORT = 24;     // px: a new guide shorter than this is a slip of the finger
const FLAT = [1, 0, 0, 0, 1, 0, 0, 0];
const BEND = 'LensManualDistortionAmount';

/** The part of a line that lies on the photo (fractions), or null when hardly any of it does. */
function onPhoto([x1, y1, x2, y2]) {
  const dx = x2 - x1, dy = y2 - y1;
  let t0 = 0, t1 = 1;
  for (const [p, q] of [[-dx, x1], [dx, 1 - x1], [-dy, y1], [dy, 1 - y1]]) {
    if (!p) { if (q < 0) return null; continue; }
    if (p < 0) t0 = Math.max(t0, q / p); else t1 = Math.min(t1, q / p);
  }
  return t1 - t0 > 0.05 ? [x1 + t0 * dx, y1 + t0 * dy, x1 + t1 * dx, y1 + t1 * dy] : null;
}
function segDist(ax, ay, bx, by, x, y) {
  const vx = bx - ax, vy = by - ay, t = Math.min(1, Math.max(0, ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy || 1)));
  return Math.hypot(x - ax - t * vx, y - ay - t * vy);
}

export class UprightTool {
  /**
   * @param {HTMLElement} stage
   * @param {import('./editor-view.js').EditorView} view
   * @param {{edit:object, set:(edit:object, o:{label?:string, done?:boolean})=>void}} ctx the editor
   * @param {{toast:(text:string, ms?:number)=>void, claim:()=>void, refresh:()=>void}} hooks claim: the picture's one-finger gestures are about to be taken
   */
  constructor(stage, view, ctx, hooks) {
    this.stage = stage; this.view = view; this.ctx = ctx; this.hooks = hooks;
    this.active = false; this.sel = -1; this.drag = null; this.found = null;
    this.layer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.layer.setAttribute('class', 'ed-overlay');
    this.layer.setAttribute('aria-hidden', 'true');
    this.layer.style.display = 'none';
    stage.append(this.layer);
  }
  /** Upright as the edit has it now. (Not called `up`: that is the finger lifting, below.) */
  get state() { return this.ctx.edit?.up || null; }
  get guides() { return this.state?.mode === 'guided' ? this.state.lines : []; }

  // ---------- working it out ----------
  /** The straight lines of the photo, looked for once per photo. */
  lines() {
    const bmp = this.view.bmp;
    if (!bmp) return [];
    if (this.found?.bmp !== bmp) {
      const k = Math.min(1, LONG / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
      const g = c.getContext('2d', { willReadFrequently: true });
      g.imageSmoothingQuality = 'high';
      g.drawImage(bmp, 0, 0, c.width, c.height);
      this.found = { bmp, lines: findLines(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height) };
    }
    return this.found.lines;
  }
  /** The tilt one of Upright's ways gives an edit (eight numbers), or null when it cannot be done. */
  work(edit, mode, guides = edit.up?.lines || []) {
    const bmp = this.view.bmp, look = { crop: edit.crop, s: edit.s };
    if (!bmp) return null;
    return mode === 'guided' ? uprightFromGuides(guides, bmp.width, bmp.height, look) : uprightOf(this.lines(), mode, look);
  }
  /** One of the chips: '' = 关闭. */
  choose(mode) {
    const e = this.ctx.edit, name = UPRIGHT_MODES.find((m) => m.id === mode)?.name;
    if ((e.up?.mode || '') === mode) return;
    this.sel = -1;
    if (!mode) return this.ctx.set(withUpright(e, null), { label: 'Upright：关闭', done: true });
    if (mode === 'guided') return this.ctx.set(withUpright(e, { mode, h: FLAT, lines: [] }), { label: 'Upright：引导式', done: true });
    const h = this.work(e, mode);
    if (!h) return this.hooks.toast(mode === 'level' ? '这张照片里找不到可以参照的直线' : '这张照片里找不到够用的竖线，可以试试「引导式」自己画');
    this.ctx.set(withUpright(e, { mode, h }), { label: `Upright：${name}`, done: true });
  }
  /** 扭曲度 has moved: Upright is worked out again, since it reads the lines after the bend is taken out of them. */
  kept(from, to) {
    if (!to?.up || !from || from.up !== to.up || valueOf(from, BEND) === valueOf(to, BEND)) return to;
    const h = this.work(to, to.up.mode);
    return h ? withUpright(to, { ...to.up, h }) : to;
  }
  setGuides(lines, sel, label) {
    const e = this.ctx.edit, h = this.work(e, 'guided', lines);
    if (!h) { this.hooks.toast('这几条线没法一起拉正，换个位置再画'); return this.place(); }
    this.sel = sel;
    this.ctx.set(withUpright(e, { mode: 'guided', h, lines }), { label, done: true });
  }
  remove(i) { this.setGuides(i < 0 ? [] : this.guides.filter((_, k) => k !== i), -1, i < 0 ? '清除引导线' : '删除引导线'); }

  // ---------- in the 几何 tab ----------
  /** The rows above the sliders: the ways of Upright, and for 引导式 its guides. */
  rows(e) {
    const on = e.up?.mode || '';
    const chip = (id, name) => el('button', { class: on === id ? 'on' : '', 'aria-pressed': on === id ? 'true' : 'false', onclick: () => this.choose(id) }, name);
    const rows = [el('div', { class: 'ed-row ed-choice' }, el('span', { class: 'ed-rowtext' }, 'Upright'),
      el('div', { class: 'ed-chips', role: 'group', 'aria-label': 'Upright' }, chip('', '关闭'), ...UPRIGHT_MODES.map((m) => chip(m.id, m.name))))];
    if (on === 'guided') {
      const n = e.up.lines.length, picked = this.sel >= 0 && this.sel < n;
      rows.push(
        el('div', { class: 'ed-row' }, el('span', { class: 'ed-rowtext' }, `引导线 ${n} / ${MAX_GUIDES}`),
          el('button', { class: 'ed-text', disabled: !picked, onclick: () => this.remove(this.sel) }, '删除选中的'),
          el('button', { class: 'ed-text tight', disabled: !n, onclick: () => this.remove(-1) }, '全部清除')),
        el('p', { class: 'ed-note' }, '在照片上沿着本该竖直或水平的线画引导线：1 条把照片转正，2 条起连倾斜一起拉正，最多 4 条。拖线两头的圆点可以再调。'));
    }
    return rows;
  }
  /** The guides are on the picture, and take its one-finger gestures, while 引导式 is on and the 几何 tab is open. */
  show(on) {
    const active = !!on && this.state?.mode === 'guided';
    if (active !== this.active) {
      if (active) this.hooks.claim();
      this.active = active; this.drag = null;
      this.layer.style.display = active ? '' : 'none';
      if (active) this.view.tool = this; else if (this.view.tool === this) this.view.tool = null;
    }
    if (active) { if (this.sel >= this.guides.length) this.sel = -1; this.place(); }
  }

  // ---------- the guides over the picture ----------
  ends(l) { return [this.view.toStage(l[0], l[1]), this.view.toStage(l[2], l[3])]; }
  place() {
    if (!this.active || !this.view.bmp || !this.view.want) return;
    const d = this.drag, f = (v) => v.toFixed(1);
    const draw = (a, b, on) => `<line class="guide${on ? ' on' : ''}" x1="${f(a[0])}" y1="${f(a[1])}" x2="${f(b[0])}" y2="${f(b[1])}"/>`
      + [a, b].map((p) => `<circle class="handle${on ? ' full' : ''}" cx="${f(p[0])}" cy="${f(p[1])}" r="6"/>`).join('');
    let out = '';
    this.guides.forEach((l, i) => {
      const e = this.ends(l);
      if (d?.moved && d.i === i) e[d.end] = d.at; // the end under the finger
      out += draw(e[0], e[1], i === this.sel);
    });
    if (d?.moved && d.i < 0 && !d.full) out += draw(d.from, d.at, true); // the guide being drawn
    this.layer.innerHTML = out;
  }

  // ---------- one finger on the picture (called by the view) ----------
  down(e) {
    const r = this.stage.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    let hit = null, body = -1;
    this.guides.forEach((l, i) => {
      const [a, b] = this.ends(l);
      [a, b].forEach((p, end) => { const dist = Math.hypot(p[0] - x, p[1] - y); if (dist <= GRAB && (!hit || dist < hit.dist)) hit = { i, end, dist }; });
      if (body < 0 && segDist(a[0], a[1], b[0], b[1], x, y) <= NEAR) body = i;
    });
    this.drag = { i: hit ? hit.i : -1, end: hit ? hit.end : 0, body, from: [x, y], at: [x, y], x0: e.clientX, y0: e.clientY, moved: false, full: !hit && this.guides.length >= MAX_GUIDES };
    if (hit && this.sel !== hit.i) { this.sel = hit.i; this.hooks.refresh(); }
    return true;
  }
  move(e) {
    const d = this.drag;
    if (!d) return;
    const r = this.stage.getBoundingClientRect();
    d.at = [e.clientX - r.left, e.clientY - r.top];
    if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) > 6) d.moved = true;
    this.place();
  }
  up(e) {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (!d.moved) { // a tap: choose the guide under the finger, or none
      const sel = d.i >= 0 ? d.i : d.body;
      if (sel !== this.sel) { this.sel = sel; this.hooks.refresh(); }
      return this.place();
    }
    const lines = this.guides.map((l) => [...l]), here = this.view.toPhoto(e.clientX, e.clientY);
    let i = d.i;
    if (i >= 0) { lines[i][d.end * 2] = here[0]; lines[i][d.end * 2 + 1] = here[1]; }
    else {
      if (d.full) { this.hooks.toast(`最多 ${MAX_GUIDES} 条引导线，先删掉一条`); return this.place(); }
      if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < SHORT) return this.place();
      i = lines.push([...this.view.toPhoto(d.x0, d.y0), ...here]) - 1;
    }
    const cut = onPhoto(lines[i]);
    if (!cut) { this.hooks.toast('引导线要画在照片上'); return this.place(); }
    lines[i] = cut;
    this.setGuides(lines, i, d.i >= 0 ? '调整引导线' : '引导线');
  }
  cancel() { this.drag = null; this.place(); }
}

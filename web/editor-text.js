// 文字 on screen: write words, drag them about, pull the corner to make them larger or turn them; and
// the panel of 边框. Both only change the edit (core/lrtype.js, core/lrframe.js); they are drawn by
// web/editor-dress.js.
import {
  MAX_TEXTS, MAX_LETTERS, FONTS, TEXT_COLOURS, TEXT_STYLES, ALIGNS, TEXT_SLIDERS, newText, textWith, placeText, sizeOf, letterPx,
} from './core/lrtype.js';
import { FRAMES, FRAME_COLOURS, FRAME_SIZE, MAX_CAPTION } from './core/lrframe.js';
import { withTexts, withFrame } from './core/lredit.js';
import { el, icon, makeSlider } from './editor-panels.js';

const GRAB = 24, SNAP = 7, SVG = 'http://www.w3.org/2000/svg';
const KEEP = ['font', 'colour', 'style', 'align', 'bold', 'upright', 'gap', 'opacity']; // the next text starts like the last one
const dayOf = (ms) => { const d = new Date(ms), two = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}.${two(d.getMonth() + 1)}.${two(d.getDate())}`; };
const chip = (name, on, act, attrs = {}) => el('button', { class: on ? 'on' : '', 'aria-pressed': on ? 'true' : 'false', onclick: act, ...attrs }, name);
const dot = (css) => el('i', { class: `ed-swatch${css ? '' : ' photo'}`, style: css ? `background:${css}` : '' });

export class TextTool {
  /**
   * @param {HTMLElement} stage  @param {import('./editor-view.js').EditorView} view
   * @param ctx the editor: ctx.edit, ctx.set(edit, {label, done}), ctx.taken() = when the photo was taken
   * @param {{sheet:(o:object)=>HTMLElement, toast:(text:string)=>void}} hooks
   */
  constructor(stage, view, ctx, hooks) {
    this.stage = stage; this.view = view; this.ctx = ctx; this.hooks = hooks;
    this.sel = null; this.active = false; this.drag = null; this.last = {};
    this.pen = document.createElement('canvas').getContext('2d'); // only measures
    this.layer = document.createElementNS(SVG, 'svg');
    this.layer.setAttribute('class', 'ed-overlay'); this.layer.style.display = 'none';
    stage.append(this.layer);
    this.panel = this.buildPanel();
  }
  get texts() { return this.ctx.edit?.texts || []; }
  get text() { return this.texts.find((t) => t.id === this.sel) || null; }
  open() { this.active = true; this.layer.style.display = ''; this.view.tool = this; if (!this.text) this.sel = this.texts.at(-1)?.id || null; }
  close() { this.active = false; this.layer.style.display = 'none'; this.view.tool = null; this.drag = null; }
  change(patch, label, done = true) {
    const t = this.text;
    if (!t) return;
    for (const k of KEEP) if (k in patch) this.last[k] = patch[k];
    this.ctx.set(withTexts(this.ctx.edit, this.texts.map((x) => (x === t ? textWith(t, patch) : x))), { label, done });
  }

  // ---------- the box around the chosen text ----------
  /** Where the picture is on screen, in the stage's pixels, and its own size. */
  frame() { const r = this.view.canvas.getBoundingClientRect(), s = this.stage.getBoundingClientRect(), c = this.view.canvas; return { x: r.left - s.left, y: r.top - s.top, w: r.width, h: r.height, k: r.width / c.width, cw: c.width, ch: c.height, sx: s.left, sy: s.top }; }
  /** A text on screen: its middle, half its width and height, its turn. */
  box(t, f = this.frame()) {
    const b = placeText(this.pen, t, f.cw, f.ch), pad = 8;
    return { x: f.x + t.x * f.w, y: f.y + t.y * f.h, a: b.w * f.k / 2 + pad, b: b.h * f.k / 2 + pad, r: t.turn * Math.PI / 180 };
  }
  place() {
    if (!this.active || !this.view.bmp) return;
    const t = this.text;
    if (!t) { this.layer.innerHTML = ''; return; }
    const f = this.frame(), q = this.box(t, f), c = Math.cos(q.r), s = Math.sin(q.r), at = (x, y) => `${(q.x + x * c - y * s).toFixed(1)},${(q.y + x * s + y * c).toFixed(1)}`;
    const [hx, hy] = at(q.a, q.b).split(',');
    const guides = this.drag?.moved ? `${t.x === 0.5 ? `<line class="link" x1="${f.x + f.w / 2}" y1="${f.y}" x2="${f.x + f.w / 2}" y2="${f.y + f.h}"/>` : ''}${t.y === 0.5 ? `<line class="link" x1="${f.x}" y1="${f.y + f.h / 2}" x2="${f.x + f.w}" y2="${f.y + f.h / 2}"/>` : ''}` : '';
    this.layer.innerHTML = `${guides}<polygon class="edge" points="${at(-q.a, -q.b)} ${at(q.a, -q.b)} ${at(q.a, q.b)} ${at(-q.a, q.b)}"/><circle class="handle" cx="${hx}" cy="${hy}" r="9"/>`;
  }
  /** Is a point of the stage on this text? */
  hit(t, x, y, f) {
    const q = this.box(t, f), dx = x - q.x, dy = y - q.y, c = Math.cos(-q.r), s = Math.sin(-q.r);
    return Math.abs(dx * c - dy * s) <= Math.max(q.a, 22) && Math.abs(dx * s + dy * c) <= Math.max(q.b, 22);
  }

  // ---------- one finger on the picture (called by the view) ----------
  down(e) {
    const f = this.frame(), x = e.clientX - f.sx, y = e.clientY - f.sy, cur = this.text;
    let how = null;
    if (cur) {
      const q = this.box(cur, f), c = Math.cos(q.r), s = Math.sin(q.r);
      if (Math.hypot(x - (q.x + q.a * c - q.b * s), y - (q.y + q.a * s + q.b * c)) <= GRAB) how = 'turn'; else if (this.hit(cur, x, y, f)) how = 'move';
    }
    const other = how ? null : [...this.texts].reverse().find((t) => this.hit(t, x, y, f));
    if (!how && !other) { // beside every text: the photo's own gestures
      if (cur) { this.sel = null; this.panel.refresh(); }
      return false;
    }
    if (other) { this.sel = other.id; this.panel.refresh(); }
    this.drag = { how: how || 'move', x, y, f, from: this.text, edit: this.ctx.edit, was: !other, moved: false };
    return true;
  }
  move(e) {
    const d = this.drag;
    if (!d) return;
    const { f, from } = d, x = e.clientX - f.sx, y = e.clientY - f.sy;
    if (!d.moved && Math.hypot(x - d.x, y - d.y) < 6) return;
    d.moved = true;
    if (d.how === 'move') {
      const snap = (v, size) => (Math.abs(v - 0.5) * size < SNAP ? 0.5 : Math.min(1, Math.max(0, v)));
      this.change({ x: snap(from.x + (x - d.x) / f.w, f.w), y: snap(from.y + (y - d.y) / f.h, f.h) }, '移动文字', false);
    } else {
      const cx = f.x + from.x * f.w, cy = f.y + from.y * f.h, short = Math.min(f.cw, f.ch);
      let turn = from.turn + (Math.atan2(y - cy, x - cx) - Math.atan2(d.y - cy, d.x - cx)) * 180 / Math.PI;
      turn = ((turn + 180) % 360 + 360) % 360 - 180;
      const right = Math.round(turn / 90) * 90;
      if (Math.abs(turn - right) < 4) turn = right;
      this.change({ size: sizeOf(letterPx(from.size, short) * Math.hypot(x - cx, y - cy) / Math.max(12, Math.hypot(d.x - cx, d.y - cy)), short), turn }, '缩放文字', false);
    }
    this.place();
  }
  up() {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (d.moved) this.ctx.set(this.ctx.edit, { label: d.how === 'move' ? '移动文字' : '缩放文字', done: true });
    else if (d.was && d.how === 'move') this.write(this.text); // a tap on the chosen text: change its words
    this.place();
  }
  cancel() { const d = this.drag; this.drag = null; if (d?.moved) this.ctx.set(d.edit, { done: false }); this.place(); }

  // ---------- words ----------
  /** Ask for words: for a text that is there, or for a new one. */
  write(t = null) {
    if (!t && this.texts.length >= MAX_TEXTS) return this.hooks.toast(`一张照片最多 ${MAX_TEXTS} 段文字`);
    const input = el('textarea', { class: 'ed-input ed-words', rows: '3', maxlength: String(MAX_LETTERS), 'aria-label': '文字内容', placeholder: '写点什么，可以换行' });
    input.value = t?.words || '';
    this.hooks.sheet({ title: t ? '改文字' : '加文字', body: input, actions: [{ label: '取消' }, { label: '完成', solid: true, act: () => { if (t && this.text === t) { if (input.value.trim()) this.change({ words: input.value }, '改文字'); else this.remove(); } else if (!t) this.add(input.value); } }] });
    input.focus();
  }
  add(words) {
    if (this.texts.length >= MAX_TEXTS) return this.hooks.toast(`一张照片最多 ${MAX_TEXTS} 段文字`);
    const spots = this.texts.filter((x) => Math.abs(x.x - 0.5) < 0.02).map((x) => x.y); // not on top of one that is there
    let y = 0.5;
    while (spots.some((v) => Math.abs(v - y) < 0.05) && y < 0.9) y += 0.1;
    let t = newText(this.texts, words, { ...this.last, y });
    if (!t) return;
    const c = this.view.canvas, b = placeText(this.pen, t, c.width, c.height), f = Math.min(1, 0.88 * c.width / b.w, 0.88 * c.height / b.h), short = Math.min(c.width, c.height);
    if (f < 1) t = textWith(t, { size: sizeOf(b.px * f, short) }); // long lines start small enough to fit
    this.sel = t.id;
    this.ctx.set(withTexts(this.ctx.edit, [...this.texts, t]), { label: '加文字', done: true });
  }
  remove() { const t = this.text; this.sel = null; if (t) this.ctx.set(withTexts(this.ctx.edit, this.texts.filter((x) => x !== t)), { label: '删除文字', done: true }); }

  buildPanel() {
    const box = el('div', { class: 'ed-type' }), head = el('div', { class: 'ed-row' }), body = el('div', { class: 'ed-body' }), kind = el('div', { class: 'ed-chips' }), colours = el('div', { class: 'ed-chips', role: 'group', 'aria-label': '文字颜色' }), style = el('div', { class: 'ed-chips' }), note = el('p', { class: 'ed-note' });
    const sliders = TEXT_SLIDERS.map((s) => makeSlider(s, this.ctx, {
      read: () => this.text?.[s.key] ?? s.def,
      write: (edit, v) => { const t = this.text; if (KEEP.includes(s.key)) this.last[s.key] = v; return t ? withTexts(edit, this.texts.map((x) => (x === t ? textWith(t, { [s.key]: v }) : x))) : edit; },
    }));
    body.append(kind, colours, style, ...sliders.map((s) => s.el), note);
    box.append(head, body);
    const update = () => { for (const s of sliders) s.update(); this.place(); };
    const refresh = () => {
      if (!this.ctx.edit) return;
      if (this.sel && !this.text) this.sel = null; // it was undone or reset away
      const t = this.text;
      head.replaceChildren(
        el('button', { class: 'ed-toggle', 'data-act': 'add-text', onclick: () => this.write() }, '加文字'),
        el('button', { class: 'ed-toggle', 'data-act': 'add-day', onclick: () => this.add(dayOf(this.ctx.taken())) }, '加日期'),
        el('button', { class: 'ed-text', disabled: !t, onclick: () => this.write(this.text) }, '改字'),
        el('button', { class: 'ed-text tight', disabled: !t, onclick: () => this.remove() }, '删除'));
      for (const n of [kind, colours, style, ...sliders.map((s) => s.el)]) n.hidden = !t;
      if (t) {
        const row = (list, key, name) => list.map((x) => chip(x.name, t[key] === x.id, () => this.change({ [key]: x.id }, name)));
        kind.replaceChildren(...row(FONTS, 'font', '字体'), chip('粗体', t.bold, () => this.change({ bold: !t.bold }, '粗体')), chip('竖排', t.upright, () => this.change({ upright: !t.upright }, '竖排')));
        colours.replaceChildren(...TEXT_COLOURS.map((c) => el('button', { class: `ed-ink${t.colour === c.id ? ' on' : ''}`, 'aria-label': c.name, 'aria-pressed': t.colour === c.id ? 'true' : 'false', title: c.name, onclick: () => this.change({ colour: c.id }, '文字颜色') }, dot(c.id))));
        style.replaceChildren(...row(TEXT_STYLES, 'style', '文字样式'), ...(t.words.includes('\n') ? row(ALIGNS, 'align', '对齐') : []));
      }
      note.textContent = t ? '拖动文字换位置，拖右下角的圆点放大、旋转，再点一下文字改内容。' : this.texts.length ? '点照片上的文字选中它。' : '写在照片上的字，随时可以再改；文字不会改动原片。';
      update();
    };
    return { el: box, refresh, live: update };
  }
}

/** 边框: which one, its colour, its width, and a line of words under a 拍立得. */
export function buildFramePanel(ctx, hooks) {
  const box = el('div', { class: 'ed-type' }), kinds = el('div', { class: 'ed-chips', role: 'group', 'aria-label': '边框' }), body = el('div', { class: 'ed-body' }), colours = el('div', { class: 'ed-chips', role: 'group', 'aria-label': '边框颜色' }), words = el('div', { class: 'ed-row' }), note = el('p', { class: 'ed-note' });
  const put = (patch, label) => ctx.set(withFrame(ctx.edit, patch && { ...(ctx.edit.frame || { size: FRAME_SIZE.def }), ...patch }), { label, done: true });
  const size = makeSlider(FRAME_SIZE, ctx, { read: (e) => e.frame?.size ?? FRAME_SIZE.def, write: (e, v) => (e.frame ? withFrame(e, { ...e.frame, size: v }) : e) });
  body.append(kinds, colours, words, size.el, note);
  box.append(body);
  const write = () => {
    const input = el('input', { class: 'ed-input', type: 'text', maxlength: String(MAX_CAPTION), 'aria-label': '边框上的字', value: ctx.edit.frame?.caption || '', enterkeyhint: 'done' });
    hooks.sheet({ title: '边框上的字', body: input, actions: [{ label: '取消' }, { label: '完成', solid: true, act: () => put({ caption: input.value }, '边框上的字') }] });
    input.focus();
  };
  const refresh = () => {
    if (!ctx.edit) return;
    const f = ctx.edit.frame || null;
    kinds.replaceChildren(chip('无', !f, () => put(null, '去掉边框')), ...FRAMES.map((x) => chip(x.name, f?.type === x.id, () => put({ type: x.id }, `边框「${x.name}」`), { 'data-frame': x.id })));
    for (const n of [colours, size.el]) n.hidden = !f;
    words.hidden = f?.type !== 'instant';
    colours.replaceChildren(...FRAME_COLOURS.map((c) => chip([dot(c.css), c.name], f?.colour === c.id, () => put({ colour: c.id }, '边框颜色'), { 'data-colour': c.id })));
    words.replaceChildren(el('button', { class: 'ed-toggle', onclick: write }, f?.caption ? '改字' : '写一行字'), el('button', { class: 'ed-toggle', onclick: () => put({ caption: dayOf(ctx.taken()) }, '边框上的字') }, '写日期'),
      el('button', { class: 'ed-text', disabled: !f?.caption, onclick: () => put({ caption: '' }, '去掉边框上的字') }, '去掉字'));
    note.textContent = f ? '边框加在照片外面，照片本身不会变小。' : '选一种边框。竖版 3:4 适合发小红书，方形适合发朋友圈。';
    size.update();
  };
  return { el: box, refresh, live: () => size.update() };
}

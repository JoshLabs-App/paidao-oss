// 蒙版 on screen: the list of masks, the handles of the chosen one over the picture (a brush to
// paint with, two points for a 线性渐变, a ring for a 径向渐变, a tap to pick a colour or a
// brightness; 选择主体 has none, the people in the photo are found for it) and its sliders.
// A mask may be put together from several selections (添加 / 减去 / 相交): one of them is the
// chosen one, and the handles and the shape sliders are its own.
// What a mask is and how it is drawn is core/lrmask.js.
import { MASK_TYPES, MAX_MASKS, MAX_PARTS, PART_OPS, LOCAL_PANELS, isRange, newMask, maskWith, maskValue, partsOf, partWith, withPart, withoutPart, subjectShape } from './core/lrmask.js';
import { newEdit } from './core/lredit.js';
import { findPeople } from './detector.js';
import { el, icon, makeSlider, RAILS } from './editor-panels.js';

const GRAB = 26; // how near a finger has to be to take hold of a handle, in screen pixels
const TURN = 26; // how far the turning handle of a 径向渐变 stands off its rim, in screen pixels
const S = (key, name, min, max, def) => ({ key, name, min, max, step: 1, digits: 0, def });
const BRUSH = [S('size', '大小', 1, 100, 30), S('feather', '羽化', 0, 100, 50), S('flow', '流量', 1, 100, 100)];
const SHAPE = {
  radial: [S('feather', '羽化', 0, 100, 50)],
  lum: [S('lo', '最暗', 0, 100, 0), S('hi', '最亮', 0, 100, 100), S('soft', '过渡', 0, 100, 20)],
  color: [S('tol', '容差', 0, 100, 50)],
};
const AMOUNT = S('amount', '数量', 0, 100, 100);
const RAIL = { LocalTemperature: RAILS.IncrementalTemperature, LocalTint: RAILS.IncrementalTint };
const OP_ICON = { add: 'plus', sub: 'minus', and: 'cross' };
const ABOUT = {
  subject: ['自动选中照片里的人', '红色是找到的人。点「反相」改成只动背景。边上没选准的地方，点「添加」或「减去」用画笔补。'],
  brush: ['用手指涂出范围', '在照片上涂出要改的地方，涂多了点「擦除」再涂掉。两指可以放大和移动照片。'],
  linear: ['从一边到另一边渐渐变化，适合天空和地面', '实心圆点那一侧效果最强，到空心圆点渐渐没有。拖圆点改方向和宽窄，拖中间的方块整体移动。'],
  radial: ['一个圆或椭圆，适合人脸和主体', '拖中间移动，拖四边的圆点改大小，拖伸出去的小圆圈转方向。圈里是要改的地方，点「反相」改成圈外。'],
  color: ['选中和某个颜色相近的地方', '点一下照片上的颜色，和它相近的地方都会被选中；「容差」越大选得越宽。'],
  lum: ['选中某一段明暗，比如只动高光', '点一下照片，按那里的亮度来选；也可以直接拖「最暗」「最亮」定范围。'],
};
const typeName = (type) => MASK_TYPES.find((t) => t.id === type)?.name || '蒙版';
const brushRadius = (size) => 4 + 0.6 * size; // on screen, in pixels: the brush keeps its size when the picture is zoomed
const FIND_LONG = 1024; // the photo is handed to the person finder this small: plenty for it, and light on the phone
/** 选择主体: the people in a photo as the shape of a mask, or null when there is nobody in it. */
async function subjectOf(bmp) {
  const k = Math.min(1, FIND_LONG / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return subjectShape(await findPeople(c), bmp.width, bmp.height);
}

export class MaskTool {
  /**
   * @param {HTMLElement} stage
   * @param {import('./editor-view.js').EditorView} view
   * @param {{edit:object, set:(edit:object, o:{label?:string, done?:boolean})=>void}} ctx the editor
   * @param {{sheet:(o:object)=>void, toast:(text:string, ms?:number)=>void, draw:()=>void, status:(text:string)=>void}} hooks draw = draw the picture again
   */
  constructor(stage, view, ctx, hooks) {
    this.stage = stage; this.view = view; this.ctx = ctx; this.hooks = hooks;
    this.sel = null; this.part = 0; this.tab = 'shape'; this.brush = { size: 30, feather: 50, flow: 100, erase: false }; this.drag = null; this.cursor = null; this.finding = null;
    this.layer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.layer.setAttribute('class', 'ed-overlay');
    this.layer.setAttribute('aria-hidden', 'true');
    this.layer.style.display = 'none';
    stage.append(this.layer);
    this.panel = this.buildPanel();
  }
  get masks() { return this.ctx.edit?.masks || []; }
  get mask() { return this.masks.find((m) => m.id === this.sel) || null; }
  /** The chosen selection of the chosen mask: {type, op, g}, or null. */
  get cur() { const m = this.mask; return m ? partsOf(m)[Math.min(this.part, m.more.length)] : null; }
  open() { this.active = true; this.layer.style.display = ''; this.view.tool = this; if (!this.mask) this.pick(this.masks.at(-1)?.id || null); this.place(); }
  close() { this.active = false; this.layer.style.display = 'none'; this.view.tool = null; this.drag = null; }
  pick(id) { this.sel = id; this.part = 0; }
  /** The mask to show in red: while its shape is being worked on, and until it changes anything. */
  shown() {
    const m = this.active ? this.mask : null;
    return m && m.on && (this.tab === 'shape' || this.drag?.what || !Object.keys(m.v).length) ? m.id : null;
  }
  withMasks(masks) { return newEdit({ ...this.ctx.edit, masks }); }
  swapped(next) { const m = this.mask; return m ? this.withMasks(this.masks.map((x) => (x === m ? next : x))) : this.ctx.edit; }
  patched(patch) { const m = this.mask; return m ? this.swapped(maskWith(m, patch)) : this.ctx.edit; }
  change(patch, label, done = true) { if (this.mask) this.ctx.set(this.patched(patch), { label, done }); }
  /** Change the shape of the chosen selection. */
  reshape(g, label, done = true) { const m = this.mask; if (m) this.ctx.set(this.swapped(partWith(m, Math.min(this.part, m.more.length), { g })), { label, done }); }

  /** The part of the picture that can be seen, in screen coordinates. */
  visible() {
    const c = this.view.canvas.getBoundingClientRect(), s = this.stage.getBoundingClientRect();
    const x = Math.max(c.left, s.left), y = Math.max(c.top, s.top), w = Math.min(c.right, s.right) - x, h = Math.min(c.bottom, s.bottom) - y;
    return { x, y, w: Math.max(1, w), h: Math.max(1, h) };
  }
  /** Where a new selection starts out: in the middle of what can be seen. */
  shapeFor(type, shape) {
    const v = this.view, a = this.visible(), fit = (p) => p.map((x) => Math.min(1, Math.max(0, x)));
    if (type === 'linear') { const [x1, y1] = fit(v.toPhoto(a.x + a.w / 2, a.y + a.h * 0.3)), [x2, y2] = fit(v.toPhoto(a.x + a.w / 2, a.y + a.h * 0.7)); return { x1, y1, x2, y2 }; }
    if (type === 'radial') { const [cx, cy] = fit(v.toPhoto(a.x + a.w / 2, a.y + a.h / 2)), R = 0.3 * Math.min(a.w, a.h) / v.photoScale(); return { cx, cy, rx: R / v.bmp.width, ry: R / v.bmp.height }; }
    if (type === 'lum') return { lo: 60, hi: 100, soft: 20 };
    if (type === 'color') return { rgb: v.sample(a.x + a.w / 2, a.y + a.h / 2, this.ctx.edit) || [128, 128, 128], tol: 50 };
    return type === 'subject' ? shape : {};
  }
  add(type, shape) {
    if (this.masks.length >= MAX_MASKS) return this.hooks.toast(`一张照片最多 ${MAX_MASKS} 个蒙版`, 1800);
    if (type === 'subject' && !shape) return this.findSubject((s) => this.add(type, s));
    const m = newMask(type, this.masks, this.shapeFor(type, shape));
    this.pick(m.id); this.tab = 'shape';
    this.ctx.set(this.withMasks([...this.masks, m]), { label: `新建蒙版：${typeName(type)}`, done: true });
  }
  /** One more selection for the chosen mask: added to it, taken away from it or crossed with it. */
  addPart(type, op, shape) {
    if (!this.mask) return;
    if (type === 'subject' && !shape) return this.findSubject((s) => this.addPart(type, op, s));
    const next = withPart(this.mask, type, op, this.shapeFor(type, shape));
    if (!next) return this.hooks.toast(isRange(type) ? '一个蒙版里只能有一个范围（颜色或亮度）' : `一个蒙版最多 ${MAX_PARTS} 块选区`, 2400);
    const edit = this.swapped(next);
    this.part = next.more.length; this.tab = 'shape';
    this.ctx.set(edit, { label: `${PART_OPS.find((o) => o.id === op).name}：${typeName(type)}`, done: true });
  }
  /** Is 选择主体 at work on the photo that is open? */
  get looking() { return !!this.finding && this.finding === this.view.bmp; }
  /**
   * 选择主体 (and 模糊, which needs the same): look for the people in the photo, then hand their shape on.
   * Nobody found = a word about it (`nobody`) and nothing else; `after` is called when the looking is over either way.
   */
  async findSubject(then, nobody = '没在这张照片里找到人。「选择主体」只认人，别的可以用画笔或径向渐变来选。', after = null) {
    const bmp = this.view.bmp;
    if (!bmp || this.finding === bmp) return;
    this.finding = bmp;
    this.hooks.status('正在找照片里的人…');
    this.panel.refresh();
    let shape = null, failed = false;
    try { shape = await subjectOf(bmp); } catch (e) { console.error(e); failed = true; }
    if (this.finding === bmp) this.finding = null;
    if (this.view.bmp !== bmp || !this.ctx.edit) return; // that photo was closed in the meantime
    this.hooks.status('');
    if (shape) { then(shape); return after?.(); }
    this.hooks.toast(failed ? '识别没有加载成功。这一步要联网，连上网再点一次。' : nobody, 4200);
    this.panel.refresh();
    after?.();
  }
  chooseType() {
    this.hooks.sheet({ title: '新建蒙版', note: '蒙版只改照片的一部分：先定范围，再调这一块的亮度和颜色。', items: MASK_TYPES.map((t) => ({ label: t.name, sub: ABOUT[t.id][0], act: () => this.add(t.id) })) });
  }
  choosePart(op) {
    const ranged = partsOf(this.mask).some((p) => isRange(p.type));
    this.hooks.sheet({
      title: op === 'sub' ? '从这个蒙版减去' : '添加到这个蒙版',
      note: op === 'sub' ? '再选一块，从这个蒙版已有的范围里去掉。' : '再选一块，并进这个蒙版已有的范围。',
      items: MASK_TYPES.filter((t) => !(ranged && isRange(t.id))).map((t) => ({ label: t.name, sub: ABOUT[t.id][0], act: () => this.addPart(t.id, op) })),
    });
  }

  // ---------- the handles over the picture ----------
  /** A 径向渐变 in the photo's own pixels: its two half axes as steps in the photo (fractions), and a point's place along them. */
  ring(g) {
    const bw = this.view.bmp.width, bh = this.view.bmp.height, t = (g.angle || 0) * Math.PI / 180, co = Math.cos(t), si = Math.sin(t);
    return { bw, bh, ax: [co * g.rx, si * g.rx * bw / bh], ay: [-si * g.ry * bh / bw, co * g.ry], along: (u, v) => { const x = (u - g.cx) * bw, y = (v - g.cy) * bh; return [x * co + y * si, y * co - x * si, x, y]; } };
  }
  /** The chosen selection's handles: [{x, y, what}] in the stage's pixels. */
  handles(p) {
    const at = (u, v, what) => { const [x, y] = this.view.toStage(u, v); return { x, y, what }; }, g = p.g;
    if (p.type === 'linear') return [at(g.x1, g.y1, 'p1'), at(g.x2, g.y2, 'p2'), at((g.x1 + g.x2) / 2, (g.y1 + g.y2) / 2, 'mid')];
    if (p.type === 'radial') {
      const { ax, ay } = this.ring(g), mid = at(g.cx, g.cy, 'mid'), top = at(g.cx - ay[0], g.cy - ay[1], 'ry'), d = Math.hypot(top.x - mid.x, top.y - mid.y) || 1;
      return [mid, at(g.cx + ax[0], g.cy + ax[1], 'rx'), at(g.cx - ax[0], g.cy - ax[1], 'rx'), at(g.cx + ay[0], g.cy + ay[1], 'ry'), top, { x: top.x + (top.x - mid.x) / d * TURN, y: top.y + (top.y - mid.y) / d * TURN, what: 'turn' }];
    }
    return [];
  }
  place() {
    if (!this.active || !this.view.bmp || !this.view.want) return;
    const m = this.mask, p = this.cur;
    let out = '';
    if (m && m.on && this.tab === 'shape') {
      const h = this.handles(p), dot = (q, cls = '') => `<circle class="handle ${cls}" cx="${q.x}" cy="${q.y}" r="7"/>`;
      if (p.type === 'linear') {
        const [a, b, c] = h, d = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = -(b.y - a.y) / d * 4000, ny = (b.x - a.x) / d * 4000;
        out += `<line class="edge" x1="${a.x - nx}" y1="${a.y - ny}" x2="${a.x + nx}" y2="${a.y + ny}"/><line class="edge dim" x1="${b.x - nx}" y1="${b.y - ny}" x2="${b.x + nx}" y2="${b.y + ny}"/>`;
        out += `<line class="link" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>${dot(a, 'full')}${dot(b)}<rect class="handle" x="${c.x - 6}" y="${c.y - 6}" width="12" height="12"/>`;
      }
      if (p.type === 'radial') {
        const { ax, ay } = this.ring(p.g), pts = [], top = h[4], turn = h[5];
        for (let i = 0; i < 72; i++) { const t = i / 72 * 2 * Math.PI, [x, y] = this.view.toStage(p.g.cx + Math.cos(t) * ax[0] + Math.sin(t) * ay[0], p.g.cy + Math.cos(t) * ax[1] + Math.sin(t) * ay[1]); pts.push(`${x.toFixed(1)},${y.toFixed(1)}`); }
        out += `<polygon class="edge" points="${pts.join(' ')}"/><line class="link" x1="${top.x}" y1="${top.y}" x2="${turn.x}" y2="${turn.y}"/>${dot(h[0], 'full')}${h.slice(1, 5).map((q) => dot(q)).join('')}<circle class="handle turn" cx="${turn.x}" cy="${turn.y}" r="5"/>`;
      }
      if (p.type === 'brush' && this.cursor) out += `<circle class="brush${this.brush.erase ? ' erase' : ''}" cx="${this.cursor[0]}" cy="${this.cursor[1]}" r="${brushRadius(this.brush.size)}"/>`;
    }
    this.layer.innerHTML = out;
  }

  // ---------- one finger on the picture (called by the view; true = this tool takes the gesture) ----------
  down(e) {
    const m = this.mask, p = this.cur;
    if (!m || !m.on || this.tab !== 'shape' || p.type === 'subject') return false; // 选择主体 has nothing to drag: the picture's own gestures
    const r = this.stage.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const d = this.drag = { x: e.clientX, y: e.clientY, moved: false, edit: this.ctx.edit, from: m, part: Math.min(this.part, m.more.length), type: p.type, g: p.g, at: this.view.toPhoto(e.clientX, e.clientY), what: null };
    let best = GRAB;
    for (const h of this.handles(p)) { const dist = Math.hypot(h.x - x, h.y - y); if (dist < best) { best = dist; d.what = h.what; } }
    if (!d.what && p.type === 'radial') { const ring = this.ring(p.g), [a, b] = ring.along(d.at[0], d.at[1]); if (Math.hypot(a / (p.g.rx * ring.bw), b / (p.g.ry * ring.bh)) < 1) d.what = 'mid'; }
    if (p.type === 'brush') {
      d.what = 'paint';
      const long = Math.max(this.view.bmp.width, this.view.bmp.height);
      d.stroke = { r: brushRadius(this.brush.size) / (this.view.photoScale() * long), feather: this.brush.feather, flow: this.brush.flow, erase: this.brush.erase, pts: [...d.at] };
      d.last = [e.clientX, e.clientY];
      this.cursor = [x, y];
      this.paint(false);
    }
    if (!d.what && (p.type === 'linear' || p.type === 'radial')) { this.drag = null; return false; } // beside the handles: the picture's own gestures
    this.place();
    return true;
  }
  paint(done) {
    const d = this.drag;
    this.ctx.set(this.withMasks(this.masks.map((x) => (x.id === d.from.id ? partWith(d.from, d.part, { g: { strokes: [...d.g.strokes, d.stroke] } }) : x))), { label: d.stroke.erase ? '擦除' : '画笔', done });
  }
  move(e) {
    const d = this.drag;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
    d.moved = true;
    const [u, v] = this.view.toPhoto(e.clientX, e.clientY), du = u - d.at[0], dv = v - d.at[1], g = d.g;
    if (d.what === 'paint') {
      const r = this.stage.getBoundingClientRect();
      this.cursor = [e.clientX - r.left, e.clientY - r.top];
      if (Math.hypot(e.clientX - d.last[0], e.clientY - d.last[1]) >= Math.max(2, brushRadius(this.brush.size) * 0.15) && d.stroke.pts.length < 1600) {
        d.stroke = { ...d.stroke, pts: [...d.stroke.pts, u, v] }; d.last = [e.clientX, e.clientY];
        this.paint(false);
      }
    } else if (d.what === 'p1') this.reshape({ x1: g.x1 + du, y1: g.y1 + dv }, '线性渐变', false);
    else if (d.what === 'p2') this.reshape({ x2: g.x2 + du, y2: g.y2 + dv }, '线性渐变', false);
    else if (d.what === 'mid' && d.type === 'linear') this.reshape({ x1: g.x1 + du, y1: g.y1 + dv, x2: g.x2 + du, y2: g.y2 + dv }, '线性渐变', false);
    else if (d.what === 'mid') this.reshape({ cx: g.cx + du, cy: g.cy + dv }, '径向渐变', false);
    else if (d.what) { // a 径向渐变's rim: measured along its own axes, so it keeps its turn
      const ring = this.ring(g), [a, b, x, y] = ring.along(u, v);
      if (d.what === 'rx') this.reshape({ rx: Math.abs(a) / ring.bw }, '径向渐变', false);
      else if (d.what === 'ry') this.reshape({ ry: Math.abs(b) / ring.bh }, '径向渐变', false);
      else {
        let t = ((Math.atan2(y, x) * 180 / Math.PI + 90 + 180) % 360 + 360) % 360 - 180; // the handle stands on the upper end of the upright axis
        for (const s of [-180, -90, 0, 90, 180]) if (Math.abs(t - s) < 3) t = s; // upright and level are easy to find
        this.reshape({ angle: Math.round(t) }, '径向渐变', false);
      }
    }
    this.place();
  }
  up(e) {
    const d = this.drag, m = this.mask;
    this.drag = null;
    if (!d || !m) return;
    if (d.what === 'paint') { this.drag = d; this.paint(true); this.drag = null; this.cursor = null; return this.place(); }
    if (d.what) { if (d.moved) this.ctx.set(this.ctx.edit, { label: d.type === 'linear' ? '线性渐变' : '径向渐变', done: true }); else this.hooks.draw(); return; }
    if (d.moved) return;
    const c = this.view.sample(e.clientX, e.clientY, this.ctx.edit); // a tap: take the colour or the brightness there
    if (!c) return;
    if (d.type === 'color') this.reshape({ rgb: c }, '取颜色');
    if (d.type === 'lum') { const y = (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 2.55; this.reshape({ lo: Math.max(0, Math.round(y - 15)), hi: Math.min(100, Math.round(y + 15)) }, '取亮度'); }
  }
  cancel() { const d = this.drag; this.drag = null; this.cursor = null; if (d?.what) this.ctx.set(d.edit, { done: false }); this.place(); }

  // ---------- the panel ----------
  buildPanel() {
    const box = el('div', { class: 'ed-mask' }), chips = el('div', { class: 'ed-chips ed-maskchips' }), tabs = el('div', { class: 'ed-tabs', role: 'tablist' }), body = el('div', { class: 'ed-body' });
    box.append(chips, tabs, body);
    const slider = (spec, read, patch) => makeSlider(spec, this.ctx, { rail: RAIL[spec.key], read: () => (this.mask ? read(this.mask) : spec.def), write: (edit, v) => (this.mask ? this.patched(patch(v, this.mask)) : edit) });
    const local = Object.fromEntries(LOCAL_PANELS.map((p) => [p.id, p.sliders.map((spec) => slider(spec, (m) => maskValue(m, spec.key), (v) => ({ v: { [spec.key]: v } })))]));
    const shape = Object.fromEntries(Object.entries(SHAPE).map(([type, list]) => [type, list.map((spec) => makeSlider(spec, this.ctx, {
      read: () => this.cur?.g[spec.key] ?? spec.def,
      write: (edit, v) => { const m = this.mask, g = this.cur?.g; return m ? this.swapped(partWith(m, Math.min(this.part, m.more.length), { g: { [spec.key]: spec.key === 'lo' ? Math.min(v, g.hi) : spec.key === 'hi' ? Math.max(v, g.lo) : v } })) : edit; },
    }))]));
    const brush = BRUSH.map((spec) => makeSlider(spec, this.ctx, { read: () => this.brush[spec.key], write: (edit, v) => { this.brush[spec.key] = v; return edit; } }));
    const amount = slider(AMOUNT, (m) => m.amount, (v) => ({ amount: v }));
    const toggle = (name, on, act) => el('button', { class: `ed-toggle${on ? ' on' : ''}`, 'aria-pressed': on ? 'true' : 'false', onclick: act }, name);
    let shownSliders = [];
    const refresh = () => {
      if (!this.ctx.edit) return;
      if (!this.mask) this.pick(this.masks.at(-1)?.id || null); // the chosen one was undone or reset away
      const m = this.mask;
      chips.replaceChildren(
        el('button', { class: 'ed-add', 'aria-label': '新建蒙版', disabled: this.looking, onclick: () => this.chooseType() }, icon('plus'), '新建'),
        ...this.masks.map((x) => el('button', { class: `${x === m ? 'on' : ''}${x.on ? '' : ' off'}`, 'aria-pressed': x === m ? 'true' : 'false', onclick: () => { this.pick(x.id); this.panel.refresh(); this.hooks.draw(); } }, x.name)),
      );
      tabs.hidden = !m;
      shownSliders = [];
      const finding = this.looking ? [el('p', { class: 'ed-note', role: 'status' }, '正在找照片里的人。要先加载识别模型，稍等几秒…')] : [];
      if (!m) { body.replaceChildren(...(finding.length ? finding : [el('p', { class: 'ed-note' }, `蒙版只改照片的一部分。点「新建」选一种：${MASK_TYPES.map((t) => t.name).join('、')}。`)])); return this.place(); }
      this.part = Math.min(this.part, m.more.length); // a selection was undone away
      const parts = partsOf(m), p = parts[this.part], at = this.part;
      const go = (id) => () => { this.tab = id; body.scrollTop = 0; this.panel.refresh(); this.hooks.draw(); };
      tabs.replaceChildren(
        el('button', { class: this.tab === 'shape' ? 'on' : '', role: 'tab', 'aria-selected': this.tab === 'shape' ? 'true' : 'false', 'data-tab': 'shape', onclick: go('shape') }, '选区'),
        ...LOCAL_PANELS.map((q) => el('button', { class: `${q.id === this.tab ? 'on' : ''}${q.sliders.some((s) => maskValue(m, s.key)) ? ' changed' : ''}`, role: 'tab', 'aria-selected': q.id === this.tab ? 'true' : 'false', 'data-tab': q.id, onclick: go(q.id) }, q.name)),
      );
      const rows = [...finding];
      if (this.tab === 'shape') {
        rows.push(el('div', { class: 'ed-row' },
          toggle('反相', m.invert, () => this.change({ invert: !m.invert }, '反相')),
          toggle('隐藏', !m.on, () => this.change({ on: !m.on }, m.on ? '隐藏蒙版' : '显示蒙版')),
          el('button', { class: 'ed-text', onclick: () => { this.sel = null; this.ctx.set(this.withMasks(this.masks.filter((x) => x !== m)), { label: `删除${m.name}`, done: true }); } }, '删除蒙版')));
        const full = parts.length >= MAX_PARTS || this.looking;
        rows.push(el('div', { class: 'ed-chips ed-parts', 'aria-label': '这个蒙版的选区' },
          ...parts.map((q, i) => el('button', { class: i === at ? 'on' : '', 'aria-pressed': i === at ? 'true' : 'false', 'aria-label': `${i ? PART_OPS.find((o) => o.id === q.op).name : ''}${typeName(q.type)}`, onclick: () => { this.part = i; this.panel.refresh(); this.hooks.draw(); } }, i ? icon(OP_ICON[q.op]) : null, typeName(q.type))),
          el('button', { class: 'ed-add', disabled: full, onclick: () => this.choosePart('add') }, icon('plus'), '添加'),
          el('button', { class: 'ed-add', disabled: full, onclick: () => this.choosePart('sub') }, icon('minus'), '减去')));
        if (parts.length > 1) {
          rows.push(el('div', { class: 'ed-row' },
            ...(at ? PART_OPS.map((o) => toggle(o.name, p.op === o.id, () => this.ctx.set(this.swapped(partWith(m, at, { op: o.id })), { label: `${o.name}：${typeName(p.type)}`, done: true }))) : [el('span', { class: 'ed-rowtext' }, '第一块选区')]),
            el('button', { class: 'ed-text', onclick: () => { const edit = this.swapped(withoutPart(m, at)); this.part = Math.max(0, at - 1); this.ctx.set(edit, { label: `去掉${typeName(p.type)}`, done: true }); } }, '去掉这一块')));
        }
        if (p.type === 'brush') {
          rows.push(el('div', { class: 'ed-row' },
            toggle('涂抹', !this.brush.erase, () => { this.brush.erase = false; this.panel.refresh(); }),
            toggle('擦除', this.brush.erase, () => { this.brush.erase = true; this.panel.refresh(); }),
            el('button', { class: 'ed-text', disabled: !p.g.strokes.length, onclick: () => this.reshape({ strokes: [] }, '清空画笔') }, '清空')));
          shownSliders.push(...brush);
        }
        if (p.type === 'color') rows.push(el('div', { class: 'ed-row' }, el('i', { class: 'ed-picked', style: `background: rgb(${p.g.rgb.join(',')})` }), el('span', { class: 'ed-rowtext' }, '选中的颜色')));
        shownSliders.push(...(shape[p.type] || []), amount);
      } else shownSliders.push(...local[this.tab]);
      for (const s of shownSliders) { s.update(); rows.push(s.el); }
      if (this.tab === 'shape') rows.push(el('p', { class: 'ed-note' }, ABOUT[p.type][1]));
      body.replaceChildren(...rows);
      this.place();
    };
    this.panel = { el: box, refresh, live: () => { for (const s of shownSliders) s.update(); this.place(); } };
    return this.panel;
  }
}

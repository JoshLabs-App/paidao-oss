// The 编辑 panels of the photo editor: the slider (one component for every slider in the app),
// the row of picture buttons (presets, profiles), 亮度 / 颜色 (with 白平衡) / 效果 / 细节 / 配置文件,
// 曲线, 混色 and 颜色分级. Names, order and gestures follow Lightroom:
// drag a slider to change it, tap beside the knob for one step, double-tap to put it back.
// What the sliders mean is core/lredit.js; this file only shows them and reports changes.
import { curveTable } from './core/lrmodel.js';
import { PRESETS } from './core/color.js';
import {
  PANELS, EDIT_DEFAULTS, MIX_BANDS, MIX_KINDS, mixKey, mixSlider, GRADE_RANGES, GRADE_SLIDERS, CURVE_KEYS,
  valueOf, withValue, withValues, withCurve, curveOf, groupEdited, AUTO_KEYS, autoIsOn, newEdit, withProfile, frameOf,
  withBlur, PRESET_AMOUNT,
} from './core/lredit.js';
import { LIVE_TABS, amountKind, amountOn, withAmount } from './core/lrtune.js';
import { filterOf } from './core/lrextra.js';
import { profileKey } from './core/lutprofile.js';
import { BLUR_SHAPES, BLUR_DEFAULTS } from './core/lrblur.js';
import { VIDEO_TABS, VIDEO_OFF } from './core/lrvideo.js';

/** Make an element: el('div', {class: 'x', onclick: f}, child, 'text'). */
export function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) e[k] = v; else if (k === 'hidden') e.hidden = !!v; else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter((k) => k != null && k !== false));
  return e;
}
const ICONS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  undo: '<path d="M8.5 6.5L4 11l4.5 4.5M4.5 11H14a5 5 0 010 10h-3"/>',
  redo: '<path d="M15.5 6.5L20 11l-4.5 4.5M19.5 11H10a5 5 0 000 10h3"/>',
  share: '<path d="M12 15V4M8 8l4-4 4 4M5 13v6.5h14V13"/>',
  more: '<circle cx="12" cy="5.5" r="1.1" fill="currentColor"/><circle cx="12" cy="12" r="1.1" fill="currentColor"/><circle cx="12" cy="18.5" r="1.1" fill="currentColor"/>',
  presets: '<circle cx="9.5" cy="12" r="5.6"/><circle cx="14.5" cy="12" r="5.6"/>',
  crop: '<path d="M7 3v14h14M3 7h14v14"/>',
  edit: '<path d="M4 7h8.5M17.5 7H20M4 12h2.5M11.5 12H20M4 17h10.5M19.5 17h.5"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="12" r="2.2"/><circle cx="17" cy="17" r="2.2"/>',
  ai: '<path d="M4 20L14.5 9.5M12.6 7.6l3.8 3.8M18 3v4M16 5h4M6.5 4.5v3M5 6h3M19.5 14.5v3M18 16h3"/>',
  person: '<rect x="5" y="3.5" width="14" height="17"/><circle cx="12" cy="10" r="2.8"/><path d="M7.5 20c.4-3 2-4.6 4.5-4.6s4.1 1.6 4.5 4.6"/>',
  pen: '<path d="M4.5 19.5l1-4.2L16.2 4.6a1.6 1.6 0 0 1 2.3 0l.9.9a1.6 1.6 0 0 1 0 2.3L8.7 18.5zM14.4 6.4l3.2 3.2"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  trash: '<path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13"/>',
  paste: '<path d="M9 5.5H5.5v15h13v-15H15M9 3.5h6v4H9zM9 12h6M9 16h6"/>',
  save: '<path d="M12 4v11M8 11l4 4 4-4M5 13v6.5h14V13"/>',
  photos: '<rect x="3.5" y="7" width="14" height="13"/><path d="M7 4h13.5v12.5M4 17l4-4 3 3 2.5-2.5 4 4"/>',
  pose: '<circle cx="12" cy="4.6" r="2.1"/><path d="M12 6.8v7.2M12 9l-5 3.2M12 9l4.6-3.4M12 14l-3.2 6.5M12 14l3.2 6.5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  minus: '<path d="M5.5 12h13"/>',
  cross: '<circle cx="9" cy="12" r="5.5"/><circle cx="15" cy="12" r="5.5"/>',
  rotl: '<path d="M4.5 12.5a7.5 7.5 0 107.5-7.5H7M10 2L7 5l3 3"/>',
  rotr: '<path d="M19.5 12.5A7.5 7.5 0 1112 5h5M14 2l3 3-3 3"/>',
  fliph: '<path d="M12 3v18M8.5 7.5L4 12l4.5 4.5zM15.5 7.5L20 12l-4.5 4.5z"/>',
  flipv: '<path d="M3 12h18M7.5 8.5L12 4l4.5 4.5zM7.5 15.5L12 20l4.5-4.5z"/>',
  swap: '<path d="M4 8h13l-3-3M20 16H7l3 3"/>',
  chevron: '<path d="M9 5l7 7-7 7"/>',
  masks: '<circle cx="12" cy="12" r="8.2" stroke-dasharray="2.1 2.2"/><circle cx="12" cy="12" r="2.6"/>',
  heal: '<rect x="2.6" y="8.4" width="18.8" height="7.2" rx="3.6" transform="rotate(-45 12 12)"/><path d="M9.6 9.6l4.8 4.8M14.4 9.6l-4.8 4.8" transform="rotate(45 12 12)"/>',
  portrait: '<path d="M5.6 10.4C5.6 6 8.3 3.4 12 3.4s6.4 2.6 6.4 7c0 5.4-3.2 10.2-6.4 10.2S5.6 15.8 5.6 10.4z"/><path d="M8.6 10.8h1.6M13.8 10.8h1.6M9.8 15.4c1.3 1 3.1 1 4.4 0"/>',
  text: '<path d="M5 7.5V5h14v2.5M12 5v14M9 19h6"/>',
  frame: '<rect x="3.5" y="3.5" width="17" height="17"/><rect x="7" y="7" width="10" height="10"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z"/>',
  pause: '<path d="M8.5 5.5v13M15.5 5.5v13"/>',
  trim: '<path d="M8 5H5v14h3M16 5h3v14h-3M9.5 12h5"/>',
  dropper: '<path d="M13.2 6.8l4 4M11.6 8.4l-7.1 7.1-.9 4.9 4.9-.9 7.1-7.1M14.6 5.4l1.7-1.7a2.3 2.3 0 013.2 0l.8.8a2.3 2.3 0 010 3.2l-1.7 1.7z"/>',
};
/** A single-colour line icon (follows the text colour). */
export const icon = (name) => { const s = el('span', { class: 'ed-icon', 'aria-hidden': 'true' }); s.innerHTML = `<svg viewBox="0 0 24 24">${ICONS[name] || ''}</svg>`; return s; };

/** Give a box other rows. The slider that has the keyboard keeps it, or the arrow keys would work only once. */
function fillRows(box, rows) {
  const had = box.contains(document.activeElement) ? document.activeElement : null;
  box.replaceChildren(...rows);
  if (had && had !== document.activeElement && box.contains(had)) had.focus({ preventScroll: true });
}

const TAP_MS = 320;
export const RAILS = {
  IncrementalTemperature: 'linear-gradient(90deg, #4a78c8, #b9b4a8 50%, #d9a441)',
  IncrementalTint: 'linear-gradient(90deg, #5aa35a, #b9b4a8 50%, #b45aa8)',
};

/**
 * The slider. @param spec {key,name,min,max,step,digits,def,sub?} from core/lredit.js
 * @param ctx the editor: ctx.edit (the edit on screen) and ctx.set(edit, {label, done})
 * @param {{read?:(edit)=>number, write?:(edit,v)=>object, rail?:string, label?:string, format?:(v:number)=>string}} [o]
 *   format: what the value shows as, when it is not the number itself (the camera's 专业 items: 「1/250」)
 * @returns {{el:HTMLElement, update:()=>void}}
 */
export function makeSlider(spec, ctx, o = {}) {
  const read = o.read || ((e) => valueOf(e, spec.key)), write = o.write || ((e, v) => withValue(e, spec.key, v));
  const label = o.label || spec.name, span = spec.max - spec.min, frac = (v) => (Math.min(spec.max, Math.max(spec.min, v)) - spec.min) / span;
  const fmt = o.format || ((v) => `${spec.min < 0 && v > 0 ? '+' : ''}${v.toFixed(spec.digits)}`);
  const snap = (v) => Number((Math.round(Math.min(spec.max, Math.max(spec.min, v)) / spec.step) * spec.step).toFixed(Math.max(spec.digits, 2)));
  const val = el('span', { class: 'ed-slider-val' }), fill = el('i', { class: 'ed-fill' }), thumb = el('i', { class: 'ed-thumb' });
  const rail = el('i', { class: 'ed-rail' });
  if (o.rail || RAILS[spec.key]) { rail.style.background = o.rail || RAILS[spec.key]; rail.classList.add('tinted'); }
  const track = el('div', { class: 'ed-track', role: 'slider', tabindex: '0', 'aria-label': label, 'aria-valuemin': spec.min, 'aria-valuemax': spec.max }, rail, fill, thumb);
  const box = el('div', { class: `ed-slider${spec.sub ? ' sub' : ''}`, 'data-key': spec.key }, el('div', { class: 'ed-slider-head' }, el('span', { class: 'ed-slider-name' }, label), val), track);

  const update = () => {
    if (!ctx.edit) return; // no photo is open
    const v = read(ctx.edit), f = frac(v), d = frac(spec.def);
    box.hidden = !!spec.sub && valueOf(ctx.edit, spec.sub) === EDIT_DEFAULTS[spec.sub];
    val.textContent = fmt(v);
    thumb.style.left = `${f * 100}%`;
    fill.style.left = `${Math.min(f, d) * 100}%`; fill.style.width = `${Math.abs(f - d) * 100}%`;
    box.classList.toggle('changed', v !== spec.def);
    track.setAttribute('aria-valuenow', v); track.setAttribute('aria-valuetext', fmt(v));
  };
  const put = (v, done) => ctx.set(write(ctx.edit, snap(v)), { label, done });

  let drag = null, lastTap = 0, nudge = 0;
  track.addEventListener('pointerdown', (e) => {
    drag = { id: e.pointerId, x: e.clientX, v: read(ctx.edit), w: track.clientWidth || 1, moved: false };
    try { track.setPointerCapture(e.pointerId); } catch { /* not a live pointer */ }
  });
  track.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) < 6) return;
    if (!drag.moved) { drag.moved = true; box.classList.add('live'); clearTimeout(nudge); }
    put(drag.v + dx / drag.w * span, false);
  });
  const up = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    box.classList.remove('live');
    if (d.moved) return put(read(ctx.edit), true);
    if (e.type !== 'pointerup') return;
    const now = performance.now();
    clearTimeout(nudge);
    if (now - lastTap < TAP_MS) { lastTap = 0; return put(spec.def, true); } // double-tap: back to where it started
    lastTap = now;
    const r = thumb.getBoundingClientRect(), side = e.clientX < r.left ? -1 : e.clientX > r.right ? 1 : 0;
    if (side) nudge = setTimeout(() => put(read(ctx.edit) + side * spec.step, true), TAP_MS); // a tap beside the knob: one step
  };
  track.addEventListener('pointerup', up);
  track.addEventListener('pointercancel', up);
  track.addEventListener('keydown', (e) => {
    const k = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
    if (k) { e.preventDefault(); put(read(ctx.edit) + k * spec.step * (e.shiftKey ? 10 : 1), true); }
    if (e.key === 'Home' || e.key === 'Backspace') { e.preventDefault(); put(spec.def, true); }
  });
  update();
  return { el: box, update };
}

/**
 * A row of picture buttons (the presets, the profiles, the LUTs). Thumbnails that are not made yet
 * are drawn a few per frame, and only those near the visible part of the row (there can be
 * hundreds of LUTs), so opening the row stays smooth.
 * @returns {{el:HTMLElement, show:()=>void, set:(items:Array<{id:string, name:string, on:boolean, ready:()=>HTMLCanvasElement|null, make:()=>HTMLCanvasElement, pick:()=>void, hold?:(b:HTMLElement)=>void}>)=>void}}
 */
export function thumbStrip() {
  let queue = [], raf = 0;
  const box = el('div', { class: 'ed-strip' });
  /** The first picture still to be made that can be seen, or nearly. */
  const nextUp = () => {
    const l = box.scrollLeft - 160, r = box.scrollLeft + box.clientWidth + 160, x0 = box.offsetLeft;
    return queue.findIndex(({ holder: { parentNode: b } }) => b.offsetLeft - x0 < r && b.offsetLeft - x0 + b.offsetWidth > l);
  };
  const paint = () => {
    raf = 0;
    const t0 = performance.now();
    let i = 0;
    while (queue.length && performance.now() - t0 < 10 && (i = nextUp()) >= 0) { const [{ holder, make }] = queue.splice(i, 1); holder.replaceChildren(make()); }
    if (queue.length && i >= 0) raf = requestAnimationFrame(paint);
  };
  box.addEventListener('scroll', () => { if (queue.length && !raf) raf = requestAnimationFrame(paint); }, { passive: true });
  const set = (items) => {
    queue = [];
    box.replaceChildren(...items.map((it) => {
      const holder = el('span', { class: 'ed-thumbbox' }), ready = it.ready();
      if (ready) holder.append(ready); else queue.push({ holder, make: it.make });
      const b = el('button', { class: `ed-preset${it.on ? ' on' : ''}`, 'aria-pressed': it.on ? 'true' : 'false', 'data-preset': it.id, onclick: it.pick }, holder, el('span', {}, it.name));
      it.hold?.(b);
      return b;
    }));
    show();
    if (queue.length && !raf) raf = requestAnimationFrame(paint);
  };
  /** The chosen one in the middle of the row (sideways only: the panel around the row stays where it was scrolled to). */
  const show = () => { const b = box.querySelector('.on'); if (b && box.clientWidth) box.scrollLeft = b.offsetLeft - box.offsetLeft - (box.clientWidth - b.offsetWidth) / 2; };
  return { el: box, set, show };
}

const chips = (list, current, pick) => el('div', { class: 'ed-chips', role: 'tablist' }, list.map((c) => el('button', {
  class: c.id === current ? 'on' : '', role: 'tab', 'aria-selected': c.id === current ? 'true' : 'false', 'data-id': c.id, onclick: () => pick(c.id),
}, c.swatch ? el('i', { class: 'ed-swatch', style: `background:${c.swatch}` }) : null, c.name)));

// ---------- 曲线 ----------
const CURVE_CHANNELS = [
  { id: CURVE_KEYS[0], name: '全部', swatch: 'var(--bone)' }, { id: CURVE_KEYS[1], name: '红', swatch: '#d2553f' },
  { id: CURVE_KEYS[2], name: '绿', swatch: '#5aa35a' }, { id: CURVE_KEYS[3], name: '蓝', swatch: '#4a78c8' },
];
function curvePanel(ctx) {
  const NS = 'http://www.w3.org/2000/svg';
  let channel = CURVE_KEYS[0], drag = null, lastTap = { t: 0, i: -1 };
  const box = el('div', { class: 'ed-sub ed-side' }), head = el('div'), svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '-10 -10 275 275'); svg.setAttribute('class', 'ed-curve');
  svg.setAttribute('role', 'application'); svg.setAttribute('aria-label', '色调曲线：点一下加点，拖动改形状，双击一个点删除');
  svg.innerHTML = '<path class="grid" d="M0 0h255v255H0zM63.75 0v255M127.5 0v255M191.25 0v255M0 63.75h255M0 127.5h255M0 191.25h255"/><path class="diag" d="M0 255L255 0"/><path class="line"/><g class="pts"></g>';
  const line = svg.querySelector('.line'), ptsG = svg.querySelector('.pts');
  const at = (e) => { const r = svg.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * 275 - 10, 255 - ((e.clientY - r.top) / r.height * 275 - 10)]; };
  const clamp = (v, a, b) => Math.round(Math.min(b, Math.max(a, v)));
  const refresh = () => {
    head.replaceChildren(chips(CURVE_CHANNELS, channel, (id) => { channel = id; refresh(); }));
    const pts = curveOf(ctx.edit, channel), t = curveTable(pts);
    let d = '';
    for (let x = 0; x <= 255; x += 3) d += `${x ? 'L' : 'M'}${x} ${(255 - t[x] * 255).toFixed(1)}`;
    line.setAttribute('d', d);
    line.style.stroke = CURVE_CHANNELS.find((c) => c.id === channel).swatch;
    ptsG.innerHTML = pts.map(([x, y]) => `<circle cx="${x}" cy="${255 - y}" r="6"/>`).join('');
  };
  svg.addEventListener('pointerdown', (e) => {
    const [x, y] = at(e), pts = curveOf(ctx.edit, channel).map((p) => [...p]);
    let i = pts.findIndex((p) => Math.hypot(p[0] - x, p[1] - y) < 20);
    const now = performance.now();
    if (i > 0 && i < pts.length - 1 && lastTap.i === i && now - lastTap.t < TAP_MS) { // double-tap a point: remove it
      pts.splice(i, 1);
      lastTap = { t: 0, i: -1 };
      return ctx.set(withCurve(ctx.edit, channel, pts), { label: '曲线', done: true });
    }
    if (i < 0) {
      i = pts.findIndex((p) => p[0] > x);
      if (i <= 0) return;
      if (x - pts[i - 1][0] < 5 || pts[i][0] - x < 5) return;
      pts.splice(i, 0, [clamp(x, 0, 255), clamp(y, 0, 255)]);
    }
    lastTap = { t: now, i };
    drag = { id: e.pointerId, i, pts };
    try { svg.setPointerCapture(e.pointerId); } catch { /* not a live pointer */ }
    ctx.set(withCurve(ctx.edit, channel, pts), { label: '曲线', done: false });
  });
  svg.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const [x, y] = at(e), { i, pts } = drag, last = pts.length - 1;
    pts[i] = [clamp(x, i ? pts[i - 1][0] + 5 : 0, i < last ? pts[i + 1][0] - 5 : 255), clamp(y, 0, 255)];
    ctx.set(withCurve(ctx.edit, channel, pts.map((p) => [...p])), { label: '曲线', done: false });
  });
  const up = (e) => { if (!drag || e.pointerId !== drag.id) return; drag = null; ctx.set(ctx.edit, { label: '曲线', done: true }); };
  svg.addEventListener('pointerup', up);
  svg.addEventListener('pointercancel', up);
  const reset = el('button', { class: 'ed-text', onclick: () => ctx.set(withCurve(ctx.edit, channel, null), { label: '曲线', done: true }) }, '复位这条曲线');
  box.append(head, svg, reset);
  return { el: box, refresh, title: '曲线' };
}

// ---------- 混色 ----------
function mixPanel(ctx) {
  let band = MIX_BANDS[0].id, sliders = [];
  const box = el('div', { class: 'ed-sub' }), dots = el('div', { class: 'ed-bands', role: 'tablist', 'aria-label': '颜色' }), body = el('div');
  const edited = (b) => MIX_KINDS.some((k) => valueOf(ctx.edit, mixKey(k.id, b)) !== 0);
  const build = () => {
    sliders = MIX_KINDS.map((k) => makeSlider(mixSlider(k.id, band), ctx));
    body.replaceChildren(...sliders.map((s) => s.el));
  };
  const refresh = () => {
    dots.replaceChildren(...MIX_BANDS.map((b) => el('button', {
      class: `${b.id === band ? 'on' : ''}${edited(b.id) ? ' changed' : ''}`, role: 'tab', 'aria-label': b.name, 'aria-selected': b.id === band ? 'true' : 'false', title: b.name,
      style: `--band: hsl(${b.hue} 68% 54%)`, onclick: () => { band = b.id; build(); refresh(); },
    })));
    for (const s of sliders) s.update();
  };
  build();
  box.append(dots, body);
  return { el: box, refresh, title: '混色' };
}

// ---------- 颜色分级 ----------
function gradePanel(ctx) {
  let range = GRADE_RANGES[0], lum = null, lastTap = 0, drag = null;
  const box = el('div', { class: 'ed-sub ed-side' }), head = el('div'), dot = el('i', { class: 'ed-wheel-dot' });
  const wheel = el('div', { class: 'ed-wheel', role: 'application', 'aria-label': '色轮：拖动选颜色和浓度，双击复位' }, dot), lumBox = el('div');
  const blend = makeSlider(GRADE_SLIDERS.blending, ctx), balance = makeSlider(GRADE_SLIDERS.balance, ctx);
  const put = (e, done) => {
    const r = wheel.getBoundingClientRect(), dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    const sat = Math.round(Math.min(1, Math.hypot(dx, dy) / (r.width / 2)) * 100);
    const hue = sat ? Math.round((Math.atan2(-dy, dx) * 180 / Math.PI + 360) % 360) % 360 : 0;
    ctx.set(withValues(ctx.edit, { [range.hue]: hue, [range.sat]: sat }), { label: '颜色分级', done });
  };
  wheel.addEventListener('pointerdown', (e) => { drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false }; try { wheel.setPointerCapture(e.pointerId); } catch { /* not a live pointer */ } });
  wheel.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;
    drag.moved = true;
    put(e, false);
  });
  const up = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const moved = drag.moved;
    drag = null;
    if (e.type !== 'pointerup') return ctx.set(ctx.edit, { label: '颜色分级', done: true });
    const now = performance.now();
    if (!moved && now - lastTap < TAP_MS) { lastTap = 0; return ctx.set(withValues(ctx.edit, { [range.hue]: 0, [range.sat]: 0 }), { label: '颜色分级', done: true }); }
    lastTap = now;
    put(e, true);
  };
  wheel.addEventListener('pointerup', up);
  wheel.addEventListener('pointercancel', up);
  const build = () => { lum = makeSlider(GRADE_SLIDERS.lum(range), ctx); lumBox.replaceChildren(lum.el); };
  const refresh = () => {
    head.replaceChildren(chips(GRADE_RANGES, range.id, (id) => { range = GRADE_RANGES.find((r) => r.id === id); build(); refresh(); }));
    const hue = valueOf(ctx.edit, range.hue), sat = valueOf(ctx.edit, range.sat) / 100, a = hue * Math.PI / 180;
    dot.style.left = `${50 + Math.cos(a) * sat * 50}%`; dot.style.top = `${50 - Math.sin(a) * sat * 50}%`;
    dot.style.background = sat ? `hsl(${hue} ${Math.round(40 + sat * 50)}% 55%)` : '';
    lum.update(); blend.update(); balance.update();
  };
  build();
  box.append(head, wheel, lumBox, blend.el, balance.el);
  return { el: box, refresh, title: '颜色分级' };
}

// ---------- the 编辑 tool: 自动 and the panel tabs ----------
const WB_KEYS = ['IncrementalTemperature', 'IncrementalTint'];
const TABS = [...PANELS.map((p) => ({ id: p.id, name: p.name })), { id: 'blur', name: '模糊' }, { id: 'profile', name: '配置文件' }];
/** The tabs there are: all for a photo, for a video what is drawn while it plays, for the camera the same with 滤镜 in front. */
const tabsOf = (ctx) => (ctx.live ? LIVE_TABS.map((id) => (id === 'profile' ? { id, name: '滤镜' } : TABS.find((t) => t.id === id))) : ctx.video ? TABS.filter((p) => VIDEO_TABS.includes(p.id)) : TABS);
/** 拍到's own filters, the way Lightroom groups its profiles. */
const profileGroups = () => {
  const ids = Object.keys(PRESETS).filter((id) => !PRESETS[id].lr);
  return [{ id: 'colour', name: '彩色', ids: ids.filter((id) => !PRESETS[id].mono) }, { id: 'mono', name: '黑白', ids: ids.filter((id) => PRESETS[id].mono) }].filter((g) => g.ids.length);
};
/** Put a LUT (or, with no name, none) on an edit: only the profile changes, every slider stays. */
const withLook = (edit, name) => newEdit({ ...edit, look: name ? { name, amount: 1 } : null });
/**
 * @param ctx the editor, or 调色 on the camera page (live: true, filter: the filter in use; web/tune.js):
 *   edit, set(edit, {label, done}), auto(work) → what 自动 would set (or null; work = it was pressed),
 *   autoWb(work) → what 白平衡「自动」 sets (null until it was worked out), pickWb() / picking (the 吸管),
 *   upright → Upright in the 几何 tab (web/editor-upright.js: rows(edit), show(on)),
 *   thumb(key, edit?) → a small picture with that edit on it (without an edit: only if already made), toast(text)
 * @returns {{el:HTMLElement, refresh:()=>void, live:()=>void, back:()=>boolean}} back() closes 曲线 / 混色 / 分级 and says whether it did
 */
export function buildEditPanel(ctx) {
  let tab = ctx.live ? 'profile' : 'light', sub = null;
  const tabs = el('div', { class: 'ed-tabs', role: 'tablist' }), body = el('div', { class: 'ed-body' }), box = el('div', { class: 'ed-edit' }, tabs, body);
  const sliders = { ...Object.fromEntries(PANELS.map((p) => [p.id, p.sliders.map((s) => makeSlider(s, ctx))])), profile: [], blur: [] };
  const subs = { curve: curvePanel(ctx), mix: mixPanel(ctx), grade: gradePanel(ctx) };
  const strips = { colour: thumbStrip(), mono: thumbStrip(), lut: thumbStrip() };
  // 模糊: the background behind the people out of focus (core/lrblur.js)
  const blurSlider = (key, name) => makeSlider({ key: `blur-${key}`, name, min: 0, max: 100, step: 1, digits: 0, def: BLUR_DEFAULTS[key] }, ctx, {
    read: (e) => e.blur?.[key] ?? BLUR_DEFAULTS[key], write: (e, v) => (e.blur ? withBlur(e, { ...e.blur, [key]: v }) : e),
  });
  const blurAmount = blurSlider('amount', '模糊量'), blurBoost = blurSlider('boost', '高光');
  const blurRows = (e) => {
    const on = !!e.blur, busy = ctx.finding;
    const start = () => ctx.findPeople((g) => ctx.set(withBlur(ctx.edit, { ...BLUR_DEFAULTS, g }), { label: '虚化背景', done: true }), '没在这张照片里找到人。背景虚化现在只认人。');
    const rows = [el('div', { class: 'ed-row' }, el('button', {
      class: `ed-toggle${on ? ' on' : ''}`, 'aria-pressed': on ? 'true' : 'false', disabled: busy && !on ? '' : null,
      onclick: () => (on ? ctx.set(withBlur(ctx.edit, null), { label: '关闭背景虚化', done: true }) : start()),
    }, busy && !on ? '正在找照片里的人…' : '虚化背景'))];
    if (!on) return [...rows, el('p', { class: 'ed-note' }, '把人后面的背景变虚，像大光圈镜头拍出来的。现在只认人；第一次点要联网加载识别模型，和蒙版里的「选择主体」一样。')];
    blurAmount.update(); blurBoost.update();
    return [...rows, blurAmount.el,
      el('div', { class: 'ed-row ed-choice' }, el('span', { class: 'ed-rowtext' }, '焦外'), chips(BLUR_SHAPES, e.blur.shape, (id) => ctx.set(withBlur(ctx.edit, { ...ctx.edit.blur, shape: id }), { label: '焦外', done: true }))),
      blurBoost.el,
      el('p', { class: 'ed-note' }, '人保持清楚。脚下的地面只虚一点，离脚越远越虚；人被照片下边切掉时，背景一样虚。「高光」让背景里的亮点变成一个个光斑。人的边缘没选准的地方，这里改不了。')];
  };
  // 拍到's own filter: how much of it is laid on
  const filterAmount = makeSlider({ key: 'ProfileAmount', name: '数量', min: 0, max: 200, step: 1, digits: 0, def: 100 }, ctx);
  // a Lightroom preset can bring one of Lightroom's own profiles along: its strength is the profile's 数量
  const lookAmount = makeSlider({ key: 'look-amount', name: '数量', min: 0, max: 200, step: 1, digits: 0, def: 100 }, ctx, {
    read: (e) => Math.round((e.look?.amount ?? 1) * 100), write: (e, v) => newEdit({ ...e, look: e.look ? { ...e.look, amount: v / 100 } : null }),
  });
  // on the camera page: how much of the filter in use, under whatever was changed by hand
  const presetAmount = ctx.live && makeSlider(PRESET_AMOUNT, ctx, { read: (e) => amountOn(e, ctx.filter), write: (e, v) => withAmount(e, ctx.filter, v) });
  const topAmount = (e) => (ctx.live && { preset: presetAmount, look: lookAmount, profile: filterAmount }[amountKind(e, ctx.filter)]) || null;
  const open = (id) => { sub = id; refresh(); };
  const link = (name, id, on) => el('button', { class: `ed-link${on ? ' changed' : ''}`, onclick: () => open(id) }, name, icon('chevron'));
  const toggleAuto = () => {
    const auto = ctx.auto(true);
    if (!auto) return;
    const off = Object.fromEntries(AUTO_KEYS.map((k) => [k, EDIT_DEFAULTS[k]]));
    ctx.set(withValues(ctx.edit, autoIsOn(ctx.edit, auto) ? off : auto), { label: '自动', done: true });
  };
  /** 白平衡: 原照设置 / 自动 / 自定, and the 吸管. */
  const whiteBalance = (e) => {
    const same = (wb) => !!wb && WB_KEYS.every((k) => valueOf(e, k) === wb[k]);
    const shot = same({ IncrementalTemperature: 0, IncrementalTint: 0 }), auto = !shot && same(ctx.autoWb(false));
    const [asShot, it] = ctx.live ? ['相机的', '现在的画面'] : ['原照设置', '这张照片'];
    const chip = (name, on, act) => el('button', { class: on ? 'on' : '', 'aria-pressed': on ? 'true' : 'false', onclick: act }, name);
    const setAuto = () => {
      const wb = ctx.autoWb(true);
      if (!wb) return ctx.toast(`${it}太暗或太亮，算不出白平衡`);
      if (!wb.IncrementalTemperature && !wb.IncrementalTint) return ctx.toast(`${it}白平衡已经差不多了`);
      ctx.set(withValues(ctx.edit, wb), { label: '白平衡：自动', done: true });
    };
    return el('div', { class: 'ed-row ed-choice' }, el('span', { class: 'ed-rowtext' }, '白平衡'),
      el('div', { class: 'ed-chips', role: 'group', 'aria-label': '白平衡' },
        chip(asShot, shot, () => ctx.set(withValues(ctx.edit, { IncrementalTemperature: 0, IncrementalTint: 0 }), { label: `白平衡：${asShot}`, done: true })),
        chip('自动', auto, setAuto),
        !shot && !auto ? chip('自定', true, null) : null),
      el('button', { class: `glyph ed-dropper${ctx.picking ? ' on' : ''}`, 'aria-label': '白平衡吸管', title: '白平衡吸管', 'aria-pressed': ctx.picking ? 'true' : 'false', onclick: () => ctx.pickWb() }, icon('dropper')));
  };
  /** 配置文件 begins with the LUTs, and how much of the one in use. */
  function lutRows(e, withAmount = true) {
    const luts = Object.keys(PRESETS).filter((id) => PRESETS[id].lut), on = e.look ? profileKey(e.look.name) : '';
    const mine = luts.find((id) => profileKey(PRESETS[id].name) === on), rows = [];
    rows.push(el('div', { class: 'ed-kicker ed-row' }, 'LUT', ctx.importLook ? el('button', { class: 'ed-text', onclick: ctx.importLook }, '导入') : null));
    if (luts.length) {
      const pic = (key, name) => ({ ready: () => ctx.thumb(key), make: () => ctx.thumb(key, withLook(frameOf(ctx.edit), name)) });
      strips.lut.set([
        { id: 'no-lut', name: '不用', on: !on, ...pic('lut:', null), pick: () => ctx.set(withLook(ctx.edit, null), { label: '不用 LUT', done: true }) },
        ...luts.map((id) => ({ id, name: PRESETS[id].name, on: id === mine, ...pic(`lut:${id}`, PRESETS[id].name), pick: () => ctx.set(withLook(ctx.edit, PRESETS[id].name), { label: `LUT「${PRESETS[id].name}」`, done: true }) })),
      ]);
      rows.push(strips.lut.el);
    } else rows.push(el('p', { class: 'ed-note' }, '还没有 LUT。可以导入 .cube、.3dl、HaldCLUT 图片，或 Lightroom 的配置文件（.xmp）。'));
    if (e.look && withAmount) { lookAmount.update(); rows.push(mine ? null : el('div', { class: 'ed-kicker' }, `预设带的 Lightroom 配置文件：${e.look.name}`), lookAmount.el); }
    return rows;
  }
  function refresh() {
    const e = ctx.edit;
    if (!e) return;
    tabs.hidden = !!sub;
    if (sub) {
      const s = subs[sub];
      fillRows(body, [el('div', { class: 'ed-subhead' }, el('button', { class: 'ed-back', 'aria-label': '返回', onclick: () => { sub = null; refresh(); } }, icon('back')), el('b', {}, s.title), el('button', { class: 'ed-text', onclick: () => { sub = null; refresh(); } }, '完成')), s.el]);
      s.refresh();
      return ctx.upright.show(false);
    }
    const shown = tabsOf(ctx);
    if (!shown.some((p) => p.id === tab)) tab = 'light';
    const tabsAt = tabs.scrollLeft; // the row of tabs is longer than a phone is wide: it stays where it was scrolled to
    tabs.replaceChildren(
      el('button', { class: `auto${autoIsOn(e, ctx.auto(false)) ? ' on' : ''}`, 'data-tab': 'auto', onclick: toggleAuto }, '自动'),
      ...shown.map((p) => el('button', { class: `${p.id === tab ? 'on' : ''}${groupEdited(e, p.id) ? ' changed' : ''}`, role: 'tab', 'aria-selected': p.id === tab ? 'true' : 'false', 'data-tab': p.id, onclick: () => { tab = p.id; body.scrollTop = 0; refresh(); } }, p.name)),
    );
    tabs.scrollLeft = tabsAt;
    const chosen = tabs.querySelector('[role=tab].on');
    if (chosen) { // and the tab that is open is never left outside
      const row = tabs.getBoundingClientRect(), one = chosen.getBoundingClientRect();
      if (one.left < row.left + 8) tabs.scrollLeft += one.left - row.left - 24; else if (one.right > row.right - 8) tabs.scrollLeft += one.right - row.right + 24;
    }
    const rows = [];
    if (tab === 'color') {
      const mono = !!valueOf(e, 'Mono');
      rows.push(el('div', { class: 'ed-row' },
        el('button', { class: `ed-toggle${mono ? ' on' : ''}`, 'aria-pressed': mono ? 'true' : 'false', onclick: () => ctx.set(withValue(e, 'Mono', mono ? 0 : 1), { label: '黑白', done: true }) }, '黑白'),
        link('混色', 'mix', MIX_BANDS.some((b) => MIX_KINDS.some((k) => valueOf(e, mixKey(k.id, b.id)) !== 0))),
        link('分级', 'grade', GRADE_RANGES.some((r) => valueOf(e, r.sat) !== 0 || valueOf(e, r.lum) !== 0))),
      whiteBalance(e));
    }
    if (tab === 'blur') rows.push(...blurRows(e));
    if (tab === 'profile') {
      const top = topAmount(e);
      if (top) { top.update(); rows.push(top.el); }
      rows.push(...lutRows(e, top !== lookAmount));
      for (const g of ctx.video ? [] : profileGroups()) { // a video has its filter in the recording
        rows.push(el('div', { class: 'ed-kicker' }, g.name), strips[g.id].el);
        strips[g.id].set(g.ids.map((id) => ({
          id, name: PRESETS[id].name, on: e.profile === id, ready: () => ctx.thumb(`profile:${id}`),
          make: () => ctx.thumb(`profile:${id}`, withProfile(frameOf(ctx.edit), id)),
          pick: () => ctx.set(withProfile(ctx.edit, id), { label: `配置文件「${PRESETS[id].name}」`, done: true }),
        })));
      }
      if (filterOf(e) && !ctx.video && top !== filterAmount) { filterAmount.update(); rows.push(filterAmount.el); }
      rows.push(el('p', { class: 'ed-note' }, `${ctx.video ? '' : '彩色、黑白垫在所有滑块下面。'}LUT 套在所有滑块之后：先按滑块调，再过颜色表。换哪一个都不会动滑块。${top && top === presetAmount ? '最上面的「数量」只带动滤镜自己的设置，你调过的滑块不动。' : ''}`));
    }
    if (tab === 'geometry') rows.push(...ctx.upright.rows(e));
    if (tab === 'optics') {
      const on = !!valueOf(e, 'AutoLateralCA'), found = on && ctx.fringe(e);
      rows.push(
        el('div', { class: 'ed-row' }, el('button', { class: `ed-toggle${on ? ' on' : ''}`, 'aria-pressed': on ? 'true' : 'false', onclick: () => ctx.set(withValue(ctx.edit, 'AutoLateralCA', on ? 0 : 1), { label: '移除色差', done: true }) }, '移除色差')),
        el('p', { class: 'ed-note' }, on && !found ? '这张照片里没有量到色差，开着也不会有变化。' : '照片边角上，物体边缘一侧发红、另一侧发青（或一蓝一黄）的细线。打开后按这张照片量出来的偏差，把红、绿、蓝三层对齐。'));
    }
    const specs = PANELS.find((p) => p.id === tab)?.sliders || [];
    sliders[tab].forEach((s, i) => { if ((ctx.video || ctx.live) && VIDEO_OFF.includes(specs[i]?.key)) return; s.update(); rows.push(s.el); });
    if (ctx.video && tab === 'effects') rows.push(el('p', { class: 'ed-note' }, '视频里没有纹理和清晰度：这两项要逐帧细算，播放时跟不上。'));
    if (ctx.live && tab === 'effects') rows.push(el('p', { class: 'ed-note' }, '纹理、清晰度、锐化和降噪要逐点细算，取景里看不到。预设自带的会做进照片；要自己调，拍好后点开照片，在「编辑」里。'));
    if (tab === 'optics') rows.push(el('p', { class: 'ed-note' }, '逆光的树枝、路灯、窗框边上有一圈紫色或绿色时用。只去掉紧挨着明暗交界的那一圈颜色，别处不变。'));
    if (tab === 'light') rows.push(el('div', { class: 'ed-row' }, link('曲线', 'curve', CURVE_KEYS.some((k) => e.curves[k]))));
    if (tab === 'geometry') {
      const lock = !!valueOf(e, 'CropConstrainToWarp');
      rows.push(
        el('div', { class: 'ed-row' }, el('button', { class: `ed-toggle${lock ? ' on' : ''}`, 'aria-pressed': lock ? 'true' : 'false', onclick: () => ctx.set(withValue(ctx.edit, 'CropConstrainToWarp', lock ? 0 : 1), { label: '锁定裁剪', done: true }) }, '锁定裁剪')),
        el('p', { class: 'ed-note' }, '照片拉正以后，四周会空出白边。打开「锁定裁剪」，裁剪框会自己收到没有白边的范围里。'));
    }
    fillRows(body, rows.filter(Boolean));
    if (tab === 'profile') for (const s of Object.values(strips)) s.show();
    ctx.upright.show(tab === 'geometry');
  }
  /** While a finger is dragging: move the knobs, leave the layout alone. */
  const live = () => { if (sub) subs[sub].refresh(); else if (tab === 'profile') { lookAmount.update(); filterAmount.update(); if (presetAmount) presetAmount.update(); } else if (tab === 'blur') { blurAmount.update(); blurBoost.update(); } else for (const s of sliders[tab]) s.update(); };
  refresh();
  return { el: box, refresh, live, back: () => { if (!sub) return false; sub = null; refresh(); return true; } };
}

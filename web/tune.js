// 调色 on the camera page: the sliders of the photo editor while the camera runs. What is set here
// shows in the viewfinder at once, goes into the photos and videos, and stays numbers: a photo
// opened in the editor has every slider where it was. Every filter keeps its own changes
// (prefs.tunes), so trying another one and coming back loses nothing.
// The panel is the editor's own (web/editor-panels.js); the live colours are core/lrtune.js and
// web/viewfinder.js.
import { PRESETS } from './core/color.js';
import { newEdit, valueOf, autoTone, autoIsOn, toXmp, withValues } from './core/lredit.js';
import { filterEdit, isTuned } from './core/lrtune.js';
import { histogramOf, applyProfile, profileOf, renderEdit } from './core/lrextra.js';
import { lookStats } from './core/lrstats.js';
import { wbToNeutral, autoWb } from './core/lrwbpick.js';
import { editLut, editLutLoss } from './core/lutfile.js';
import { profileTable } from './core/lutprofile.js';
import { keepLut } from './lutstore.js';
import { importLooks, looksChanged } from './looks.js';
import { el, buildEditPanel } from './editor-panels.js';
import { Sheets, newName } from './sheet.js';

const $ = (id) => document.getElementById(id);
const THUMB = 96, HOLD_MS = 320;
const WB = ['IncrementalTemperature', 'IncrementalTint'];

export class TunePanel {
  /**
   * @param {{prefs:object, save:()=>void, toast:Function, filter:()=>string, pick:(id:string)=>void, importLook:()=>void,
   *   source:()=>object|null, changed:(id:string)=>void, layout:()=>void, recording:()=>boolean}} h
   *   filter / pick: the filter in use, use another; source: the picture of the camera, as the filter strip takes it;
   *   changed: a filter has other settings now; layout: the picture has more or less room
   */
  constructor(h) {
    this.h = h;
    this.shown = false;
    this.edits = new Map(); // filter -> its edit once it was changed, null while it is as it came
    this.bases = new Map(); // filter -> {from, edit}: as it came
    this.thumbs = new Map();
    this.holding = this.picking = false;
    this.sheets = new Sheets($('camera'));
    h.prefs.tunes = h.prefs.tunes && typeof h.prefs.tunes === 'object' ? h.prefs.tunes : {};
    this.name = el('b', { class: 'tune-name' });
    this.resetBtn = el('button', { class: 'textbtn', 'data-act': 'tune-reset', onclick: () => this.reset() }, '复位');
    this.keepBtn = el('button', { class: 'textbtn', 'data-act': 'tune-keep', onclick: () => this.keep() }, '存为滤镜');
    $('tune-top').append(this.resetBtn, this.name, this.keepBtn, el('button', { class: 'textbtn strong', 'data-act': 'tune-done', onclick: () => this.close() }, '完成'));
    $('cam-tune').onclick = () => this.open();
    this.gestures();
    this.paint();
  }

  // ---------- the settings of each filter ----------
  /** The edit of a filter that was changed (always the same object until it changes again), or null. */
  of(id) {
    if (!this.edits.has(id)) { const kept = this.h.prefs.tunes[id]; this.edits.set(id, kept ? newEdit(kept) : null); }
    return this.edits.get(id);
  }
  /** What the sliders show: the filter as it was changed, or as it came. */
  get edit() {
    const id = this.h.filter(), own = this.of(id), from = PRESETS[id];
    if (own) return own;
    if (this.bases.get(id)?.from !== from) this.bases.set(id, { from, edit: filterEdit(id) });
    return this.bases.get(id).edit;
  }
  /** What the viewfinder draws now. */
  view() { const id = this.h.filter(); return this.holding ? { preset: 'natural', edit: null } : { preset: id, edit: this.of(id) }; }

  put(edit, done) {
    const id = this.h.filter();
    this.edits.set(id, isTuned(edit, id) ? edit : null);
    if (!done) return this.panel.live();
    const kept = this.of(id);
    if (kept) this.h.prefs.tunes[id] = kept; else delete this.h.prefs.tunes[id];
    this.h.save();
    this.h.changed(id);
    this.refresh();
  }
  /** A filter is gone for good, or its changes now live in a filter of their own. */
  forget(id) { this.edits.delete(id); if (id in this.h.prefs.tunes) { delete this.h.prefs.tunes[id]; this.h.save(); } this.h.changed(id); }
  reset() {
    const id = this.h.filter(), was = this.of(id);
    if (!was) return;
    this.put(filterEdit(id), true);
    this.h.toast('已复位', 4000, ['撤销', () => { if (this.h.filter() === id) this.put(was, true); }]);
  }
  /** 存为滤镜: a Lightroom preset, whose sliders stay sliders; over one of 拍到's own filters, which no preset can hold, a LUT. */
  keep() {
    const id = this.h.filter(), edit = this.edit, own = profileOf(edit), small = this.still(200);
    const stats = small ? lookStats(small.data, small.width, small.height) : undefined;
    const done = (res) => {
      if (!res?.ok) return this.h.toast(res?.error || '没有存成', 3000);
      if (res.id !== id) { this.forget(id); this.h.pick(res.id); }
      this.h.toast(res.already ? `已有一样的滤镜「${res.name}」` : `已存成滤镜「${res.name}」`, 2600);
    };
    this.sheets.ask('存为滤镜', '滤镜名称', newName(), async (name) => {
      if (own) { const res = await keepLut(name, { name, ...profileTable(editLut(edit, name, stats)) }); if (res.ok) looksChanged(); return done(res); }
      const res = await importLooks([new File([toXmp(edit, name)], `${name}.xmp`, { type: 'application/rdf+xml' })]);
      done(res.find((r) => r.ok) || res[0]);
    }, own ? `「${PRESETS[own].name}」是拍到自带的滤镜，和你的调整合成一张颜色表（LUT）存下来。${editLutLoss(edit)}` : '存成 Lightroom 预设：出现在滤镜里，每个滑块以后还能改，也能导出到 Lightroom。');
  }

  // ---------- the panel ----------
  build() {
    const me = this, h = this.h, ctx = {
      live: true,
      get filter() { return h.filter(); },
      get edit() { return me.edit; },
      set(edit, { done = true } = {}) { me.put(edit, done); },
      /** 自动 is worked out from the picture at the moment it is pressed, and stays that. */
      auto(work) {
        if (me.autoSet && autoIsOn(me.edit, me.autoSet)) return me.autoSet;
        const img = work && me.still(120);
        return me.autoSet = img ? autoTone(histogramOf(img.data).l) : null;
      },
      autoWb(work) {
        if (me.wbSet && WB.every((k) => valueOf(me.edit, k) === me.wbSet[k])) return me.wbSet;
        const img = work && me.still(120);
        if (!img) return me.wbSet = null;
        const stats = lookStats(img.data, img.width, img.height);
        applyProfile(img.data, img.width, img.height, me.edit); // white balance sees the filter's colours
        return me.wbSet = autoWb(img.data, stats);
      },
      get picking() { return me.picking; },
      pickWb() { me.picking = !me.picking; if (me.picking) h.toast('点一下画面里本该是白色或灰色的地方', 3000); me.refresh(); },
      upright: { show() {}, rows: () => [] }, // 几何 is for a finished photo
      thumb: (key, edit) => me.thumb(key, edit),
      toast: h.toast,
      get importLook() { return h.importLook; },
    };
    this.panel = buildEditPanel(ctx);
    $('tune').append(this.panel.el);
  }
  open() {
    if (this.shown) return;
    if (!this.panel) this.build(); // not before it is needed: the camera starts sooner
    this.shown = true;
    this.thumbs.clear(); this.small = null;
    this.paint(); this.refresh();
    this.h.layout();
  }
  /** @returns {boolean} whether it was open */
  close() {
    if (!this.shown) return false;
    this.shown = this.picking = this.holding = false;
    this.sheets.close();
    this.paint();
    this.h.layout();
    this.h.changed(this.h.filter());
    return true;
  }
  /** Android's back button: the top-most thing. */
  back() {
    if (!this.shown) return false;
    if (this.sheets.up) this.sheets.close();
    else if (this.picking) { this.picking = false; this.refresh(); } else if (!this.panel.back()) this.close();
    return true;
  }
  paint() {
    $('camera').classList.toggle('tuning', this.shown);
    $('tune').hidden = $('tune-top').hidden = !this.shown;
    const on = !!this.of(this.h.filter());
    $('cam-tune').classList.toggle('on', on);
    this.name.textContent = PRESETS[this.h.filter()]?.name || '';
    this.resetBtn.disabled = this.keepBtn.disabled = !on;
  }
  /** Another filter is in use, or its settings changed. */
  refresh() { this.paint(); if (this.shown) this.panel.refresh(); }

  // ---------- the picture ----------
  /** The picture in the viewfinder without any filter, its long side `long` pixels; null while there is none. */
  still(long, square = false) {
    const s = this.h.source();
    if (!s) return null;
    let { x, y, w, h } = s.rect;
    x *= s.w; w *= s.w; y *= s.h; h *= s.h;
    if (square) { const side = Math.min(w, h); x += (w - side) / 2; y += (h - side) / 2; w = h = side; }
    const k = long / Math.max(w, h), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    const g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingQuality = 'high';
    if (s.mirror) { g.translate(c.width, 0); g.scale(-1, 1); }
    g.drawImage(s.src, x, y, w, h, 0, 0, c.width, c.height);
    return g.getImageData(0, 0, c.width, c.height);
  }
  /** A small picture of what is in front of the camera with an edit on it. Without an edit: only if it was made already. */
  thumb(key, edit) {
    if (this.thumbs.has(key) || !edit) return this.thumbs.get(key) || null;
    if (!this.small) { this.small = this.still(THUMB, true); if (this.small) this.small.stats = lookStats(this.small.data, THUMB, THUMB); }
    const c = document.createElement('canvas');
    c.width = c.height = THUMB;
    if (!this.small) return c;
    const img = new ImageData(new Uint8ClampedArray(this.small.data), THUMB, THUMB);
    renderEdit(img.data, THUMB, THUMB, edit, { scale: THUMB / 1440, stats: this.small.stats });
    c.getContext('2d').putImageData(img, 0, 0);
    this.thumbs.set(key, c);
    return c;
  }

  /** On the picture, while the panel is open: press and hold = without any filter; a tap = the grey spot for 吸管. */
  gestures() {
    const stage = $('stage');
    let at = null, timer = 0;
    const end = () => { clearTimeout(timer); at = null; this.holding = false; };
    stage.addEventListener('pointerdown', (e) => {
      const second = !!at;
      end();
      if (!this.shown || second || !e.isPrimary) return;
      at = { x: e.clientX, y: e.clientY };
      if (!this.picking && !this.h.recording()) timer = setTimeout(() => { this.holding = true; }, HOLD_MS); // (a recording would show it)
    });
    stage.addEventListener('pointermove', (e) => { if (at && !this.holding && Math.hypot(e.clientX - at.x, e.clientY - at.y) > 10) end(); });
    stage.addEventListener('pointerup', (e) => {
      const tap = at && !this.holding;
      end();
      if (tap && this.picking) this.pickAt(e);
    });
    for (const n of ['pointercancel', 'pointerleave']) stage.addEventListener(n, end);
    stage.addEventListener('contextmenu', (e) => { if (this.shown) e.preventDefault(); });
  }
  pickAt(e) {
    const r = $('stage').getBoundingClientRect(), img = this.still(240);
    if (!img) return;
    const stats = lookStats(img.data, img.width, img.height), { width: w, height: h } = img;
    applyProfile(img.data, w, h, this.edit); // the filter under the sliders comes first
    const px = Math.floor((e.clientX - r.left) / r.width * w), py = Math.floor((e.clientY - r.top) / r.height * h), c = [0, 0, 0];
    let n = 0;
    for (let y = Math.max(0, py - 2); y <= Math.min(h - 1, py + 2); y++) for (let x = Math.max(0, px - 2); x <= Math.min(w - 1, px + 2); x++, n++) for (let i = 0; i < 3; i++) c[i] += img.data[(y * w + x) * 4 + i];
    const wb = n && wbToNeutral(c.map((v) => Math.round(v / n)), stats);
    if (!wb) return this.h.toast('这里太亮或太暗，换一处再点'); // still picking
    this.picking = false;
    this.put(withValues(this.edit, wb), true);
  }
}

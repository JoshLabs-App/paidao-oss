// 人像 on screen: finds the faces once (web/detector.js findFaces), then 一键自然 and a slider for
// each kind of retouching, for everybody or for one person. The arithmetic is core/lrportrait.js;
// this file also lays its result over a canvas (retouch, used by editor-view.js for the live
// picture and the saved photo alike). Nothing is dragged on the picture: one finger keeps the
// photo's own gestures here, so press and hold still shows 修改前.
import { faceShape, faceBox, faceLayers, mixLayers, addDelta, coverOf, boundsOf, sameFace, skinEdited, PORTRAIT_SLIDERS, SHAPE_SLIDERS, SKIN_KEYS, PORTRAIT_AMOUNT, NATURAL, MAX_FACES } from './core/lrportrait.js';
import { shapeOf, shiftGrid, reshape } from './core/lrshape.js';
import { warpPoint, unwarpPoint } from './core/lrwarp.js';
import { invertAffine, applyAffine } from './core/lrgeom.js';
import { newEdit, resetGroup } from './core/lredit.js';
import { findFaces } from './detector.js';
import { el, makeSlider } from './editor-panels.js';

const IDS = new WeakMap();
let seq = 0;
/** Changes whenever the retouched faces draw a different picture. */
export const portraitKey = (faces) => (faces?.length ? faces.map((f) => IDS.get(f) || (IDS.set(f, ++seq), seq)).join(',') : '');

const LAYERS = new WeakMap(); // a face's outlines → its layers, for one state of the photo
function layersOf(g, source, sourceKey) {
  const had = LAYERS.get(g);
  if (had && had.key === sourceKey) return had;
  const w = source.width, h = source.height, box = faceBox(g, w, h), c = document.createElement('canvas');
  c.width = box.mw; c.height = box.mh;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high';
  x.drawImage(source, box.x, box.y, box.pw, box.ph, 0, 0, box.mw, box.mh);
  const made = { key: sourceKey, box, layers: faceLayers(x.getImageData(0, 0, box.mw, box.mh).data, g, box, w, h) };
  LAYERS.set(g, made);
  return made;
}

/**
 * Retouch the faces on a canvas that shows the photo.
 * @param {HTMLCanvasElement} canvas  @param {number[]} m the canvas matrix the photo was drawn with (core/lrgeom.js cropTransform)
 * @param source the photo (mended)  @param {string} sourceKey changes when the source does
 * @param {{x:number, y:number, img:ImageData}[]} [was] what the last call here changed: put back first
 * @param [wp] 几何 (core/lrwarp.js warpOf), when the canvas shows the straightened photo: the retouching goes where the face went
 * @param {boolean} [sharp] for the finished photo: 瘦脸 and 大眼 keep the finest grain
 * @returns {{x:number, y:number, img:ImageData}[]} what was there before, for the next call
 */
export function retouch(canvas, m, source, sourceKey, faces, was = [], wp = null, sharp = false) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true }), back = invertAffine(m), kept = [], pw = source.width, ph = source.height;
  const bend = wp ? (x, y) => { const p = warpPoint(wp, x / pw, y / ph); return [p[0] * pw, p[1] * ph]; } : null;
  const unbend = wp ? (x, y) => { const p = unwarpPoint(wp, x / pw, y / ph); return [p[0] * pw, p[1] * ph]; } : null;
  for (const p of [...was].reverse()) ctx.putImageData(p.img, p.x, p.y);
  for (const f of faces) {
    if (!skinEdited(f)) continue;
    const { box, layers } = layersOf(f.g, source, sourceKey), sum = mixLayers(layers, f), on = sum && coverOf(box, m, canvas.width, canvas.height, unbend);
    if (!on) continue;
    const img = ctx.getImageData(on.x, on.y, on.w, on.h);
    kept.push({ x: on.x, y: on.y, img: new ImageData(img.data.slice(), on.w, on.h) });
    addDelta(img.data, on.w, on.h, on.x, on.y, back, sum, box, bend);
    ctx.putImageData(img, on.x, on.y);
  }
  const shape = shapeOf(faces, pw, ph), on = shape && coverOf(shape.box, m, canvas.width, canvas.height, unbend);
  if (on) { // 瘦脸, 大眼: move what is there now, skin and all
    const img = ctx.getImageData(on.x, on.y, on.w, on.h), k = Math.hypot(m[0], m[1]);
    const toPhoto = (X, Y) => { const p = applyAffine(back, X, Y); return warpPoint(wp, p[0] / pw, p[1] / ph); };
    const toPicture = (u, v) => { const p = unwarpPoint(wp, u, v); return applyAffine(m, p[0] * pw, p[1] * ph); };
    kept.push({ x: on.x, y: on.y, img });
    ctx.putImageData(new ImageData(reshape(img.data, on.w, on.h, shiftGrid(shape, toPhoto, toPicture, on, Math.min(8, Math.max(1, Math.round(shape.face * k / 40)))), sharp), on.w, on.h), on.x, on.y);
  }
  return kept;
}

const NONE = Object.fromEntries(SKIN_KEYS.map((k) => [k, 0])); // 一键自然 leaves 瘦脸 and 大眼 as they are

export class PortraitTool {
  /**
   * @param {import('./editor-view.js').EditorView} view
   * @param {{edit:object, set:(edit:object, o:{label?:string, done?:boolean})=>void}} ctx the editor
   * @param {{toast:(text:string, ms?:number)=>void, status:(text:string)=>void}} hooks
   */
  constructor(view, ctx, hooks) {
    this.view = view; this.ctx = ctx; this.hooks = hooks;
    this.active = false; this.reset();
    this.panel = this.buildPanel();
  }
  /** Another photo: nobody has been looked for yet. */
  reset() { this.shapes = []; this.state = 'new'; this.sel = -1; this.thumbs = new Map(); }
  open() { this.active = true; if (this.state !== 'done') this.find(); }
  close() { this.active = false; this.hooks.status(''); }

  async find() {
    if (this.state === 'busy') return;
    const bmp = this.view.bmp, kept = () => this.ctx.edit.portrait.map((f) => f.g);
    this.state = 'busy'; this.shapes = kept();
    this.hooks.status('正在找人脸…');
    let found = null;
    try { found = (await findFaces(bmp, MAX_FACES)).map(faceShape); } catch (e) { console.error(e); }
    if (this.view.bmp !== bmp) return; // another photo is open by now
    const mine = kept(); // faces already retouched keep the outlines they were retouched with
    this.shapes = [...mine, ...(found || []).filter((g) => !mine.some((k) => sameFace(k, g)))].slice(0, MAX_FACES).sort((a, b) => boundsOf(a.oval).cx - boundsOf(b.oval).cx);
    this.state = found ? 'done' : 'failed';
    this.sel = -1; this.thumbs.clear();
    if (this.active) { this.hooks.status(''); this.panel.refresh(); }
  }

  /** The faces as they are now, retouched or not. */
  faces(edit = this.ctx.edit) { return this.shapes.map((g) => edit.portrait.find((f) => f.g === g || sameFace(f.g, g)) || { g, v: {}, amount: PORTRAIT_AMOUNT.def }); }
  chosen(edit) { const all = this.faces(edit); return this.sel < 0 ? all : all.slice(this.sel, this.sel + 1); }
  /** The edit with the chosen faces changed. */
  withFaces(edit, change) {
    const all = this.faces(edit);
    return newEdit({ ...edit, portrait: all.map((f, i) => (this.sel < 0 || this.sel === i ? { g: f.g, v: f.v, amount: f.amount, ...change(f) } : f)) });
  }

  thumb(g) {
    if (!this.thumbs.has(g)) {
      const bmp = this.view.bmp, b = boundsOf(g.oval), side = Math.max(b.w * bmp.width, b.h * bmp.height) * 1.15, c = el('canvas', { width: 64, height: 64, class: 'ed-face' });
      c.getContext('2d').drawImage(bmp, b.cx * bmp.width - side / 2, b.cy * bmp.height - side / 2, side, side, 0, 0, 64, 64);
      this.thumbs.set(g, c);
    }
    return this.thumbs.get(g);
  }

  buildPanel() {
    const box = el('div', { class: 'ed-portrait' }), head = el('div', { class: 'ed-row' }), people = el('div', { class: 'ed-chips ed-people', role: 'group', 'aria-label': '修哪一个人' }), body = el('div', { class: 'ed-body' }), note = el('p', { class: 'ed-note' });
    const slider = (spec, read, write) => makeSlider(spec, this.ctx, { read: (e) => { const f = this.chosen(e)[0]; return f ? read(f) : spec.def; }, write: (e, v) => this.withFaces(e, (f) => write(f, v)) });
    const amount = slider(PORTRAIT_AMOUNT, (f) => f.amount, (f, v) => ({ amount: v }));
    const sliders = [...PORTRAIT_SLIDERS, ...SHAPE_SLIDERS].map((s) => slider(s, (f) => f.v[s.key] || 0, (f, v) => ({ v: { ...f.v, [s.key]: v } })));
    body.append(amount.el, ...sliders.map((s) => s.el), note);
    box.append(head, people, body);
    const update = () => { for (const s of [amount, ...sliders]) s.update(); };
    const refresh = () => {
      if (!this.ctx.edit) return;
      const all = this.faces(), some = this.chosen().some((f) => Object.keys(f.v).length);
      const natural = all.length > 0 && this.chosen().every((f) => f.amount === 100 && SKIN_KEYS.every((k) => (f.v[k] || 0) === NATURAL[k]));
      head.hidden = !all.length;
      head.replaceChildren(
        el('button', { class: `ed-toggle${natural ? ' on' : ''}`, 'aria-pressed': natural ? 'true' : 'false', 'data-act': 'natural', onclick: () => this.ctx.set(this.withFaces(this.ctx.edit, (f) => ({ v: { ...f.v, ...(natural ? NONE : NATURAL) }, amount: 100 })), { label: '一键自然', done: true }) }, '一键自然'),
        el('button', { class: 'ed-text', disabled: !this.ctx.edit.portrait.length, onclick: () => this.ctx.set(resetGroup(this.ctx.edit, 'portrait'), { label: '清除人像', done: true }) }, '全部清除'),
      );
      people.hidden = all.length < 2;
      if (all.length > 1) people.replaceChildren(...[-1, ...all.keys()].map((i) => el('button', { class: i === this.sel ? 'on' : '', 'aria-pressed': i === this.sel ? 'true' : 'false', onclick: () => { this.sel = i; refresh(); } }, i < 0 ? null : this.thumb(all[i].g), i < 0 ? '所有人' : `第 ${i + 1} 位`)));
      for (const s of sliders) s.el.hidden = !all.length;
      amount.el.hidden = !some;
      note.replaceChildren(this.state === 'busy' && !all.length ? '正在找照片里的人脸。第一次用要联网准备一下，之后会快很多。'
        : this.state === 'failed' ? '没有准备好找人脸要用的东西，请连上网再试。'
          : !all.length ? '照片里没有找到够大的正脸。' : '人像只在手机上处理，不上传。按住照片看修改前。痣会留着；想去掉某一颗痣、一道疤，用「移除」点一下。瘦脸和大眼调得越多，脸旁边的直线越容易跟着弯。',
      ...(this.state === 'failed' ? [el('button', { class: 'ed-text', onclick: () => { this.find(); refresh(); } }, '再试一次')] : []));
      update();
    };
    return { el: box, refresh, live: update };
  }
}

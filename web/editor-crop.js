// 裁剪 on screen: the crop box with its eight handles and thirds lines, over the whole turned
// picture. Dragging a handle resizes the box, dragging inside moves the picture under it. All the
// arithmetic is core/lrgeom.js; this file only turns it into positions on screen.
import { cropPixels, panCrop, resizeCrop } from './core/lrgeom.js';

const PAD = 26; // room around the box, so the handles are easy to reach
const HANDLES = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];

export class CropTool {
  /**
   * @param {HTMLElement} stage
   * @param {import('./editor-view.js').EditorView} view its canvas shows the whole turned picture while this is open
   * @param {(crop:object, done:boolean)=>void} change called while dragging (done = false) and when the finger lifts
   */
  constructor(stage, view, change) {
    this.stage = stage; this.view = view; this.change = change;
    const box = this.box = document.createElement('div');
    box.className = 'ed-cropbox';
    box.hidden = true;
    box.innerHTML = '<i class="ed-thirds"></i>' + HANDLES.map(([x, y]) => `<b data-h="${x},${y}" style="left:${(x + 1) * 50}%;top:${(y + 1) * 50}%"></b>`).join('');
    stage.append(box);
    let drag = null;
    const down = (e) => {
      if (box.hidden || drag) return;
      const hd = e.target.closest?.('[data-h]');
      const [hx, hy] = hd ? hd.dataset.h.split(',').map(Number) : [0, 0];
      drag = { id: e.pointerId, size: !!hd, hx, hy, x: e.clientX, y: e.clientY, from: this.crop };
      try { stage.setPointerCapture(e.pointerId); } catch { /* not a live pointer */ }
      stage.classList.remove('settle');
      e.preventDefault();
    };
    const move = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y, { w, h } = this;
      this.crop = drag.size ? resizeCrop(drag.from, drag.hx, drag.hy, dx, dy, this.base.z, w, h) : panCrop(drag.from, dx, dy, this.base.z, w, h);
      if (!drag.size) this.rebase(false); // the picture follows the finger; the box stays put
      this.place();
      this.change(this.crop, false);
    };
    const up = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      stage.classList.add('settle');
      this.rebase(true);
      this.place();
      this.change(this.crop, true);
    };
    stage.addEventListener('pointerdown', down);
    stage.addEventListener('pointermove', move);
    stage.addEventListener('pointerup', up);
    stage.addEventListener('pointercancel', up);
    this.ro = new ResizeObserver(() => { if (!box.hidden) { this.rebase(true); this.place(); } });
    this.ro.observe(stage);
  }

  /** @param {object} crop @param {number} w @param {number} h the photo's own size */
  open(crop, w, h) {
    this.crop = crop; this.w = w; this.h = h;
    this.box.hidden = false;
    this.view.setFree(true);
    this.stage.classList.remove('settle');
    this.rebase(true);
    this.place();
  }
  close() {
    this.box.hidden = true;
    this.stage.classList.remove('settle');
    const s = this.view.canvas.style;
    s.transform = ''; s.transformOrigin = '';
    this.view.setFree(false);
  }
  /** The crop was changed from outside (长宽比, 旋转, 翻转, 拉直): show it, box centred again. */
  set(crop, settle = true) {
    this.crop = crop;
    this.stage.classList.toggle('settle', settle);
    this.rebase(true);
    this.place();
  }

  /** Where the picture sits: the crop's centre goes to the middle of the stage. fit = also pick the size anew. */
  rebase(fit) {
    const p = cropPixels(this.crop, this.w, this.h), sw = this.stage.clientWidth, sh = this.stage.clientHeight;
    const z = fit || !this.base ? Math.max(0.01, Math.min((sw - 2 * PAD) / p.W, (sh - 2 * PAD) / p.H)) : this.base.z;
    this.base = { cx: p.cx, cy: p.cy, z };
  }
  place() {
    const p = cropPixels(this.crop, this.w, this.h), b = this.base, sw = this.stage.clientWidth, sh = this.stage.clientHeight;
    const t = -this.crop.angle * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
    // the picture: its point (base.cx, base.cy) sits in the middle of the stage, turned about that point
    const cs = this.view.canvas.style;
    cs.width = `${p.ow * b.z}px`; cs.height = `${p.oh * b.z}px`;
    cs.left = `${sw / 2 - b.cx * b.z}px`; cs.top = `${sh / 2 - b.cy * b.z}px`;
    cs.transformOrigin = `${b.cx * b.z}px ${b.cy * b.z}px`;
    cs.transform = `rotate(${-this.crop.angle}deg)`;
    // the box: upright on screen, centred where the crop's centre is drawn
    const dx = (p.cx - b.cx) * b.z, dy = (p.cy - b.cy) * b.z;
    const fx = sw / 2 + c * dx - s * dy, fy = sh / 2 + s * dx + c * dy, fw = p.W * b.z, fh = p.H * b.z;
    const bs = this.box.style;
    bs.left = `${fx - fw / 2}px`; bs.top = `${fy - fh / 2}px`; bs.width = `${fw}px`; bs.height = `${fh}px`;
  }
}

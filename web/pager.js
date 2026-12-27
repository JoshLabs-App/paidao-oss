// 上一张 / 下一张: turning from one photo or video in the album to the next, like a phone's gallery.
// One Pager for each screen that shows a single item (the editor, and the plain viewer for videos):
// the neighbours wait on both sides of the picture and follow the finger; a mouse gets two arrows.
// The order is the album's, newest first: to the left (the next one) is the older one. When the
// album is narrowed to 留用 / 未标 / 排除 (web/flags.js), only those are gone through.
import { shownItems } from './flags.js';

const GAP = 24, SLIDE_MS = 220;
const ARROWS = { '-1': ['上一张', 'M15 5l-7 7 7 7'], 1: ['下一张', 'M9 5l7 7-7 7'] };

export class Pager {
  /**
   * @param {HTMLElement} stage the box the picture is in
   * @param {{parts:()=>HTMLElement[], turn:(id:number)=>Promise<boolean>, count:(text:string)=>void, list?:()=>Promise<object[]>}} on
   *   parts = what moves with the finger; turn = open that item, false when it could not leave this one;
   *   list = the items to go through, when they are not the album's as it is narrowed now (one with `src` is a picture at that address);
   *   count = "3 / 12", or '' when there is only one
   */
  constructor(stage, on) {
    this.stage = stage; this.on = on; this.id = null; this.near = {}; this.urls = []; this.busy = false;
    this.sides = {}; this.arrows = {};
    for (const dir of [-1, 1]) {
      const side = this.sides[dir] = document.createElement('div'), b = this.arrows[dir] = document.createElement('button');
      side.className = 'pager-side'; side.hidden = true;
      b.className = `glyph pager-arrow ${dir < 0 ? 'prev' : 'next'}`; b.hidden = true;
      b.setAttribute('aria-label', ARROWS[dir][0]);
      b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ARROWS[dir][1]}"/></svg>`;
      b.onpointerdown = (e) => e.stopPropagation(); // not a drag on the picture
      b.onclick = () => this.step(dir);
      stage.append(side, b);
    }
  }

  /** This item is on screen now: put everything back in the middle and get its neighbours ready. */
  async open(id) {
    this.close();
    this.id = id;
    const list = await (this.on.list?.() ?? shownItems(id)), i = list.findIndex((x) => x.id === id);
    if (this.id !== id || i < 0) return;
    for (const dir of [-1, 1]) {
      const it = this.near[dir] = list[i + dir] || null;
      this.arrows[dir].hidden = !it;
      // the small picture shows until the large one is decoded (and for a photo that is still being finished, web/shoot.js)
      this.sides[dir].style.backgroundImage = it?.src ? `url(${it.src})` : it ? [it.type === 'photo' && (!it.stale || it.edit) && it.blob, it.thumb].filter(Boolean).map((b) => { const u = URL.createObjectURL(b); this.urls.push(u); return `url(${u})`; }).join(', ') : '';
    }
    this.on.count(list.length > 1 ? `${i + 1} / ${list.length}` : '');
  }
  close() {
    this.id = null; this.near = {}; this.busy = false;
    this.place(0, false);
    for (const dir of [-1, 1]) { this.arrows[dir].hidden = this.sides[dir].hidden = true; this.sides[dir].style.backgroundImage = ''; }
    for (const u of this.urls) URL.revokeObjectURL(u);
    this.urls = [];
  }

  place(x, slide) {
    const w = this.stage.clientWidth + GAP, how = slide ? `translate ${SLIDE_MS}ms ease-out` : 'none';
    for (const el of this.on.parts()) { el.style.transition = slide || x ? how : ''; el.style.translate = x ? `${x}px` : ''; }
    for (const dir of [-1, 1]) {
      const s = this.sides[dir];
      if (this.near[dir]) s.hidden = false;
      s.style.transition = how; s.style.translate = `${x + dir * w}px`;
    }
  }
  /** The finger has moved dx sideways. Past the first or last one the picture only gives a little. */
  drag(dx) { if (!this.busy) this.place(this.near[dx < 0 ? 1 : -1] ? dx : dx * 0.25, false); }
  /** The finger let go after `ms`: far or fast enough turns, else the picture slides back. */
  drop(dx, ms) {
    if (this.busy) return;
    const far = Math.abs(dx) > this.stage.clientWidth * 0.25 || (Math.abs(dx) > 30 && Math.abs(dx) / Math.max(1, ms) > 0.35);
    if (far && this.near[dx < 0 ? 1 : -1]) this.step(dx < 0 ? 1 : -1);
    else this.back();
  }
  back() { this.place(0, true); }
  /** Turn to the next (1) or the one before (-1). */
  async step(dir) {
    const to = this.near[dir];
    if (this.busy || !to) return;
    this.busy = true;
    this.place(0, false); void this.sides[dir].offsetWidth; // where it slides from, for the arrows and keys
    this.place(-dir * (this.stage.clientWidth + GAP), true);
    await new Promise((ok) => setTimeout(ok, SLIDE_MS));
    // the neighbour's picture stays in the middle until the item itself is drawn and calls open()
    if (!(await this.on.turn(to.id).catch((e) => { console.error(e); return false; }))) { this.busy = false; this.back(); }
  }
}

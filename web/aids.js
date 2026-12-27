// 取景辅助 over the viewfinder: lines to compose by, a level, the histogram of the finished picture,
// stripes on what is blown out and red on what is sharp. All of it is drawn over the canvas, never on
// it, so nothing of it can get into a photo or a video. The arithmetic is core/aids.js.
import { GRIDS, aidsOf, levelOf, paintMarks } from './core/aids.js';
import { histogramOf } from './core/lrextra.js';
import { drawHistogram } from './histogram.js';
import { Probe } from './probe.js';
import { readHold } from './sensors.js';

const $ = (id) => document.getElementById(id);
const EVERY = 140; // ms between two looks at the picture
const PER_DEGREE = 6; // pixels the loose cross moves for a degree, up to REACH
const REACH = 60;

export class Aids {
  /** @param {{prefs:object, front:()=>boolean, finder:()=>object|null}} h finder: the viewfinder (web/viewfinder.js) */
  constructor(h) {
    this.h = h;
    this.on = h.prefs.aids = aidsOf(h.prefs.aids);
    this.next = 0; this.phase = 0; this.probe = null; this.shown = '';
    this.paint();
  }
  /** A setting changed. */
  paint() {
    const { grid, level, histogram, zebra, peaking } = this.on;
    $('grid-lines').innerHTML = `<path d="${GRIDS[grid].path}" vector-effect="non-scaling-stroke"/>`;
    if (!level) { $('level').hidden = true; this.shown = ''; }
    $('hist').hidden = !histogram;
    $('marks').hidden = !(zebra || peaking);
    this.clear();
  }
  /** After every frame the viewfinder draws. */
  frame(now) {
    if (this.on.level) this.level(levelOf(readHold(), this.h.front()));
    const { histogram, zebra, peaking } = this.on, vf = this.h.finder();
    if (!vf?.gl || !(histogram || zebra || peaking)) return;
    if (!this.probe) { try { this.probe = new Probe(vf); } catch (e) { console.warn('取景辅助 cannot read the picture here', e); this.on.histogram = this.on.zebra = this.on.peaking = false; this.paint(); return; } }
    const got = this.probe.take(now);
    if (got) this.show(got);
    if (now >= this.next && !this.probe.waiting) { this.next = now + EVERY; this.probe.ask(peaking, now); }
  }
  show({ px, w, h }) {
    if (this.on.histogram) drawHistogram($('hist'), histogramOf(px));
    if (!this.on.zebra && !this.on.peaking) return;
    const c = $('marks'), g = c.getContext('2d');
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; this.img = null; }
    this.img ||= g.createImageData(w, h);
    paintMarks(px, w, h, this.img.data, { ...this.on, phase: this.phase++ });
    g.putImageData(this.img, 0, 0);
  }
  level(l) {
    const box = $('level');
    box.hidden = !l; // the phone has not said how it is held
    if (!l) return;
    // the same picture is not set again: most of the time the phone hardly moves
    const key = l.flat ? `f${l.x.toFixed(1)},${l.y.toFixed(1)},${l.ok}` : `l${l.angle.toFixed(1)},${l.ok}`;
    if (key === this.shown) return;
    this.shown = key;
    box.classList.toggle('flat', l.flat); box.classList.toggle('ok', l.ok);
    const [still, loose] = box.children;
    if (l.flat) {
      const to = (v) => Math.max(-REACH, Math.min(REACH, v * PER_DEGREE)).toFixed(1);
      still.style.transform = ''; loose.style.transform = `translate(${to(l.x)}px, ${to(l.y)}px)`;
    } else { still.style.transform = `rotate(${l.rest}deg)`; loose.style.transform = `rotate(${l.angle.toFixed(1)}deg)`; }
  }
  /** The camera is opened again: what was read belongs to another picture. */
  clear() {
    this.probe?.drop();
    this.next = 0;
    drawHistogram($('hist'), null);
    const c = $('marks'); c.getContext('2d').clearRect(0, 0, c.width, c.height);
  }
}

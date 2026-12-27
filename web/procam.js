// 相机「专业」: the row of items under the picture (曝光 / 快门速度 / 感光度 / 白平衡 / 对焦) and the
// slider on the picture's lower edge, like Lightroom's camera. What a camera can do, the values
// and what is sent to it are core/procam.js; this file only shows them and passes on what was
// touched. The slider is the app's one slider (editor-panels.js). On a camera that can do none
// of it the 专业 button never shows.
import { ProCamera, PRO_NAMES, proAt, proPos, proSteps, proLabel, proIdle, proStart } from './core/procam.js';
import { el, icon, makeSlider } from './editor-panels.js';

const $ = (id) => document.getElementById(id);

export class ProPanel {
  /** @param {{toast:(t:string, ms?:number)=>void, reopen?:()=>boolean}} h reopen: open the showing camera anew; false when that cannot be done now */
  constructor(h) {
    this.h = h;
    this.cam = new ProCamera({ onChange: (why) => this.changed(why) });
    this.open = false;
    this.key = null; // the item whose slider is showing
    this.slider = null; // {el, update, c, auto}
    $('cam-pro').onclick = () => this.toggle();
    // a drag on the slider is not a swipe to the next filter, and not a zoom
    for (const n of ['touchstart', 'touchmove', 'touchend', 'wheel', 'click']) $('pro-slider').addEventListener(n, (e) => e.stopPropagation(), { passive: true });
  }

  /** A camera was opened: what it can do decides whether 专业 shows; what was set by hand carries over. */
  attach(track) { return this.cam.attach(track); }

  /** A scene (web/scenes.js) sets the camera itself: 专业 steps aside, and nothing set by hand is left on either side. */
  lend(on) {
    if (this.lent === on) return;
    this.lent = on; this.open = false; this.cam.reset();
    this.render();
  }

  toggle() {
    if ($('camera').classList.contains('recording')) { this.h.toast('录像时不能开关专业'); return; }
    this.open = !this.open;
    if (!this.open && this.cam.manual) { this.h.toast('已全部回自动', 1200); this.cam.reset(); } // nothing stays set by hand out of sight
    this.render();
  }

  pick(key) {
    if (proIdle(this.cam.state, key)) { this.h.toast('快门速度、感光度是手动时，曝光不起作用'); return; }
    this.key = this.key === key ? null : key;
    this.render();
  }

  changed(why) {
    if (why?.failed) this.h.toast('这台相机没有接受，已全部回自动');
    else if (why?.refused) this.h.toast(`${why.refused.map((k) => PRO_NAMES[k]).join('、')}这台相机调不了，已回自动`);
    else if (why?.stuck && !this.h.reopen?.()) {
      // a phone's browser keeps a white balance once it has one; only a camera opened anew is on automatic again
      this.h.toast(`${why.stuck.map((k) => PRO_NAMES[k]).join('、')}现在回不了自动，停止录像后再点一次`);
      this.cam.keep(why.stuck);
      return;
    }
    this.render();
  }

  render() {
    const cam = this.cam, open = cam.supported && this.open;
    const btn = $('cam-pro'), row = $('pro-row'), was = !row.hidden;
    btn.hidden = !cam.supported || !!this.lent;
    btn.classList.toggle('on', open);
    btn.setAttribute('aria-pressed', String(open));
    row.hidden = !open;
    $('camera').classList.toggle('pro', open);
    if (!open || !cam.control(this.key) || proIdle(cam.state, this.key)) this.key = null;
    if (open) {
      row.replaceChildren(...cam.controls.map((c) => {
        const v = cam.state[c.key], cls = [this.key === c.key && 'on', v != null && 'set', proIdle(cam.state, c.key) && 'idle'].filter(Boolean).join(' ');
        return el('button', { class: cls, 'data-pro': c.key, 'aria-pressed': String(this.key === c.key), onclick: () => this.pick(c.key) }, el('span', {}, PRO_NAMES[c.key]), el('b', {}, proLabel(c, v)));
      }), el('button', { class: 'pro-reset', 'data-pro': 'reset', disabled: !cam.manual, onclick: () => cam.reset() }, icon('rotl'), el('span', {}, '全部自动')));
    }
    this.showSlider();
    if (was !== open) dispatchEvent(new Event('resize')); // the picture has more or less room now
  }

  /** The slider of the chosen item. It is only built anew for another item or another camera: a drag must not lose its slider. */
  showSlider() {
    const band = $('pro-slider'), cam = this.cam, c = cam.control(this.key);
    band.hidden = !c;
    if (!c) { this.slider = null; band.replaceChildren(); return; }
    if (this.slider?.c !== c) {
      const n = proSteps(c);
      const at = () => Math.round(proPos(c, cam.state[c.key] ?? proStart(c, cam.settings())) * n); // on automatic: where the camera is now
      const s = makeSlider({ key: `pro-${c.key}`, name: PRO_NAMES[c.key], min: 0, max: n, step: 1, digits: 0, def: at() },
        { edit: {}, set: (e) => cam.set(c.key, proAt(c, e.v / n)) },
        { read: at, write: (_, v) => ({ v }), format: (v) => proLabel(c, cam.state[c.key] == null ? null : proAt(c, v / n)) });
      const auto = el('button', { class: 'ed-toggle', 'data-pro': 'auto', onclick: () => cam.auto(c.key) }, '自动');
      this.slider = { ...s, c, auto };
      band.replaceChildren(auto, s.el);
    }
    const isAuto = cam.state[c.key] == null;
    this.slider.auto.classList.toggle('on', isAuto);
    this.slider.auto.setAttribute('aria-pressed', String(isAuto));
    this.slider.update();
  }
}

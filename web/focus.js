// A finger held on the picture: the camera focuses there, makes that place as bright as it should be and
// stays so (锁定) until the mark is held again. A tap takes the photo (web/app.js tapStage), so only while
// 视频 is on does a tap focus too, for a few seconds. Only where a camera can be told a place: the Android
// app's own (web/camera.js canPoint).
const MOVED = 10; // px: a finger that moves is swiping to another filter, or zooming
const HOLD_MS = 500; // so long is a finger held to lock
const SETTLE_MS = 700; // the camera has found the distance and the brightness by then: now it can be kept
const BACK_MS = 5000;
const ON_MARK = 34; // px: half the mark, held here again = by itself again

export class TapFocus {
  /**
   * @param {{stage:HTMLElement, mark:HTMLElement, can:()=>boolean, tap:()=>boolean, say:(t:string)=>void, aim:(at:{x:number,y:number}|null, lock:boolean)=>void}} h
   *   stage: the box of the picture; mark: shows the place; tap: does a tap focus now, or is it the shutter; aim: tell the camera (0..1 across the box; null = by itself again)
   */
  constructor(h) {
    this.h = h;
    this.at = null; // the place in use
    this.held = false; // the finger that is down (or was, last) has been held: it is not a tap
    let from = null, hold = 0;
    const drop = () => { clearTimeout(hold); from = null; };
    h.stage.addEventListener('pointerdown', (e) => {
      const second = !!from;
      if (e.isPrimary) this.held = false;
      drop();
      if (second || !e.isPrimary || e.button || !h.can() || e.target.closest('button, [role=button], .pro-slider')) return;
      from = { x: e.clientX, y: e.clientY };
      hold = setTimeout(() => { this.held = true; if (this.on(from)) { this.clear(); h.say('已回到自动对焦'); } else this.aim(from, true); drop(); }, HOLD_MS);
    });
    h.stage.addEventListener('pointermove', (e) => { if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > MOVED) drop(); });
    h.stage.addEventListener('pointerup', () => { if (from && h.tap()) this.aim(from, false); drop(); });
    for (const n of ['pointercancel', 'pointerleave']) h.stage.addEventListener(n, drop);
    h.stage.addEventListener('touchstart', (e) => { if (e.touches.length > 1) drop(); }, { passive: true }); // two fingers zoom
  }
  /** Is this on the mark of a locked place? */
  on(p) {
    if (!this.at || !this.h.mark.classList.contains('locked')) return false;
    const r = this.h.stage.getBoundingClientRect();
    return Math.max(Math.abs(p.x - r.left - this.at.x * r.width), Math.abs(p.y - r.top - this.at.y * r.height)) <= ON_MARK;
  }
  /** @param {{x:number,y:number}} p on the screen */
  aim(p, lock) {
    const r = this.h.stage.getBoundingClientRect(), m = this.h.mark;
    this.forget();
    this.at = { x: Math.min(1, Math.max(0, (p.x - r.left) / r.width)), y: Math.min(1, Math.max(0, (p.y - r.top) / r.height)) };
    m.style.left = `${this.at.x * 100}%`; m.style.top = `${this.at.y * 100}%`;
    m.classList.remove('locked'); m.hidden = true; void m.offsetWidth; m.hidden = false; // (its little movement begins anew)
    this.h.aim(this.at, false);
    this.timer = lock ? setTimeout(() => { this.h.aim(this.at, true); m.classList.add('locked'); navigator.vibrate?.(15); }, SETTLE_MS) : setTimeout(() => this.clear(), BACK_MS);
  }
  /** The camera does it by itself again. */
  clear() { if (!this.at) return; this.forget(); this.h.aim(null, false); }
  /** Another camera, or none: there is nothing to tell. */
  forget() { clearTimeout(this.timer); this.at = null; this.h.mark.hidden = true; }
}

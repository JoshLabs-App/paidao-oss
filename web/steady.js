// Presses that were not meant: the buttons round the shutter (模式, 滤镜, 镜头, 相册, 换镜头) only answer to a clear tap.
// One guard for all of them, in front of their own click handlers; keys and screen readers pass.

const MOVED = 12; // px: the finger slid
export const AFTER_SHUTTER = 500; // ms: a thumb that has just taken a photo and lands beside the shutter
const AFTER_SLIDE = 300; // ms: a thumb that has just slid along a row

/**
 * @param {HTMLElement} box what holds the buttons
 * @param {{shutter:HTMLElement, free:string}} o free = selector of the parts that look after themselves
 */
export function steadyTaps(box, { shutter, free }) {
  let down = null, shotAt = -Infinity, slidAt = -Infinity;
  const fingers = new Set();
  const far = (e) => Math.hypot(e.clientX - down.x, e.clientY - down.y) > MOVED;
  box.addEventListener('pointerdown', (e) => {
    if (e.isPrimary) fingers.clear();
    fingers.add(e.pointerId);
    if (fingers.size > 1) { if (down) down.ok = false; return; }
    const b = e.target.closest('button'), r = b?.getBoundingClientRect(), now = e.timeStamp;
    // a phone's browser hands a touch beside a button to the button: only one that is really on it counts
    const on = !!r && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    down = { id: e.pointerId, x: e.clientX, y: e.clientY, ok: on && now - shotAt > AFTER_SHUTTER && now - slidAt > AFTER_SLIDE };
  }, true);
  box.addEventListener('pointermove', (e) => { if (down?.id === e.pointerId && fingers.has(e.pointerId) && far(e)) down.ok = false; }, true);
  const end = (e) => {
    fingers.delete(e.pointerId);
    if (down?.id !== e.pointerId) return;
    if (e.type === 'pointercancel' || far(e)) { down.ok = false; slidAt = e.timeStamp; } // (cancel: the row took the finger to scroll)
    if (shutter.contains(e.target)) shotAt = e.timeStamp;
  };
  for (const n of ['pointerup', 'pointercancel']) addEventListener(n, end, true);
  box.addEventListener('click', (e) => {
    if (!e.detail || !down || down.ok || shutter.contains(e.target) || e.target.closest(free)) return;
    e.stopPropagation(); e.preventDefault();
  }, true);
}

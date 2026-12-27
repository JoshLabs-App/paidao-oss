// The stage: the box the picture is shown in, inside the mat around it.

/** Size the stage to the picture's shape, as large as the mat allows. */
export function fitStage(mat, stage, out) {
  const cs = getComputedStyle(mat);
  const aw = mat.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const ah = mat.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  if (aw <= 0 || ah <= 0) return;
  const k = Math.min(aw / out.w, ah / out.h);
  stage.style.width = `${Math.floor(out.w * k)}px`;
  stage.style.height = `${Math.floor(out.h * k)}px`;
}

/** 全屏: the shape of the space the picture can fill. */
export function matShape(mat) {
  return mat.clientWidth && mat.clientHeight ? mat.clientWidth / mat.clientHeight : innerWidth / innerHeight;
}

/** Swipe sideways across the picture with one finger: step(1) for the next filter, step(-1) for the one before. */
export function swipeStep(stage, step) {
  let from = null;
  stage.addEventListener('touchstart', (e) => { from = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: e.timeStamp } : null; }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    if (!from || e.touches.length) return;
    const dx = e.changedTouches[0].clientX - from.x, dy = e.changedTouches[0].clientY - from.y;
    if (Math.abs(dx) > 45 && Math.abs(dx) > 1.8 * Math.abs(dy) && e.timeStamp - from.t < 700) step(dx < 0 ? 1 : -1);
    from = null;
  }, { passive: true });
}

/** One tap on the picture itself: not the end of a swipe, a drag or a pinch, and not a tap on a button lying on it. */
export function tapStage(stage, tap) {
  const down = new Map();
  let clean = true;
  const far = (e) => { const p = down.get(e.pointerId); return p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 12; };
  stage.addEventListener('pointerdown', (e) => {
    if (e.isPrimary) { down.clear(); clean = true; }
    down.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (down.size > 1) clean = false;
  });
  stage.addEventListener('pointermove', (e) => { if (far(e)) clean = false; });
  const up = (e) => { if (far(e)) clean = false; down.delete(e.pointerId); };
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', (e) => { clean = false; up(e); });
  stage.addEventListener('click', (e) => { if (clean && !e.target.closest('button, [role=button]')) tap(); });
}

/**
 * Pinch (or turn the wheel) on the picture to zoom.
 * @param {HTMLElement} stage
 * @param {{zoom:()=>number, set:(z:number)=>void, on:()=>boolean}} cam on = the camera is open
 */
export function pinchZoom(stage, cam) {
  let d0 = 0, z0 = 1;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  stage.addEventListener('touchstart', (e) => { if (e.touches.length === 2) { d0 = dist(e.touches); z0 = cam.zoom(); } }, { passive: true });
  stage.addEventListener('touchmove', (e) => {
    if (e.touches.length !== 2 || !d0) return;
    e.preventDefault();
    cam.set(z0 * dist(e.touches) / d0);
  }, { passive: false });
  stage.addEventListener('touchend', (e) => { if (e.touches.length < 2) d0 = 0; });
  stage.addEventListener('wheel', (e) => { if (cam.on()) { e.preventDefault(); cam.set(cam.zoom() * Math.exp(-e.deltaY / 400)); } }, { passive: false });
}

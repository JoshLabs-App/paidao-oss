// Looking closer at a picture or a video: pinch, double tap or wheel to zoom, one finger to move it,
// and sideways past its edge to the next one (web/pager.js). One set of gestures for every screen:
// the editor's picture (web/editor-view.js) and the plain viewer (ViewerZoom below).
const HOLD_MS = 350, TAP_MS = 300;

/**
 * A class on top of this one says what is zoomed: layers (the elements moved as one), outer() → {W, H}
 * (their size) and fit (screen pixels to one of those when the whole picture is shown).
 */
export class Zoomable {
  /** @param on {hold(on), tap(), placed(), swipe} – see EditorView; tap = one tap, once it is sure not to become two */
  constructor(stage, on = {}) {
    this.stage = stage; this.on = on;
    this.tool = null; // {down, move, up, cancel}; down answers whether it takes this one-finger gesture
    this.zoom = { z: 1, x: 0, y: 0 }; this.free = false; this.locked = false;
    this.grabs = true; // take the finger from the first touch (false: only once it moves, so what lies below still gets taps)
  }
  resetZoom() { this.zoom = { z: 1, x: 0, y: 0 }; this.applyZoom(); }
  applyZoom() {
    if (this.free) return;
    const z = this.zoom, sw = this.stage.clientWidth, sh = this.stage.clientHeight, o = this.outer();
    const mx = Math.max(0, (o.W * (this.fit || 1) * z.z - sw) / 2), my = Math.max(0, (o.H * (this.fit || 1) * z.z - sh) / 2);
    z.x = Math.min(mx, Math.max(-mx, z.x)); z.y = Math.min(my, Math.max(-my, z.y));
    for (const el of this.layers) el.style.transform = `translate(${z.x}px, ${z.y}px) scale(${z.z})`;
    this.on.placed?.();
  }
  /** Zoom to z, keeping the point (px, py) of the stage where it is. */
  zoomTo(nz, px, py) {
    const z = this.zoom, r = this.stage.getBoundingClientRect(), cx = px - r.left - r.width / 2, cy = py - r.top - r.height / 2;
    nz = Math.min(8, Math.max(1, nz));
    const f = nz / z.z;
    z.x = cx - (cx - z.x) * f; z.y = cy - (cy - z.y) * f; z.z = nz;
    this.applyZoom();
  }

  /** Would a sideways drag only pull the picture past its edge? (always so when it is not zoomed in) */
  atEdge(x, dx) {
    const mx = Math.max(0, (this.outer().W * (this.fit || 1) * this.zoom.z - this.stage.clientWidth) / 2);
    return dx > 0 ? x >= mx - 1 : x <= 1 - mx;
  }
  /** Double tap: glide to the new size instead of jumping. */
  glide(z, x, y) {
    const how = (v) => { for (const el of this.layers) el.style.transition = v; };
    how('transform .2s ease-out');
    this.zoomTo(z, x, y);
    clearTimeout(this.glideTimer); this.glideTimer = setTimeout(() => how(''), 220);
  }

  bindGestures() {
    const st = this.stage, pts = new Map();
    let hold = 0, holding = false, lastTap = 0, moved = false, start = null, pinch = null, tooling = false, swipe = null, tap = 0;
    const grab = (e) => { try { st.setPointerCapture(e.pointerId); } catch { /* not a live pointer */ } };
    const endHold = () => { clearTimeout(hold); if (holding) { holding = false; this.on.hold?.(false); } };
    st.addEventListener('pointerdown', (e) => {
      if (this.locked) return;
      if (this.grabs) grab(e);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1 && this.tool?.down(e)) { tooling = true; moved = true; return; }
      if (pts.size === 2 && tooling) { tooling = false; this.tool?.cancel(); }
      if (pts.size === 1) {
        moved = false; start = { x: e.clientX, y: e.clientY, zx: this.zoom.x, zy: this.zoom.y, t: e.timeStamp };
        if (this.on.hold) hold = setTimeout(() => { if (!moved && pts.size === 1) { holding = true; this.on.hold?.(true); } }, HOLD_MS);
      } else if (pts.size === 2) {
        endHold();
        if (swipe) { swipe.back(); swipe = null; }
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: this.zoom.z, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
      }
    });
    st.addEventListener('pointermove', (e) => {
      if (this.locked || !pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (tooling) { if (pts.size === 1) this.tool?.move(e); return; }
      if (pts.size === 2 && pinch) {
        const [a, b] = [...pts.values()], mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        this.zoom.x += mx - pinch.mx; this.zoom.y += my - pinch.my; pinch.mx = mx; pinch.my = my; // two fingers also move the picture
        this.zoomTo(pinch.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, mx, my);
        moved = true;
      } else if (pts.size === 1 && start) {
        const dx = e.clientX - start.x, dy = e.clientY - start.y;
        if (Math.hypot(dx, dy) > 8) {
          if (!moved && !holding && Math.abs(dx) > 1.2 * Math.abs(dy) && this.atEdge(start.zx, dx)) swipe = this.on.swipe || null;
          if (!moved && !this.grabs) grab(e);
          moved = true; if (!holding) clearTimeout(hold);
        }
        if (swipe) swipe.drag(dx);
        else if (moved && !holding && this.zoom.z > 1) { this.zoom.x = start.zx + dx; this.zoom.y = start.zy + dy; this.applyZoom(); }
      }
    });
    const up = (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (tooling) { tooling = false; if (e.type === 'pointerup') this.tool?.up(e); else this.tool?.cancel(); return; }
      const wasHolding = holding;
      endHold();
      if (pts.size < 2) pinch = null;
      if (swipe) { if (e.type === 'pointerup') swipe.drop(e.clientX - start.x, e.timeStamp - start.t); else swipe.back(); swipe = null; }
      if (pts.size === 1) { const [p] = pts.values(); start = { x: p.x, y: p.y, zx: this.zoom.x, zy: this.zoom.y, t: e.timeStamp }; } // one finger of a pinch stays: go on from here
      if (pts.size || this.locked) return;
      if (!moved && !wasHolding && e.type === 'pointerup') {
        const now = performance.now();
        if (now - lastTap < TAP_MS) { this.glide(this.zoom.z > 1 ? 1 : Math.max(2, 1 / (this.fit || 1) / (window.devicePixelRatio || 1)), e.clientX, e.clientY); lastTap = 0; clearTimeout(tap); } else { lastTap = now; if (this.on.tap) tap = setTimeout(() => this.on.tap(), TAP_MS); }
      }
    };
    st.addEventListener('pointerup', up);
    st.addEventListener('pointercancel', up);
    st.addEventListener('wheel', (e) => { if (this.locked) return; e.preventDefault(); this.zoomTo(this.zoom.z * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX, e.clientY); }, { passive: false });
  }
}

const CONTROLS = 90; // pixels at the bottom of a video that belong to its own controls

/** The plain viewer: a video with its own controls, or a photo without its original. */
export class ViewerZoom extends Zoomable {
  /** @param {HTMLElement} stage  @param {HTMLCanvasElement} photo  @param {HTMLVideoElement} video  @param {import('./pager.js').Pager} pager */
  constructor(stage, photo, video, pager) {
    super(stage, {
      swipe: pager,
      // zoomed in, the video's own controls would be enlarged and out of reach: they go, and a tap plays or pauses
      placed: () => { const whole = this.zoom.z === 1; if (video.controls !== whole) video.controls = whole; },
      tap: () => { if (!video.hidden && this.zoom.z > 1) { if (video.paused) video.play().catch(() => {}); else video.pause(); } },
    });
    this.photo = photo; this.video = video; this.grabs = false;
    this.tool = { down: (e) => !video.hidden && this.zoom.z === 1 && e.clientY > stage.getBoundingClientRect().bottom - CONTROLS, move() {}, up() {}, cancel() {} };
    this.bindGestures();
    new ResizeObserver(() => this.applyZoom()).observe(stage);
  }
  get layers() { return [this.photo, this.video]; }
  outer() {
    const v = this.video, W = v.hidden ? this.photo.width : v.videoWidth, H = v.hidden ? this.photo.height : v.videoHeight;
    return W && H ? { W, H } : { W: this.stage.clientWidth || 1, H: this.stage.clientHeight || 1 };
  }
  get fit() { const { W, H } = this.outer(); return Math.min(this.stage.clientWidth / W, this.stage.clientHeight / H); }
}

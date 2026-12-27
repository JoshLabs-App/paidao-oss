// The filter strip: one component for the camera and for a finished photo. Every filter is
// shown as a small picture of what is in front of the camera (or of the photo) with that filter
// on it, made by the same applyColor as the saved photo, so choosing is looking, not guessing
// from a name. They are painted in a worker (web/filters-worker.js). Swiping across the viewfinder steps through the same order (web/stage.js).
import { PRESETS, presetOrder } from './core/index.js';
import { profileNamed, profileById, profilesVersion } from './core/lutprofile.js';

const SIDE = 96; // pixels of a thumbnail

/** Press and hold (or right-click). The tap that would follow is swallowed; moving the finger cancels it. */
export function onHold(b, act, ms = 520) {
  let t = 0, fired = false, at = 0;
  const fire = () => { clearTimeout(t); if (!fired) { fired = true; act(); } };
  const stop = () => { clearTimeout(t); at = 0; };
  b.addEventListener('pointerdown', () => { stop(); fired = false; at = performance.now(); t = setTimeout(fire, ms); });
  // a busy phone may run the timer late: the length of the press counts too
  b.addEventListener('pointerup', () => { if (at && performance.now() - at >= ms) fire(); stop(); });
  for (const n of ['pointerleave', 'pointercancel']) b.addEventListener(n, stop);
  b.addEventListener('pointermove', (e) => { if (Math.abs(e.movementX) + Math.abs(e.movementY) > 6) stop(); });
  b.addEventListener('contextmenu', (e) => { e.preventDefault(); if (e.pointerType !== 'touch') fire(); });
  b.addEventListener('click', (e) => { if (fired) { e.stopImmediatePropagation(); e.preventDefault(); fired = false; } }, true);
}

/** "In the City - Pascal" → "In the City": the maker's name does not fit under a thumbnail. */
export function shortName(name) {
  const [head, ...rest] = name.split(/\s+-\s+/);
  return /[\p{L}\p{N}]/u.test(head) || !rest.length ? head : rest.join(' - ');
}
const family = (id) => (id === 'natural' ? '' : PRESETS[id].lut ? 'LUT' : PRESETS[id].lr ? '预设' : PRESETS[id].mono ? '黑白' : '彩色');

/**
 * @param {HTMLElement} box
 * @param {object} o
 * @param {()=>({src:CanvasImageSource, w:number, h:number, rect?:{x:number,y:number,w:number,h:number}, mirror?:boolean}|null)} o.source
 *   the picture to show the filters on: its size in pixels and the part of it that counts (0..1)
 * @param {(id:string)=>void} o.pick
 * @param {(id:string)=>void} [o.hold] long-press
 * @param {()=>void} [o.add] shows 导入 at the end
 * @param {()=>void} [o.adjust] a tap on the filter that is already chosen
 * @param {(id:string)=>object|null} [o.edit] what 调色 made of a filter (the same object until it changes), null = as it came
 */
export function createFilterStrip(box, { source, pick, hold, add, adjust, edit = () => null }) {
  const worker = new Worker(new URL('./filters-worker.js', import.meta.url), { type: 'module' });
  const known = new Map(), tables = new Set(), tuned = new Map(); // the Lightroom presets, the colour tables (LUTs) and the changed filters the worker has been told about
  let tablesAt = profilesVersion();
  let ids = [], key = '', current = null, no = 0, taking = false;
  const tiles = new Map(); // id -> {b, ctx, no: the snapshot it shows}
  worker.onmessage = ({ data: m }) => {
    const t = tiles.get(m.id);
    if (!t || m.no < t.no) return;
    t.ctx.putImageData(new ImageData(new Uint8ClampedArray(m.px), SIDE, SIDE), 0, 0);
    t.no = m.no;
  };
  /** Ask for the tiles on screen that do not show the latest snapshot yet; the chosen one first. */
  const paintVisible = () => {
    if (!no || !box.offsetWidth) return;
    let gone;
    if (tablesAt !== profilesVersion()) { // a LUT came or went: what names one is drawn again
      tablesAt = profilesVersion();
      gone = [...tables].filter((id) => !profileById(id));
      for (const id of gone) tables.delete(id);
      for (const [id, t] of tiles) if (PRESETS[id]?.lr?.look || edit(id)?.look) t.no = -1;
    }
    const l = box.scrollLeft - 80, r = box.scrollLeft + box.clientWidth + 80;
    const want = ids.filter((id) => { const t = tiles.get(id), x = t.b.offsetLeft - box.offsetLeft; return t.no !== no && x < r && x + t.b.offsetWidth > l; })
      .sort((a, b) => (b === current) - (a === current));
    const looks = {}, edits = {}, profiles = [];
    for (const id of want) {
      const p = PRESETS[id], e = edit(id);
      if ((tuned.get(id) || null) !== e) { tuned.set(id, e); edits[id] = e; }
      if (p.lr && known.get(id) !== p) { known.set(id, p); looks[id] = { name: p.name, ...p.lr }; }
      const look = e ? e.look : p.lr?.look, table = look && profileNamed(look.name);
      if (table && !tables.has(table.id)) { tables.add(table.id); profiles.push(table); }
    }
    worker.postMessage({ looks, edits, profiles, gone, want });
  };
  box.addEventListener('scroll', paintVisible, { passive: true });

  function build(rec, pinned) {
    box.replaceChildren(); tiles.clear();
    let last = '';
    ids.forEach((id) => {
      const fam = family(id), front = id === rec || pinned.includes(id);
      if (!front && fam && fam !== last) box.append(Object.assign(document.createElement('i'), { className: 'fam', textContent: fam }));
      if (!front) last = fam;
      const b = document.createElement('button'), c = Object.assign(document.createElement('canvas'), { width: SIDE, height: SIDE });
      const name = Object.assign(document.createElement('span'), { textContent: shortName(PRESETS[id].name) });
      b.dataset.preset = id;
      b.setAttribute('aria-label', PRESETS[id].name);
      b.append(c, name);
      if (id === rec) b.append(Object.assign(document.createElement('small'), { textContent: '推荐' }));
      if (hold) onHold(b, () => hold(id));
      if (adjust) b.append(Object.assign(document.createElement('i'), { className: 'adj', innerHTML: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h9M18 8h2M4 16h2M11 16h9"/><circle cx="15.5" cy="8" r="2.4"/><circle cx="8.5" cy="16" r="2.4"/></svg>' }));
      b.addEventListener('click', () => (adjust && id === current ? adjust() : pick(id)));
      box.append(b);
      tiles.set(id, { b, ctx: c.getContext('2d'), no: -1 });
    });
    if (add) {
      const b = document.createElement('button');
      b.className = 'add';
      b.setAttribute('aria-label', '导入 Lightroom 预设或 LUT');
      b.innerHTML = '<b><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5.5v13M5.5 12h13"/></svg></b><span>导入</span>';
      b.onclick = add;
      box.append(b);
    }
  }

  return {
    /** Show the list with `on` chosen. Only rebuilt when the list itself changed. */
    render({ pinned = [], rec, on }) {
      ids = presetOrder(pinned, rec);
      const k = JSON.stringify([ids.map((id) => [id, PRESETS[id].name]), rec, pinned]);
      const fresh = k !== key;
      if (fresh) { key = k; build(rec, pinned); }
      const moved = fresh || on !== current;
      current = on;
      for (const [id, { b }] of tiles) { b.classList.toggle('on', id === on); b.classList.toggle('tuned', !!edit(id)); b.setAttribute('aria-pressed', String(id === on)); }
      const b = tiles.get(on)?.b;
      if (b && moved && box.offsetWidth) box.scrollTo({ left: b.offsetLeft - box.offsetLeft - (box.clientWidth - b.offsetWidth) / 2, behavior: fresh ? 'auto' : 'smooth' });
      paintVisible();
    },
    /** Take a new snapshot of the picture and bring the tiles on screen up to date. */
    async refresh() {
      const s = source();
      if (!s || taking || !box.offsetWidth) return;
      const r = s.rect || { x: 0, y: 0, w: 1, h: 1 }, rw = r.w * s.w, rh = r.h * s.h, side = Math.floor(Math.min(rw, rh));
      taking = true;
      try {
        const shot = await createImageBitmap(s.src, Math.floor(r.x * s.w + (rw - side) / 2), Math.floor(r.y * s.h + (rh - side) / 2), side, side, { resizeWidth: SIDE, resizeHeight: SIDE, resizeQuality: 'medium' });
        worker.postMessage({ no: ++no, shot, mirror: !!s.mirror }, [shot]);
        paintVisible();
      } catch { /* no frame yet */ } finally { taking = false; }
    },
    /** 调色 has changed a filter: its small picture is made again. */
    retune(id) { const t = tiles.get(id); if (t) { t.no = -1; t.b.classList.toggle('tuned', !!edit(id)); paintVisible(); } },
    /** The filter `by` places away from the chosen one, going round at the ends. */
    neighbour: (by) => ids[(ids.indexOf(current) + by + ids.length) % ids.length],
    toStart() { box.scrollTo({ left: 0 }); },
  };
}

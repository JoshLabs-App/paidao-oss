// 选片: of many photos of one scene, say which to keep. The photos of a series one at a time and large;
// swiping, or the row of small ones, goes to the next, and zoomed in it stays on the same spot, so that
// two faces can be compared. What is kept gets 留用; the rest goes to 最近删除 (web/bin.js) in one go.
// 推荐, 糊 and 闭眼 are hints and decide nothing. Which photos are a series: core/series.js, web/series.js.
import { greyOf, detailOf, eyesShut, judge, planSaid } from './core/series.js';
import { flagOf, withFlag } from './core/flags.js';
import { getItem, listItems, patchItem } from './album.js';
import { keepOriginal } from './gallery.js';
import { seriesOf } from './series.js';
import { el, icon } from './editor-panels.js';
import { Pager } from './pager.js';
import { ViewerZoom } from './zoom.js';

const LOOK = 1024, FACE = 640, FACES_AT_MOST = 24; // pixels detail is measured on, and faces are looked for in; longer series do without the faces
const TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const SAYS = { soft: '糊', shut: '闭眼' };
const K = { h: null, ui: {}, groups: [], at: 0, items: [], i: 0, picked: new Set(), seen: [], from: 'album', open: false, busy: false, turn: 0, urls: [], pager: null, zoom: null };
const now = () => K.items[K.i];

/** @param {object} h {show(view), toast, ready(item):Promise<item>, remove (the remover of web/gallery.js), closed(from)} from web/app.js */
export function initKeep(h) {
  K.h = h;
  const u = K.ui, root = document.getElementById('keep');
  u.count = el('span', { role: 'status' }); u.group = el('small', {});
  u.photo = el('canvas', { class: 'keep-photo' }); u.tag = el('span', { class: 'keep-tag', hidden: true });
  const video = el('video', { hidden: true }); // the viewer's zoom also knows videos
  u.stage = el('div', { class: 'r-media' }, u.photo, video, u.tag);
  u.strip = el('div', { class: 'keep-strip', role: 'group', 'aria-label': '这一组的照片' });
  u.out = el('button', { class: 'keep-out', onclick: () => takeOut().catch(failed) }, '这张不算这一组');
  u.keep = el('button', { class: 'btn line light', onclick: toggle });
  u.done = el('button', { class: 'btn solid light', onclick: () => finish().catch(failed) });
  root.append(el('header', { class: 'keep-top' }, el('button', { class: 'glyph', 'aria-label': '先不挑', onclick: close }, icon('close')), u.count, u.group),
    u.stage, u.strip, u.out, el('div', { class: 'actions' }, u.keep, u.done));
  K.pager = new Pager(u.stage, { parts: () => [u.photo], list: async () => K.items, turn: async (id) => { await go(K.items.findIndex((x) => x.id === id)); return true; }, count() {} });
  K.zoom = new ViewerZoom(u.stage, u.photo, video, K.pager);
  new ResizeObserver(placeTag).observe(u.stage);
  addEventListener('keydown', (e) => {
    if (!K.open || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') K.pager.step(e.key === 'ArrowRight' ? 1 : -1);
    else if (e.key.toLowerCase() === 'p') toggle(); else if (e.key === 'Escape') close(); else return;
    e.preventDefault();
  });
}
/** Photos are being chosen: the app must not be updated now. */
export const keepBusy = () => K.open;
/** Android's back button. */
export function keepBack() { if (!K.open) return false; close(); return true; }
const failed = (e) => { K.busy = false; console.error(e); K.h.toast('没做成：手机空间可能不够了'); };

/** Open the series this photo is in. @param {number} id @param {string} from 'album' or 'camera': where ✕ goes @param {boolean} [here] begin with this photo, not with the first */
export async function openKeep(id, from, here = false) {
  // oldest first, the way they were taken
  K.groups = (await seriesOf(await listItems())).map((s) => s.map((x) => x.id).reverse());
  K.at = K.groups.findIndex((s) => s.includes(id)); K.from = from;
  if (K.at < 0) { K.h.toast('这几张不像同一个场景，在相册里分开放着'); return K.h.closed(from); }
  K.all = K.groups.length;
  await openGroup(here ? K.groups[K.at].indexOf(id) : 0);
}
async function openGroup(first = 0) {
  K.items = (await Promise.all(K.groups[K.at].map((id) => getItem(id)))).filter(Boolean);
  if (K.items.length < 2) return next();
  K.open = true; K.busy = false; K.turn++;
  K.picked = new Set(K.items.filter((x) => flagOf(x) === 'pick').map((x) => x.id));
  K.seen = K.items.map(() => null);
  K.h.show('keep');
  strip();
  K.zoom.resetZoom();
  await go(first);
  look(K.turn).catch((e) => console.error(e));
}
/** This series is done: the next one that waits, or back. */
async function next() {
  K.groups.splice(K.at, 1);
  if (K.at >= K.groups.length) K.at = 0;
  if (K.groups.length) return openGroup();
  close();
}
function shut() {
  K.open = false; K.turn++; K.pager.close();
  for (const u of K.urls) URL.revokeObjectURL(u);
  K.urls = []; K.ui.strip.replaceChildren();
  K.ui.photo.width = K.ui.photo.height = 1;
}
function close() { shut(); K.h.closed(K.from); }

// ---------- on screen ----------
function strip() {
  for (const u of K.urls) URL.revokeObjectURL(u);
  K.urls = K.items.map((x) => URL.createObjectURL(x.thumb));
  K.ui.strip.replaceChildren(...K.items.map((x, i) => {
    const b = el('button', { 'data-id': x.id, style: `background-image:url(${K.urls[i]})`, onclick: () => { if (!K.pager.busy && i !== K.i) go(i).catch((e) => console.error(e)); } }, el('i', {}), el('span', {}));
    b.querySelector('i').innerHTML = TICK;
    return b;
  }));
}
/** Show photo i, at the zoom and on the spot the last one was. */
async function go(i) {
  const turn = K.turn, item = K.items[i];
  if (!item) return;
  K.i = i; paint();
  let shown = item;
  if (item.stale) { shown = await K.h.ready(item); if (turn !== K.turn) return; Object.assign(item, { blob: shown.blob, stale: shown.stale }); }
  const bmp = await createImageBitmap(item.blob);
  if (turn !== K.turn || now() !== item) return bmp.close?.(); // gone on in the meantime
  const c = K.ui.photo;
  c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0); bmp.close?.();
  K.zoom.applyZoom(); placeTag();
  await K.pager.open(item.id);
}
/** The hint lies in the picture's corner, not across its edge. */
function placeTag() {
  const { stage, photo, tag } = K.ui, f = K.zoom.fit;
  tag.style.left = `${Math.max(0, (stage.clientWidth - photo.width * f) / 2) + 12}px`; tag.style.top = `${Math.max(0, (stage.clientHeight - photo.height * f) / 2) + 12}px`;
}
function paint() {
  const u = K.ui, item = now(), n = K.items.length, on = K.picked.has(item.id), { best, marks } = judge(K.seen);
  u.count.textContent = `${K.i + 1} / ${n}`;
  u.group.textContent = K.all > 1 ? `第 ${K.all - K.groups.length + 1} 组，共 ${K.all} 组` : '';
  const says = (i) => (i === best ? '推荐' : SAYS[marks[i]] || '');
  u.tag.textContent = K.i === best ? '推荐 · 最清楚' : says(K.i); u.tag.hidden = !u.tag.textContent;
  [...u.strip.children].forEach((b, i) => {
    const kept = K.picked.has(K.items[i].id), what = says(i);
    b.classList.toggle('cur', i === K.i); b.classList.toggle('kept', kept);
    b.lastChild.textContent = what; b.lastChild.hidden = !what;
    b.setAttribute('aria-label', [`第 ${i + 1} 张`, what, kept && '留用'].filter(Boolean).join('，'));
    if (i === K.i) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
  });
  const cur = u.strip.children[K.i];
  u.strip.scrollTo({ left: cur.offsetLeft - (u.strip.clientWidth - cur.offsetWidth) / 2, behavior: 'smooth' });
  u.keep.innerHTML = on ? `<i class="keep-tick">${TICK}</i>已留这张` : '留这张';
  u.keep.setAttribute('aria-pressed', String(on));
  u.done.textContent = planSaid(K.picked.size, n); u.done.disabled = !K.picked.size;
}
function toggle() {
  if (K.busy) return;
  const { id } = now();
  if (!K.picked.delete(id)) { K.picked.add(id); navigator.vibrate?.(15); }
  paint();
}

// ---------- done ----------
async function finish() {
  if (K.busy || !K.picked.size) return;
  K.busy = true;
  const ids = K.items.map((x) => x.id), first = ids[0], kept = K.items.filter((x) => K.picked.has(x.id)), rest = K.items.filter((x) => !K.picked.has(x.id));
  const was = new Map(kept.map((x) => [x.id, flagOf(x)]));
  for (const x of kept) { withFlag(x, 'pick').sorted = true; await patchItem(x.id, (it) => { withFlag(it, 'pick').sorted = true; }); }
  const undone = async () => {
    for (const [id, flag] of was) await patchItem(id, (it) => { delete withFlag(it, flag).sorted; });
    if (K.open) shut();
    await openKeep(first, 'album');
  };
  const said = rest.length ? `留了 ${kept.length} 张，收走 ${rest.length} 张` : `${kept.length} 张都留下了`;
  if (rest.length) await K.h.remove(rest, null, 'album', null, { said, leave: next, undone });
  else { await next(); K.h.toast(said, 6000, ['撤销', () => undone().catch(failed)]); }
  for (const x of kept) await keepOriginal(x);
}
/** The photo on screen is of something else: on its own in the album from now on. */
async function takeOut() {
  if (K.busy) return;
  K.busy = true;
  const item = now();
  await patchItem(item.id, (it) => { it.sorted = true; });
  K.groups[K.at] = K.groups[K.at].filter((id) => id !== item.id);
  K.picked.delete(item.id); K.seen.splice(K.i, 1); K.items.splice(K.i, 1);
  K.busy = false;
  K.h.toast('这张单独放回相册了');
  if (K.items.length < 2) return next();
  strip();
  await go(Math.min(K.i, K.items.length - 1));
}

// ---------- hints ----------
const canvasOf = (bmp, long) => {
  const k = Math.min(1, long / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0, c.width, c.height);
  return { c, g };
};
const rest = (ms = 0) => new Promise((ok) => setTimeout(ok, ms));
/** Measure the originals one by one, first how sharp they are; then, when the face model can be had, their faces and eyes. */
async function look(turn) {
  const list = [...K.items], put = (x, what) => { const i = K.items.indexOf(x); if (i >= 0) { K.seen[i] = { ...K.seen[i], ...what }; paint(); } };
  const each = async (what) => {
    for (const x of list) {
      await rest(20);
      if (turn !== K.turn) return;
      try {
        const bmp = await createImageBitmap(x.raw);
        try { if (turn === K.turn) await what(x, bmp); } finally { bmp.close?.(); }
      } catch (e) { console.error(e); put(x, { whole: K.seen[K.items.indexOf(x)]?.whole || 0 }); }
    }
  };
  const read = (bmp) => { const { c, g } = canvasOf(bmp, LOOK); return { grey: greyOf(g.getImageData(0, 0, c.width, c.height).data), w: c.width, h: c.height }; };
  await each((x, bmp) => { const p = read(bmp); put(x, { whole: detailOf(p.grey, p.w, p.h) }); });
  if (turn !== K.turn || list.length > FACES_AT_MOST) return;
  let reader = null;
  try { reader = await (await import('./detector.js')).createFaceReader(); } catch (e) { console.warn('no hints about faces', e); return; }
  try {
    await each((x, bmp) => {
      const faces = reader.read(canvasOf(bmp, FACE).c);
      if (!faces.length) return;
      const box = (f) => { const xs = f.points.map((p) => p.x), ys = f.points.map((p) => p.y); return { x0: Math.max(0, Math.min(...xs)), x1: Math.min(1, Math.max(...xs)), y0: Math.max(0, Math.min(...ys)), y1: Math.min(1, Math.max(...ys)) }; };
      const p = read(bmp), big = faces.map(box).sort((a, b) => (b.x1 - b.x0) - (a.x1 - a.x0))[0];
      put(x, { face: detailOf(p.grey, p.w, p.h, big), shut: eyesShut(faces) });
    });
  } finally { reader.close(); }
}

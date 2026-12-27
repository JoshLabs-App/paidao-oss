// 手机相册: the album page's second half, in the apps only: every photo on the phone, by day and by folder.
// Nothing on the phone is changed. 编辑 puts a copy into the album (item.phoneId says of which photo) and opens
// the editor; from then on the photo shows here the way it was edited. A copy that was only looked at in the
// editor is let go of again. Several at once: copied, and 批量 (web/batch.js) goes on with 滤镜 / LUT.
import { listItems, getItem, deleteItem } from './album.js';
import { importPhotos } from './import.js';
import { canBrowsePhone, phoneAccess, askPhone, phoneSettings, phoneAlbums, phoneList, phonePic, loadPhone } from './native.js';
import { flagOf } from './core/flags.js';
import { dayKey, dayName } from './core/days.js';
import { el, icon } from './editor-panels.js';
import { EDITED } from './flags.js';
import { Pager } from './pager.js';
import { ViewerZoom } from './zoom.js';

const PAGE = 120, SMALL = 360, LARGE = 1600, AT_MOST = 50; // photos fetched at a time; pixels of a small and of the large one; copied in one go
const P = { h: null, on: false, open: false, busy: false, picking: false, picked: new Set(), album: '', list: [], end: false, i: 0, run: 0, day: 0, scroll: 0, state: '', known: new Map(), urls: new Map(), fresh: null, ui: {}, pager: null, zoom: null, more: null };
const $ = (id) => document.getElementById(id);
const showing = (view) => $(view).classList.contains('active');
const now = () => P.list[P.i];
const pad = (n) => String(n).padStart(2, '0');

/** @param {object} h {show(view), toast, album():Promise (draws the album page), open(item) (into the editor, from 'phone'), choose(ids) (批量 with these)} from web/app.js */
export function initPhone(h) {
  P.h = h;
  if (!canBrowsePhone) return;
  const u = P.ui, where = $('a-where');
  where.hidden = false;
  u.tabs = [['拍到', false], ['手机相册', true]].map(([name, on]) => el('button', { role: 'tab', onclick: () => turnOn(on) }, name));
  where.append(...u.tabs);
  u.folders = el('div', { class: 'tabs folders', role: 'tablist', 'aria-label': '文件夹' });
  u.note = el('div', { class: 'phone-note', hidden: true });
  u.pick = el('button', { class: 'btn line', onclick: () => pickMode(!P.picking) }, '选择');
  u.tools = el('div', { class: 'album-add' }, u.pick);
  u.grid = el('div', { class: 'photo-grid phone-grid' });
  u.foot = el('div', { class: 'phone-foot', 'aria-hidden': 'true' });
  u.said = el('span', { role: 'status' });
  u.go = el('button', { class: 'btn solid', onclick: () => copyPicked().catch(failed) }, '套滤镜');
  u.bar = el('div', { class: 'pickbar', hidden: true }, u.said, el('button', { class: 'btn line', onclick: () => pickMode(false) }, '取消'), u.go);
  $('a-phone').append(u.note, u.folders, u.tools, u.grid, u.foot, u.bar);
  new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) fill(); }, { rootMargin: '1200px' }).observe(u.foot);

  u.when = el('span', { role: 'status' }); u.what = el('small', {});
  u.photo = el('canvas', { class: 'keep-photo' });
  const video = el('video', { hidden: true }); // the viewer's zoom also knows videos
  u.stage = el('div', { class: 'r-media' }, u.photo, video);
  u.edit = el('button', { class: 'btn solid light', onclick: () => edit().catch(failed) }, '编辑');
  $('phone').append(el('header', { class: 'keep-top' }, el('button', { class: 'glyph', 'aria-label': '返回手机相册', onclick: close }, icon('close')), u.when, u.what), u.stage, el('div', { class: 'actions' }, u.edit));
  P.pager = new Pager(u.stage, { parts: () => [u.photo], list: async () => P.list, turn: async (id) => { P.zoom.resetZoom(); return go(P.list.findIndex((x) => x.id === id)); }, count() {} });
  P.zoom = new ViewerZoom(u.stage, u.photo, video, P.pager);
  addEventListener('keydown', (e) => {
    if (!showing('phone') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') P.pager.step(e.key === 'ArrowRight' ? 1 : -1); else if (e.key === 'Escape') close(); else return;
    e.preventDefault();
  });
  // back from the phone's settings, or a photo came in meanwhile
  document.addEventListener('visibilitychange', () => { if (!document.hidden && P.on && showing('album') && !P.picking && !P.busy) again(); });
  paintTabs();
}
/** A photo is looked at, chosen or copied: the app must not be updated now. */
export const phoneBusy = () => P.open || P.picking || P.busy;
/** Android's back button. */
export function phoneBack() {
  if (showing('phone')) close(); else if (showing('album') && P.picking) pickMode(false); else return false;
  return true;
}
/** The album page comes up (again), maybe after something here was edited or deleted. */
export async function phoneDrawn() {
  if (!P.on) return;
  P.open = false; P.pager.close();
  await dropUnused(); await know();
  if (P.state !== phoneAccess() || !P.list.length) start(); else mark();
}
/** New things in the album are to be seen: its own half shows. */
export function phoneAway() { if (P.on) { P.on = false; pickMode(false); paintTabs(); } }
/** ← in the editor, for a photo opened from here. */
export async function backToPhone() {
  await dropUnused(); await know(); mark();
  if (!now()) return P.h.album();
  P.h.show('phone'); await go(P.i);
}
const failed = (e) => { P.busy = false; paintBar(); console.error(e); P.h.toast(e?.name === 'QuotaExceededError' ? '手机空间不够了' : '这张照片打不开。如果它在云端，先连上网再试', 3600); };

// ---------- which half ----------
function paintTabs() {
  P.ui.tabs.forEach((b, i) => { const on = !!i === P.on; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
  $('album').classList.toggle('phone-on', P.on);
}
async function turnOn(on) {
  if (P.on === on || P.busy) return;
  P.on = on; pickMode(false); paintTabs();
  await P.h.album(); // ends what was being chosen in the other half
}
/** From the beginning: may we look, and the newest photos. */
function start() {
  const u = P.ui;
  P.run++; P.state = phoneAccess(); P.list = []; P.end = false; P.day = 0;
  u.grid.replaceChildren();
  const ok = P.state === 'all' || P.state === 'some';
  u.tools.hidden = !ok; u.folders.hidden = true;
  note();
  if (!ok) { P.end = true; return; }
  fill();
  setTimeout(folders, 60); // after the first photos are on screen
}
function note() {
  const u = P.ui, line = (text, name, act) => [el('p', { class: 'fine' }, text), el('button', { class: 'btn line', onclick: act }, name)];
  const says = {
    ask: () => line('手机里的照片都能在这里看，也能直接调色、套 LUT。照片不会上传，原片不会改动。', '允许访问手机相册', ask),
    no: () => line('手机没有允许拍到看相册。到设置里把「照片」打开就行。', '去设置', phoneSettings),
    some: () => line('现在只看得到你挑给拍到的那些照片。', '改成看全部', phoneSettings),
  }[P.state];
  u.note.hidden = !says; u.note.replaceChildren(...(says ? says() : []));
}
async function ask() { const r = await askPhone(); if (r === 'no') { P.state = 'no'; note(); } else start(); }
/** Has anything changed on the phone? Then everything is drawn again. */
function again() {
  if (P.state === 'no' && phoneAccess() === 'ask') return; // Android calls it that too once it was turned down
  if (P.state !== phoneAccess()) return start();
  if (P.state === 'ask') return;
  const top = phoneList(P.album, 0, PAGE);
  if (top.length !== Math.min(PAGE, P.list.length) || top.some((x, i) => x.id !== P.list[i].id)) start();
}
function folders() {
  const u = P.ui, all = phoneAlbums();
  if (P.album && !all.some((a) => a.id === P.album)) { P.album = ''; start(); return; }
  u.folders.hidden = all.length < 2;
  u.folders.replaceChildren(...[{ id: '', name: '全部' }, ...all].map((a) => {
    const on = a.id === P.album, b = el('button', { role: 'tab', 'aria-selected': String(on), class: on ? 'on' : '', onclick: () => {
      if (P.album === a.id) return;
      P.album = a.id;
      for (const x of u.folders.children) { x.classList.toggle('on', x === b); x.setAttribute('aria-selected', String(x === b)); }
      P.run++; P.list = []; P.end = false; P.day = 0; u.grid.replaceChildren(); fill();
    } }, a.name, a.n ? el('small', {}, String(a.n)) : null);
    return b;
  }));
}

// ---------- the grid ----------
/** The next photos, when the end of the grid comes near. */
function fill() {
  if (P.end || !P.on || !['all', 'some'].includes(P.state)) return;
  const got = phoneList(P.album, P.list.length, PAGE), run = P.run, cards = [];
  P.end = got.length < PAGE;
  for (const x of got) {
    const i = P.list.length, d = new Date(x.t), day = dayKey(x.t);
    x.type = 'photo';
    P.list.push(x);
    if (day !== P.day) { P.day = day; cards.push(el('h2', { class: 'photo-day' }, dayName(x.t))); }
    const img = el('img', { loading: 'lazy', decoding: 'async', alt: '' });
    img.onerror = () => { img.hidden = true; };
    cards.push(el('button', { class: 'aitem', 'data-i': i, 'aria-label': `${d.getMonth() + 1} 月 ${d.getDate()} 日的照片`, onclick: () => (P.picking ? pick(x) : openAt(i)) }, el('div', { class: 'img' }, img)));
  }
  P.ui.grid.append(...cards);
  if (!P.list.length) P.ui.grid.append(el('p', { class: 'fine empty-note' }, '这里没有照片。'));
  mark(P.list.length - got.length);
  if (!P.end) requestAnimationFrame(() => { if (run === P.run && P.ui.foot.getBoundingClientRect().top < innerHeight + 1200) fill(); });
}
/** Which photos of the phone are in the album already, by the phone's own id. */
const keyOf = (uri) => (uri.startsWith('ph://') ? uri.slice(5) : uri.split('/').pop());
async function know() {
  P.known = new Map();
  for (const it of await listItems().catch(() => [])) {
    if (it.type !== 'photo' || !it.raw) continue;
    for (const uri of [...(it.galleryUris || []), it.galleryUri]) if (uri) P.known.set(keyOf(uri), it);
    if (it.phoneId) P.known.set(it.phoneId, it);
  }
  for (const u of P.urls.values()) URL.revokeObjectURL(u);
  P.urls.clear();
}
const edited = (x) => { const it = P.known.get(x.id); return it?.edited ? it : null; };
/** The small pictures, edited ones the way they look now, and what is chosen. */
function mark(from = 0) {
  for (const b of P.ui.grid.querySelectorAll('.aitem')) {
    const i = Number(b.dataset.i);
    if (i < from) continue;
    const x = P.list[i], it = edited(x), img = b.querySelector('img'), on = P.picked.has(x.id);
    if (it && !P.urls.has(it.id)) P.urls.set(it.id, URL.createObjectURL(it.thumb));
    const src = it ? P.urls.get(it.id) : phonePic(x.id, SMALL);
    if (img.src !== src) { img.hidden = false; img.src = src; }
    b.querySelector('.ebadge')?.remove();
    if (it) b.firstChild.insertAdjacentHTML('beforeend', EDITED);
    b.classList.toggle('picked', on);
    if (P.picking) b.setAttribute('aria-pressed', String(on)); else b.removeAttribute('aria-pressed');
  }
}

// ---------- several at once ----------
function pickMode(on) {
  if (P.busy || !P.ui.grid) return;
  P.picking = on; P.picked.clear();
  P.ui.grid.classList.toggle('picking', on); P.ui.tools.hidden = on || !P.list.length;
  paintBar(); mark();
}
function pick(x) {
  if (P.busy) return;
  if (!P.picked.delete(x.id)) { if (P.picked.size >= AT_MOST) return P.h.toast(`一次最多选 ${AT_MOST} 张`); P.picked.add(x.id); }
  const b = P.ui.grid.querySelector(`[data-i="${P.list.indexOf(x)}"]`), on = P.picked.has(x.id);
  b.classList.toggle('picked', on); b.setAttribute('aria-pressed', String(on));
  paintBar();
}
function paintBar() {
  const n = P.picked.size;
  P.ui.bar.hidden = !P.picking; P.ui.said.textContent = n ? `已选 ${n} 张` : '点照片来选';
  P.ui.go.disabled = !n || P.busy;
}
/** A copy of a photo of the phone, as an album item. */
const copyOf = (x) => async () => ({ file: await loadPhone(x.id, x.t), more: { phoneId: x.id } });
async function copyPicked() {
  if (P.busy || !P.picked.size) return;
  P.busy = true; paintBar();
  const want = P.list.filter((x) => P.picked.has(x.id)), have = want.map((x) => P.known.get(x.id)?.id).filter(Boolean);
  const { added, failed: bad } = await importPhotos(want.filter((x) => !P.known.has(x.id)).map(copyOf), (i, n) => P.h.toast(`正在取照片 ${i} / ${n}…`, 60000));
  P.busy = false;
  P.h.toast(bad.length ? `有 ${bad.length} 张取不到，可能还在云端` : '', 3200);
  const ids = [...new Set([...have, ...added.map((x) => x.id)])];
  if (!ids.length) return paintBar();
  phoneAway();
  await P.h.album();
  P.h.choose(ids);
}

// ---------- one of them, large ----------
function openAt(i) {
  P.scroll = scrollY; P.open = true;
  P.h.show('phone'); P.zoom.resetZoom();
  P.ui.photo.width = P.ui.photo.height = 1;
  go(i).catch((e) => console.error(e));
}
/** @returns {Promise<boolean>} is it on screen? */
async function go(i) {
  const x = P.list[i], u = P.ui;
  if (!x) return false;
  P.i = i;
  if (i > P.list.length - 20) fill();
  const d = new Date(x.t), it = edited(x);
  u.when.textContent = `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  u.what.textContent = it ? '已修过' : ''; u.edit.textContent = it ? '接着修' : '编辑';
  // the neighbours beside it (web/pager.js), the edited ones as they are now
  for (const y of [P.list[i - 1], P.list[i + 1]]) if (y) { const e = edited(y); y.blob = e?.blob; y.src = e ? null : phonePic(y.id, LARGE); }
  const draw = async (get) => {
    const bmp = await createImageBitmap(await get());
    if (now() !== x || !P.open) return bmp.close?.(); // gone on in the meantime
    const c = u.photo; c.width = bmp.width; c.height = bmp.height; c.getContext('2d').drawImage(bmp, 0, 0); bmp.close?.();
    P.zoom.applyZoom();
  };
  const get = async () => { if (it) return it.blob; const r = await fetch(phonePic(x.id, LARGE)); if (!r.ok) throw new Error(`photo ${r.status}`); return r.blob(); };
  try { await draw(get); } catch (e) {
    console.error(e);
    if (now() !== x || !P.open) return true;
    u.photo.width = u.photo.height = 1;
    P.h.toast('这张照片打不开。如果它在云端，先连上网再试', 3200);
  }
  if (now() === x && P.open) await P.pager.open(x.id);
  return true;
}
function close() {
  if (P.busy) return;
  P.open = false; P.pager.close(); P.ui.photo.width = P.ui.photo.height = 1;
  P.h.show('album'); scrollTo(0, P.scroll);
  P.ui.grid.querySelector(`[data-i="${P.i}"]`)?.scrollIntoView({ block: 'nearest' }); // turned to another one meanwhile
}
async function edit() {
  const x = now();
  if (P.busy || P.pager.busy || !x) return;
  P.busy = true;
  try {
    const had = P.known.get(x.id);
    let item = had && await getItem(had.id);
    if (!item) {
      P.h.toast('正在打开…', 60000);
      const { added } = await importPhotos([copyOf(x)]);
      P.h.toast('');
      if (!added.length) throw new Error('could not be read');
      [item] = added; P.fresh = item.id;
    }
    P.pager.close();
    await P.h.open(item);
  } finally { P.busy = false; }
}
/** The copy made for the editor, when nothing was done to it. */
async function dropUnused() {
  const id = P.fresh; P.fresh = null;
  const it = id && await getItem(id);
  if (it && !it.edited && !flagOf(it)) await deleteItem(id);
}

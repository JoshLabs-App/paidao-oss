// 批量: several photos and videos of the album chosen at once, and one thing done to all of them: a
// filter, preset or LUT, the settings copied from another photo, 留用 / 排除, out to the phone, deleted.
// What it will look like is shown on the first few photos before anything is done. Then the photos are
// made one after another, the way the editor makes them; it can be stopped, and 撤销 brings every one
// of them back. What an edit becomes is core/batch.js; deleting with 撤销 is web/gallery.js.
import { PRESETS } from './core/index.js';
import { newEdit, sameEdit, lockCrop, copyGroups, PRESET_AMOUNT } from './core/lredit.js';
import { batchEdit, plainEdit, sortOut, leftOut, batchSaid } from './core/batch.js';
import { renderEdit } from './core/lrextra.js';
import { lookStats } from './core/lrstats.js';
import { warpOf } from './core/lrwarp.js';
import { FLAGS, flagOf, withFlag } from './core/flags.js';
import { getItem, patchItem } from './album.js';
import { canvasBlob, thumbOf, download, outName, IOS } from './files.js';
import { addCopy, outdateCopy, keepOriginal } from './gallery.js';
import { isNative, galleryName } from './native.js';
import { stampExif } from './darkroom.js';
import { drawCrop, printPhoto } from './editor-view.js';
import { shotEdit, readClip } from './editor.js';
import { el, icon, makeSlider } from './editor-panels.js';
import { createFilterStrip, onHold } from './filters.js';
import { flagSvg } from './flags.js';
import { stopPicking } from './collage.js';
import { Sheets } from './sheet.js';

const SHOW = 3, SMALL = 360, UNDO_MS = 8000; // photos the result is shown on before it is done, and their width; how long 撤销 stays
const MADE = ['blob', 'thumb', 'edit', 'edited', 'stale', 'galleryUri', 'galleryUris']; // what an item gets when its photo is made again
const B = { h: null, on: false, picked: new Set(), busy: false, sheets: null, ui: {}, filters: null, plan: null };
const album = () => document.getElementById('album'), grid = () => document.getElementById('a-grid');
const cards = () => [...grid().querySelectorAll('.aitem')].filter((c) => !c.hidden), idOf = (card) => Number(card.dataset.id);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

/**
 * @param {object} h {toast, ready(item):Promise<item> (a photo still being finished, once it is), develop(item, edit):Promise<{blob, thumb}> (the darkroom),
 *   redraw():Promise (the album, wherever it is shown), remove(items):Promise (with 撤销), importLook(), pinned():string[]} from web/app.js
 */
export function initBatch(h) {
  B.h = h;
  B.sheets = new Sheets(album());
  const u = B.ui, tool = (id, pic, name, act) => el('button', { 'data-batch': id, onclick: () => withChosen(act) }, pic, el('span', {}, name));
  const flag = (f) => { const s = el('span', { class: 'ed-icon' }); s.innerHTML = flagSvg(f.id); return tool(f.id, s, f.name, (items) => putFlag(items, f)); };
  u.count = el('span', { role: 'status' });
  u.all = el('button', { onclick: pickAll }, '全选');
  u.tools = [tool('filter', icon('presets'), '滤镜', filterSheet), tool('paste', icon('paste'), '粘贴设置', pasteSheet), ...FLAGS.map(flag),
    tool('save', icon('save'), '存到手机', toPhone), tool('trash', icon('trash'), '删除', removeSheet)];
  u.bar = el('div', { class: 'batchbar', hidden: true }, el('div', { class: 'batch-head' }, u.count, u.all, el('button', { onclick: stopBatch }, '完成')),
    el('div', { class: 'batch-tools', role: 'group', 'aria-label': '对选中的一起做' }, u.tools));
  album().append(u.bar);
  document.getElementById('a-select').onclick = () => startBatch();
  // press and hold a photo: choosing begins with it
  let under = null;
  grid().addEventListener('pointerdown', (e) => { under = e.target.closest('.aitem'); }, true);
  onHold(grid(), () => { if (!B.on && under && !grid().classList.contains('picking')) startBatch(idOf(under)); });
  grid().addEventListener('click', (e) => { // before the card's own click, which would open the photo
    if (!B.on) return;
    e.stopPropagation(); e.preventDefault();
    const card = e.target.closest('.aitem');
    if (!card) return;
    if (!B.picked.delete(idOf(card))) B.picked.add(idOf(card));
    mark();
  }, true);
  addEventListener('keydown', (e) => { if (B.on && e.key === 'Escape') { e.preventDefault(); batchBack(); } });
}
/** Photos are being chosen or made: the app must not be updated now. */
export const batchBusy = () => B.on || B.busy;
/** Android's back button and Esc. */
export function batchBack() {
  if (B.sheets?.up) B.sheets.close(); else if (B.on) stopBatch(); else return false;
  return true;
}

// ---------- choosing ----------
function startBatch(id = null) {
  if (!cards().length) return B.h.toast('这里还没有能选的作品');
  stopPicking();
  B.on = true; B.picked = new Set(id === null ? [] : [id]);
  if (id !== null) navigator.vibrate?.(15);
  B.ui.bar.hidden = false; album().classList.add('batching');
  mark();
}
/** Choosing begins with these, and with which filter (photos just copied from the phone, web/phone.js). */
export function chooseItems(ids) { startBatch(); if (!B.on) return; B.picked = new Set(ids); mark(); withChosen(filterSheet); }
export function stopBatch() {
  if (!B.on) return;
  B.on = false; B.picked.clear();
  B.sheets.close();
  B.ui.bar.hidden = true; album().classList.remove('batching');
  mark();
}
/** The album was drawn again, or narrowed to 留用 / 未标 / 排除: what is no longer to be seen is not chosen either. */
export function batchDrawn() {
  if (!B.on) return;
  const seen = new Set(cards().map(idOf));
  for (const id of B.picked) if (!seen.has(id)) B.picked.delete(id);
  mark();
}
function pickAll() {
  const ids = cards().map(idOf);
  B.picked = new Set(ids.every((id) => B.picked.has(id)) ? [] : ids);
  mark();
}
function mark() {
  const list = cards(), n = B.picked.size;
  for (const c of grid().querySelectorAll('.aitem')) {
    const on = B.picked.has(idOf(c));
    c.classList.toggle('chosen', on);
    if (B.on) c.setAttribute('aria-pressed', String(on)); else c.removeAttribute('aria-pressed');
  }
  B.ui.count.textContent = n ? `已选 ${n} 个` : '点照片和视频来选';
  B.ui.all.textContent = n && n === list.length ? '全不选' : '全选';
  for (const b of B.ui.tools) b.disabled = !n;
}
/** The chosen items as they are now, in the order of the album. */
async function withChosen(act) {
  if (B.busy) return;
  const items = (await Promise.all(cards().map(idOf).filter((id) => B.picked.has(id)).map((id) => getItem(id)))).filter(Boolean);
  if (items.length) await act(items);
}

// ---------- one thing after another ----------
/** Do `each` to every item, with a sheet that says how far it is. 停下 ends it after the one at hand. @returns {Promise<{all:number, done:number, bad:number, full:boolean}>} for core/batch.js batchSaid */
async function runAll(title, items, each) {
  const fill = el('i'), line = el('p', { class: 'ed-sheet-note', role: 'status' }), r = { all: items.length, done: 0, bad: 0, full: false };
  B.sheets.open({ title, body: el('div', {}, line, el('div', { class: 'ed-progress' }, fill)), actions: [{ label: '停下' }] });
  const sheet = B.sheets.up;
  B.busy = true;
  try {
    for (const [i, item] of items.entries()) {
      if (B.sheets.up !== sheet) break;
      line.textContent = `第 ${i + 1} 张，共 ${items.length} 张`; fill.style.width = `${(i / items.length) * 100}%`;
      try { await each(item); r.done++; } catch (e) {
        console.error(e);
        if (e?.name === 'QuotaExceededError') { r.full = true; break; }
        r.bad++;
      }
    }
  } finally { B.busy = false; }
  if (B.sheets.up === sheet) B.sheets.close();
  return r;
}

// ---------- changing photos ----------
const editNow = (item) => (item.edit ? newEdit(item.edit) : shotEdit(item));
/** One photo made again with another edit, and kept. @returns {Promise<object|null>} what 撤销 needs; null when it looked like that already */
async function remake(id, what) {
  let item = await getItem(id);
  if (!item) return null; // deleted meanwhile
  item = await B.h.ready(item);
  const from = editNow(item);
  let to = batchEdit(from, what), made;
  if (sameEdit(to, from) && !item.stale) return null;
  if (plainEdit(to)) made = await B.h.develop(item, to);
  else {
    const bmp = await createImageBitmap(item.raw);
    try {
      to = lockCrop(from, to, bmp.width, bmp.height);
      const c = printPhoto(bmp, to);
      made = { blob: await canvasBlob(c), thumb: await thumbOf(c, c.width, c.height) };
    } finally { bmp.close?.(); }
  }
  if (!made.blob?.size) throw new Error('could not be written');
  const now = { ...item, blob: await stampExif(made.blob, item), thumb: made.thumb, edit: to, edited: !sameEdit(to, shotEdit(item)), stale: false };
  outdateCopy(now);
  await patchItem(id, (it) => { for (const k of MADE) it[k] = now[k]; });
  return { id, from, to, was: Object.fromEntries(MADE.filter((k) => k in item).map((k) => [k, item[k]])) };
}
async function change(photos, what, title, said) {
  const undo = [], r = await runAll(title, photos, async (x) => { const u = await remake(x.id, what); if (u) undo.push(u); });
  await B.h.redraw();
  B.h.toast(batchSaid(said, r), UNDO_MS, undo.length ? ['撤销', () => putBack(undo)] : null);
}
/** 撤销: the finished photos from before. One that was changed again since stays as it is. */
async function putBack(undo) {
  let lost = 0;
  B.busy = true;
  for (const u of undo) {
    const ours = (it) => !!it?.edit && sameEdit(newEdit(it.edit), u.to);
    try {
      if (!ours(await getItem(u.id))) continue;
      // a browser may lose a picture held in memory once it is replaced in the store (the iPhone's does): then the photo is made again
      if (!await u.was.blob.slice(0, 1).arrayBuffer().then(() => true, () => false)) { await remake(u.id, { edit: u.from }); continue; }
      await patchItem(u.id, (it) => { if (ours(it)) for (const k of MADE) if (k in u.was) it[k] = u.was[k]; else delete it[k]; });
    } catch (e) { console.error(e); lost++; }
  }
  B.busy = false;
  await B.h.redraw();
  B.h.toast(lost ? `${lost} 张没能恢复：手机空间可能不够了` : '已恢复', lost ? 3200 : undefined);
}

// ---------- what is about to be done, on the first few photos ----------
/** @param {{title:string, note?:string, body?:HTMLElement|null, what:()=>object|null, doing:string, said:()=>string}} o what() = batchEdit's, or null while nothing is chosen */
function openPlan(items, { title, note = '', body = null, what, doing, said }) {
  const sorted = sortOut(items), { photos } = sorted, rest = leftOut(sorted);
  if (!photos.length) { B.h.toast(`${rest}。请选几张照片`, 3200); return null; }
  const show = photos.slice(0, SHOW).map((item) => ({ item, canvas: el('canvas', { width: 3, height: 4 }) }));
  const panel = B.sheets.open({
    title, note: [note, rest && `${rest}。`].filter(Boolean).join(''), body: el('div', {}, el('div', { class: 'batch-show', 'aria-hidden': 'true' }, show.map((p) => p.canvas)), body),
    actions: [{ label: '取消' }, { label: `套用到 ${photos.length} 张`, solid: true, act: () => change(photos, what(), doing, said()) }],
  });
  const sheet = B.sheets.up, go = panel.querySelector('.btn.solid'), first = load(show[0]);
  let turn = 0;
  return {
    first,
    get up() { return B.sheets.up === sheet; },
    async draw() {
      const mine = ++turn, w = what();
      go.disabled = !w;
      for (const p of show) {
        await load(p);
        if (mine !== turn || B.sheets.up !== sheet) return;
        if (p.small) paint(p, w);
        await wait(0); // the finger on the slider goes first
      }
    },
  };
}
function load(p) {
  return p.loading ||= (async () => {
    try {
      const b = p.small = await createImageBitmap(p.item.raw, { resizeWidth: SMALL, resizeQuality: 'high' }), c = el('canvas', { width: b.width, height: b.height }), g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(b, 0, 0);
      p.stats = lookStats(g.getImageData(0, 0, b.width, b.height).data, b.width, b.height);
    } catch (e) { console.error(e); p.small = null; }
    return p.small;
  })();
}
/** One of them, small, with the edit it would get (without its words, border, mended spots and 人像). */
function paint({ item, small, stats, canvas }, what) {
  const { width: w, height: h } = small, from = editNow(item), edit = lockCrop(from, batchEdit(from, what), w, h);
  const k = drawCrop(canvas, small, edit.crop, SMALL, warpOf(edit, w, h), `batch${item.id}`), g = canvas.getContext('2d'), img = g.getImageData(0, 0, canvas.width, canvas.height);
  renderEdit(img.data, canvas.width, canvas.height, edit, { scale: (k * w) / (item.w || 3000), stats, photo: [w, h] });
  g.putImageData(img, 0, 0);
}

// ---------- 滤镜: a filter, a preset or a LUT, with its 数量 ----------
/** The strip and the slider are made once: the strip has a worker of its own. */
function filterRow() {
  if (B.filters) return B.filters;
  const f = B.filters = { id: null, amount: 100, plan: null, box: el('div', { class: 'filmstrip' }) };
  const ctx = { get edit() { return f; }, set(_, { done } = {}) { f.slider.update(); f.plan?.draw(); } };
  f.slider = makeSlider(PRESET_AMOUNT, ctx, { read: () => f.amount, write: (_, v) => { f.amount = v; return f; } });
  f.strip = createFilterStrip(f.box, { source: () => (f.small ? { src: f.small, w: f.small.width, h: f.small.height } : null), pick: f.pick = (id) => { f.id = id; f.amount = 100; f.show(); f.plan?.draw(); }, add: () => B.h.importLook() });
  f.show = () => { f.strip.render({ pinned: B.h.pinned(), on: f.id }); f.slider.update(); f.slider.el.hidden = !f.id || f.id === 'natural'; };
  return f;
}
async function filterSheet(items) {
  const f = filterRow();
  f.id = null; f.small = null;
  f.plan = openPlan(items, {
    title: '套滤镜', note: '每张照片的裁剪、蒙版和移除都留着。', body: el('div', {}, f.box, f.slider.el), doing: '正在套滤镜',
    what: () => (f.id && PRESETS[f.id] ? { filter: f.id, amount: f.id === 'natural' ? 100 : f.amount } : null),
    said: () => (f.id === 'natural' ? '{n} 张照片换回了原色' : `已给 {n} 张照片套上「${PRESETS[f.id].name}」`),
  });
  if (!f.plan) return;
  f.show();
  f.plan.draw();
  f.small = await f.plan.first;
  f.strip.refresh();
}
/** A LUT or preset was imported, or removed, while the sheet is open. */
export function batchLooks() { if (B.filters?.plan?.up) { if (!PRESETS[B.filters.id]) B.filters.id = null; B.filters.show(); B.filters.plan.draw(); } }
/** The one just imported from this sheet is meant for these photos. @returns {boolean} false: the sheet is not open */
export function batchPicked(id) { if (!B.filters?.plan?.up) return false; B.filters.pick(id); return true; }

// ---------- 粘贴设置 ----------
function pasteSheet(items) {
  const clip = readClip();
  if (!clip?.groups?.length) return B.h.toast('还没有复制过设置。先打开一张调好的照片，在「更多」里点「复制设置」', 4200);
  openPlan(items, { title: '粘贴设置', note: `会换掉这些照片的：${copyGroups(clip).join('、')}。`, what: () => ({ clip }), doing: '正在粘贴设置', said: () => '已把设置粘贴到 {n} 张照片' })?.draw();
}

// ---------- 留用 / 排除, 存到手机, 删除 ----------
/** The flag on all of them; taken off when every one has it already. */
async function putFlag(items, f) {
  const off = items.every((x) => flagOf(x) === f.id);
  try { for (const x of items) if (off || flagOf(x) !== f.id) await patchItem(x.id, (it) => withFlag(it, off ? '' : f.id)); } catch (e) { console.error(e); B.h.toast('没标上：手机空间可能不够了'); }
  await B.h.redraw();
  if (!off && f.id === 'pick') for (const x of items) await keepOriginal(x);
}
/** Into the phone's gallery (in the apps), the share sheet (iPhone: 存储图像), or downloads. */
async function toPhone(items) {
  const list = items.filter((x) => !(x.type === 'video' && x.stale)), waits = items.length - list.length, tail = waits ? `${waits} 段视频改过，要点开它再存` : '';
  const say = (text) => B.h.toast([text, tail].filter(Boolean).join('；'), 3200);
  if (!list.length) return say('');
  if (isNative) {
    const todo = list.filter((x) => !x.galleryUri && !(x.imported && !x.edited)); // what was added from the phone is on the phone
    if (!todo.length) return say(`都已经在${galleryName}里`);
    const r = await runAll('正在存进手机相册', todo, async (x) => {
      const it = await B.h.ready(x);
      if (it.galleryUri) return;
      await addCopy(it, outName(it));
      await patchItem(it.id, (now) => Object.assign(now, { galleryUri: it.galleryUri, galleryUris: it.galleryUris }));
    });
    return say(batchSaid(`{n} 个存进了${galleryName}`, r));
  }
  const files = [];
  for (const x of list) { const it = await B.h.ready(x); files.push(new File([it.blob], outName(it), { type: it.mime })); }
  if (IOS && navigator.canShare?.({ files })) try { await navigator.share({ files }); return; } catch (e) { if (e?.name === 'AbortError') return; }
  for (const f of files) { download(f, f.name); await wait(300); } // one by one, or the browser drops some
  say(`已下载 ${files.length} 个`);
}
function removeSheet(items) {
  B.sheets.open({ title: `删除 ${items.length} 个？`, note: `${isNative ? '手机相册里的那份也一起删掉。' : ''}先放进「最近删除」，30 天内能放回来。`, actions: [
    { label: '取消' }, { label: '删除', solid: true, act: () => { stopBatch(); B.h.remove(items).catch((e) => { console.error(e); B.h.toast('删除失败'); }); } },
  ] });
}

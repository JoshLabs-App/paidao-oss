// The photo page, laid out and operated like Lightroom's: back / 撤销 / 重做 / 分享 / 更多 on
// top, the picture in the middle (pinch to zoom, press and hold for 修改前), the tools 预设 /
// 裁剪 / 编辑 / 人像 / 蒙版 / 移除 / 文字 / 边框 at the bottom with their panel above them. Edits are kept as numbers on the photo
// (item.edit, Lightroom's own setting names), the original is never changed, and the finished
// JPEG is made again when the page is left. The model is core/lredit.js.
import { onHold } from './filters.js';
import { PRESETS } from './core/color.js';
import {
  newEdit, EditHistory, editKey, sameEdit, isEdited, applyPreset, presetOn, PRESET_AMOUNT, copySettings, pasteSettings,
  copyGroups, COPY_GROUPS, COPY_DEFAULT, resetAdjustments, resetAll, toXmp, autoTone, withCrop, withValues, frameOf, lockCrop,
} from './core/lredit.js';
import { ASPECTS, withAngle, withAspect, rotate90, flipCrop, swapAspect, DEFAULT_CROP, outputSize, cropEdited } from './core/lrgeom.js';
import { histogramOf, profileKey, applyProfile } from './core/lrextra.js';
import { drawHistogram } from './histogram.js';
import { profileTable } from './core/lutprofile.js';
import { wbToNeutral, autoWb } from './core/lrwbpick.js';
import { keepItem } from './album.js';
import { outdateCopy } from './gallery.js';
import { Pager } from './pager.js';
import { flagBar } from './flags.js';
import { EditorView } from './editor-view.js';
import { CropTool } from './editor-crop.js';
import { MaskTool } from './editor-mask.js';
import { HealTool, spotsKey } from './editor-heal.js';
import { UprightTool } from './editor-upright.js';
import { PortraitTool } from './editor-portrait.js';
import { TextTool, buildFramePanel } from './editor-text.js';
import { frameLayout } from './core/lrframe.js';
import { el, icon, makeSlider, thumbStrip, buildEditPanel } from './editor-panels.js';
import { VideoTool } from './editor-video.js';
import { videoSupported } from './recorder.js';
import { videoEdit, VIDEO_TOOLS, trimRange, clipEdited, clipExported, clipRestored, videoSize } from './core/lrvideo.js';
import { editLut, editLutLoss } from './core/lutfile.js';
import { presetOp } from './core/lrtune.js';
import { lutsReady, keptLutFile, keepLut, lutFile, presetFile } from './lutstore.js';
import { Sheets, newName } from './sheet.js';
import { stampExif } from './darkroom.js';
import { exposureLine, exifTime } from './core/exif.js';
import { sceneById } from './core/scenes.js';

const CLIP_KEY = 'paidao.editclip';
const TOOLS = [{ id: 'presets', name: '预设' }, { id: 'trim', name: '剪辑' }, { id: 'crop', name: '裁剪' }, { id: 'edit', name: '编辑' }, { id: 'portrait', name: '人像' }, { id: 'masks', name: '蒙版' }, { id: 'heal', name: '移除' }, { id: 'text', name: '文字' }, { id: 'frame', name: '边框' }, { id: 'ai', name: 'AI' }];
const E = {
  hooks: null, root: null, status: null, stage: null, histo: null, panel: null, toolbar: null, view: null, cropTool: null, panels: {},
  item: null, from: 'album', bmp: null, history: null, edit: null, savedKey: '', closing: false, saveTimer: 0,
  tool: null, sheets: null, holding: false, histoOn: false, histoTimer: 0, auto: null, autoKey: '', looks: null, thumbs: new Map(),
  picking: false, wb: null, wbKey: '', pager: null, count: '', flags: null,
  video: false, videoTool: null, toolButtons: [], thumbKey: '', // a video is open (web/editor-video.js); the edit its small picture was made from
};

// Lightroom presets are kept by web/looks.js (one place for the camera and the editor). Until
// that file is part of the app (its sheet #looks is in index.html then), 创建预设 / 导入预设 are
// simply not offered, and nothing is asked of the network.
if (document.getElementById('looks')) import('./looks.js').then((m) => { E.looks = typeof m.importLooks === 'function' ? m : null; }, () => { E.looks = null; });

const ctx = {
  get edit() { return E.edit; },
  set(edit, { label = '', done = true } = {}) { setEdit(edit, label, done); },
  auto() { return autoFor(E.edit); },
  autoWb(work) { return autoWbFor(work); },
  get picking() { return E.picking; },
  /** Is this a video? (only what is drawn while it plays is offered) */
  get video() { return E.video; },
  pickWb,
  get upright() { return E.uprightTool; },
  fringe(edit) { return E.view.fringe(edit); },
  /** Is the photo being searched for people right now? */
  get finding() { return E.maskTool.looking; },
  /** The people in the photo, for 模糊: `then(shape)` when there are some, a word (`nobody`) when there are none. */
  findPeople(then, nobody) { E.maskTool.findSubject(then, nobody, () => { if (E.tool) E.panels[E.tool].refresh(); }); if (E.tool) E.panels[E.tool].refresh(); },
  /** A small picture with an edit on it (kept until the crop or 几何 changes). Without an edit: only if it was made already. */
  thumb(key, edit) {
    const k = `${key}|${editKey(frameOf(E.edit))}`;
    if (!E.thumbs.has(k) && edit) E.thumbs.set(k, E.view.thumb(edit, 96));
    return E.thumbs.get(k) || null;
  },
  /** Opens the sheet that imports presets and LUTs. */
  get importLook() { return E.looks?.openLooks ? importPreset : null; },
  /** When the photo was taken (its file's date, for one that was added). */
  taken() { return E.item?.taken || E.item?.created || Date.now(); },
  toast(text) { E.hooks.toast(text); },
};

// ---------- start, open, leave ----------
/** @param hooks {show, toast, canvasBlob, thumbOf, share(item), saveFile?(blob,name), closed(item|null, from), makeover({item, src, from}), turn(id, from)→opens another item, removed(item, nextId, from, putAway)→deletes it and opens the next} from web/app.js */
export function initEditor(hooks) {
  E.hooks = hooks;
  const root = E.root = document.getElementById('edit');
  E.sheets = new Sheets(root);
  const btn = (name, label, act) => el('button', { class: 'glyph', 'aria-label': label, 'data-act': name, onclick: act }, icon(name));
  E.status = el('div', { class: 'ed-status', role: 'status' });
  E.stage = el('div', { class: 'ed-stage' });
  E.histo = el('canvas', { class: 'ed-histo', width: 256, height: 128, hidden: true, 'aria-label': '直方图' });
  E.panel = el('div', { class: 'ed-panel', hidden: true });
  E.toolbar = el('nav', { class: 'ed-tools', 'aria-label': '工具' }, TOOLS.map((t) => el('button', { 'data-tool': t.id, onclick: () => openTool(t.id) }, icon(t.id), el('span', {}, t.name))));
  root.replaceChildren(
    el('header', { class: 'ed-top' }, btn('back', '返回', () => closeEditor()), E.status, btn('undo', '撤销', () => step('undo')), btn('redo', '重做', () => step('redo')), btn('share', '分享', share), btn('trash', '删除', remove), btn('more', '更多', openMore)),
    E.stage, (E.flags = flagBar({ item: () => E.item, toast: hooks.toast, choose: (id) => closeEditor({ choose: id }) })).el, E.panel, E.toolbar,
  );
  E.view = new EditorView(E.stage, { hold: (on) => { E.holding = on; setStatus(on ? '修改前' : ''); draw(); }, placed: () => { E.maskTool?.place(); E.healTool?.place(); E.uprightTool?.place(); E.textTool?.place(); }, get swipe() { return canTurn() ? E.pager : null; } });
  E.pager = new Pager(E.stage, { parts: () => E.view.layers, turn: turnTo, count: (text) => { E.count = text; if (E.item && !E.holding) setStatus(''); } });
  E.stage.append(E.histo);
  E.cropTool = new CropTool(E.stage, E.view, (crop, done) => setEdit(withCrop(E.edit, crop), '裁剪', done));
  E.maskTool = new MaskTool(E.stage, E.view, ctx, { sheet: openSheet, toast: hooks.toast, draw, status: setStatus });
  E.healTool = new HealTool(E.stage, E.view, ctx, { toast: hooks.toast });
  E.uprightTool = new UprightTool(E.stage, E.view, ctx, { toast: hooks.toast, claim: stopPick, refresh });
  E.portraitTool = new PortraitTool(E.view, ctx, { toast: hooks.toast, status: setStatus });
  E.textTool = new TextTool(E.stage, E.view, ctx, { sheet: openSheet, toast: hooks.toast });
  E.videoTool = new VideoTool(E.view, ctx, { toast: hooks.toast });
  E.stage.after(E.videoTool.bar);
  E.toolButtons = [...E.toolbar.children]; showTools(false);
  E.panels = { presets: buildPresetsPanel(), trim: E.videoTool.panel, crop: buildCropPanel(), edit: buildEditPanel(ctx), masks: E.maskTool.panel, heal: E.healTool.panel, portrait: E.portraitTool.panel, text: E.textTool.panel, frame: buildFramePanel(ctx, { sheet: openSheet }) };
  addEventListener('keydown', (e) => {
    if (!E.item || e.target.closest?.('input, textarea')) return;
    if (/^Arrow(Left|Right)$/.test(e.key) && canTurn()) { e.preventDefault(); E.pager.step(e.key === 'ArrowRight' ? 1 : -1); }
    if (e.key === 'Escape') { e.preventDefault(); editorBack(); }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); step(e.shiftKey ? 'redo' : 'undo'); }
    if (E.video && e.key === ' ' && !E.sheets.up && !e.target.closest?.('button')) { e.preventDefault(); E.videoTool.toggle(); }
  });
}
/** The tools at the bottom: a photo's, or the three a video has. */
function showTools(video) { E.toolbar.replaceChildren(...E.toolButtons.filter((b) => (video ? VIDEO_TOOLS.includes(b.dataset.tool) : b.dataset.tool !== 'trim'))); }
/** Can a video be edited here? Its frames are drawn by the graphics card, and the result is recorded from the picture. */
export const videoEditable = () => !!E.view?.gl && videoSupported();

/** The edit a photo has before anyone touches a slider: what it was shot with. */
export function shotEdit(item) {
  if (item.type === 'video') return newEdit(); // its filter is in the recording itself
  if (item.shot) return newEdit(item.shot); // the numbers themselves: the preset may have been deleted since
  const p = PRESETS[item.preset];
  if (p?.lr) return newEdit({ settings: p.lr.settings, curves: p.lr.curves, look: p.lr.look });
  return newEdit({ profile: p && item.preset !== 'natural' ? item.preset : 'natural' });
}

/** Open a photo that still has its original (item.raw), or a video. `from` = 'camera' | 'album', where 返回 leads. */
export async function openEditor(item, from) {
  if (E.item) return;
  E.item = item; E.from = from; E.closing = false; E.count = '';
  E.hooks.show('edit');
  setStatus('');
  E.flags.show(!E.tool); // this photo's flag, not the last one's, while the picture is still being read
  await lutsReady; // an edit can name a LUT
  if (E.item !== item) return;
  const video = item.type === 'video';
  let bmp;
  if (video) {
    bmp = await E.videoTool.load(item); // the <video> itself: every frame of it is the picture
    if (E.item !== item) return;
    if (!bmp) { E.hooks.toast('这段视频打不开'); return leave(item); }
  } else {
    try { bmp = await createImageBitmap(item.raw); } catch (e) { console.error(e); if (E.item !== item) return; E.hooks.toast('这张照片的原片打不开'); return leave(item); }
    if (E.item !== item) return bmp.close?.(); // left again before it was ready
  }
  E.bmp = bmp; E.video = video;
  E.root.classList.toggle('video', video);
  showTools(video);
  const first = video ? videoEdit(newEdit(item.edit || {})) : item.edit ? newEdit(item.edit) : shotEdit(item);
  E.history = new EditHistory(first);
  E.edit = first;
  E.savedKey = item.stale ? '' : editKey(first);
  E.thumbKey = editKey(first);
  E.thumbs.clear(); E.autoKey = E.wbKey = ''; E.picking = false;
  E.maskTool.sel = E.healTool.sel = E.textTool.sel = null;
  E.view.setPicture(E.bmp, video ? videoSize(E.bmp.width, E.bmp.height, E.view.maxLong) : null);
  E.portraitTool.reset();
  E.uprightTool.sel = -1;
  setTool(null);
  refresh();
  draw();
  requestAnimationFrame(() => { if (E.item === item) E.pager.open(item.id); }); // after the picture is drawn: the pager's copy of it makes way
}

/** Another photo may come only with nothing open over the picture, or a drag meant for a tool would leave the photo. */
const canTurn = () => !!E.history && !E.closing && !E.tool && !E.sheets.up && !E.picking;
async function turnTo(id) {
  if (!canTurn()) return false;
  const from = E.from;
  E.closing = true;
  try { await save(); } catch (e) { console.error(e); E.closing = false; setStatus(''); E.hooks.toast('保存失败：手机空间可能不够了'); return false; }
  putAway();
  await E.hooks.turn(id, from);
  if (!E.item) E.pager.close(); // a video came: it has its own screen
  return true;
}

/** AI 修图 / 证件照 (web/makeover.js) start from the photo without its colours, but cropped and with 移除 done. */
function toMakeover() {
  if (!E.history || E.closing) return;
  setStatus('正在打开…');
  requestAnimationFrame(() => setTimeout(() => {
    if (!E.history || E.closing) return;
    closeEditor({ item: E.item, from: E.from, src: E.view.finished(newEdit({ crop: E.edit.crop, spots: E.edit.spots }), 2560) });
  }));
}
async function closeEditor(next = null) {
  if (!E.item || E.closing) return;
  if (!E.history) return leave(E.item); // still opening: nothing to save
  E.closing = true;
  closeSheet();
  setTool(null);
  try { await save(); } catch (e) { console.error(e); E.hooks.toast('保存失败：手机空间可能不够了'); }
  leave(E.item, next);
}
function leave(item, next = null) {
  const from = E.from;
  putAway();
  E.pager.close();
  if (next?.choose) E.hooks.choose(next.choose); else if (next) E.hooks.makeover(next); else E.hooks.closed(item, from);
}
function putAway() {
  clearTimeout(E.saveTimer);
  E.videoTool.close(); E.video = false; E.root.classList.remove('video');
  E.view.setPicture(null);
  E.bmp?.close?.();
  E.item = E.bmp = E.history = E.edit = null;
  E.thumbs.clear();
}

/** Android's back button and Esc: close the top-most thing. Always handled while the editor is open. */
export function editorBack() {
  if (!E.item) return false;
  if (E.sheets.up) closeSheet();
  else if (E.picking) { stopPick(); refresh(); }
  else if (E.tool && E.panels[E.tool].back?.()) { /* a sub-panel closed */ } else if (E.tool) setTool(null);
  else closeEditor();
  return true;
}
/** Is a photo open with changes that are not in its finished JPEG yet? (holds back app updates) */
export const editorBusy = () => !!E.item;

// ---------- the edit on screen ----------
function setEdit(edit, label, done) {
  if (E.video) edit = videoEdit(edit); // pasted settings, a version: only what a video can show
  E.edit = lockedCrop(E.edit, E.uprightTool.kept(E.edit, edit), done);
  syncCrop(done);
  E.view.moving = !done; // a finger is on a slider: see EditorView.paint
  draw();
  if (!done) return E.panels[E.tool]?.live?.();
  if (E.history.push(E.edit, label)) keepEdit();
  refresh();
}
/** 锁定裁剪 (core/lredit.js lockCrop). While the crop box itself is being dragged it is left alone until the finger lifts. */
const lockedCrop = (from, to, done) => (!E.bmp || (!done && E.tool === 'crop') ? to : lockCrop(from, to, E.bmp.width, E.bmp.height));
function syncCrop(settle) {
  if (E.tool === 'crop' && JSON.stringify(E.cropTool.crop) !== JSON.stringify(E.edit.crop)) E.cropTool.set(E.edit.crop, settle);
}
function draw() {
  if (!E.item) return;
  E.view.draw(E.edit, { before: E.holding, whole: E.tool === 'crop', mask: E.tool === 'masks' ? E.maskTool.shown() : null });
  if (E.video) E.videoTool.sync();
  if (E.histoOn) { clearTimeout(E.histoTimer); E.histoTimer = setTimeout(drawHisto, 40); }
}
function refresh() {
  if (!E.item) return;
  const q = (name) => E.root.querySelector(`[data-act="${name}"]`);
  q('undo').classList.toggle('off', !E.history.canUndo); q('undo').disabled = !E.history.canUndo;
  q('redo').classList.toggle('off', !E.history.canRedo); q('redo').disabled = !E.history.canRedo;
  for (const b of E.toolbar.children) {
    const on = b.dataset.tool === E.tool;
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  if (E.tool) E.panels[E.tool].refresh();
}
function step(kind) {
  if (E.videoTool.job) return; // being exported: the edit stays as it is
  const r = E.history?.[kind]();
  if (!r) return;
  E.edit = r.edit;
  syncCrop(true); draw(); keepEdit(); refresh();
  E.hooks.toast(`${kind === 'undo' ? '撤销' : '重做'}：${r.label}`, 1200);
}
function setStatus(text) { E.status.textContent = text || E.count; } // nothing to say: which photo this is

// ---------- tools ----------
function openTool(id) { if (id === 'ai') return toMakeover(); setTool(E.tool === id ? null : id); }
function setTool(id) {
  stopPick();
  if (id !== 'edit') E.uprightTool.show(false);
  if (E.tool === 'crop' && id !== 'crop') E.cropTool.close();
  if (E.tool === 'masks' && id !== 'masks') E.maskTool.close();
  if (E.tool === 'heal' && id !== 'heal') E.healTool.close();
  if (E.tool === 'portrait' && id !== 'portrait') E.portraitTool.close();
  if (E.tool === 'text' && id !== 'text') E.textTool.close();
  E.tool = id;
  E.videoTool.setTrim(id === 'trim');
  E.panel.hidden = !id;
  E.flags.show(!id); // 留用 / 排除 are for looking through the photos, not for the middle of an edit
  E.stage.classList.toggle('no-turn', !!id);
  E.panel.classList.toggle('local', id === 'masks' || id === 'heal' || id === 'portrait' || id === 'text'); // these work on the picture: it gets more room
  E.panel.replaceChildren(...(id ? [E.panels[id].el] : []));
  if (id === 'crop' && E.bmp) E.cropTool.open(E.edit.crop, E.bmp.width, E.bmp.height);
  if (id === 'masks') E.maskTool.open();
  if (id === 'heal') E.healTool.open();
  if (id === 'portrait') E.portraitTool.open();
  if (id === 'text') E.textTool.open();
  refresh();
  draw();
}

function buildCropPanel() {
  const size = () => [E.bmp?.width || 1, E.bmp?.height || 1];
  const change = (crop, label) => ctx.set(withCrop(E.edit, crop), { label, done: true });
  // One drag of 拉直 is worked out from the crop it began with, so coming back to where it
  // started gives that crop again (a crop smaller than the picture is not blown up on the way).
  let base = null, lastKey = '';
  const angle = makeSlider({ key: 'crop-angle', name: '拉直', min: -45, max: 45, step: 0.1, digits: 1, def: 0 }, ctx, {
    // Lightroom's slider: to the right (+) turns the picture clockwise. crop.angle counts the other way (see core/lrgeom.js).
    read: (e) => 0 - e.crop.angle,
    write: (e, v) => {
      if (JSON.stringify(e.crop) !== lastKey) base = e.crop;
      const next = withCrop(e, withAngle(base, 0 - v, ...size()));
      lastKey = JSON.stringify(next.crop);
      return next;
    },
  });
  const aspects = el('div', { class: 'ed-chips', role: 'group', 'aria-label': '长宽比' });
  const act = (name, label, f) => el('button', { class: 'glyph', 'aria-label': label, title: label, onclick: () => change(f(E.edit.crop), label) }, icon(name));
  const reset = el('button', { class: 'ed-text', onclick: () => change(DEFAULT_CROP, '复位裁剪') }, '复位');
  const box = el('div', { class: 'ed-croppanel' },
    angle.el, aspects,
    el('div', { class: 'ed-row' }, act('rotl', '向左旋转', (c) => rotate90(c, -1)), act('rotr', '向右旋转', (c) => rotate90(c, 1)), act('fliph', '水平翻转', (c) => flipCrop(c, 'h')), act('flipv', '垂直翻转', (c) => flipCrop(c, 'v')), reset));
  const refresh = () => {
    if (!E.edit) return;
    const cur = E.edit.crop.aspect, [w, h] = size();
    aspects.replaceChildren(
      ...ASPECTS.map((a) => { const on = cur === a.id || cur === swapAspect(a.id); return el('button', { class: on ? 'on' : '', 'aria-pressed': on ? 'true' : 'false', onclick: () => change(withAspect(E.edit.crop, a.id, w, h), '长宽比') }, a.name); }),
      el('button', { class: 'ed-swap', 'aria-label': '横竖互换', title: '横竖互换', disabled: !/:/.test(cur) || cur === swapAspect(cur), onclick: () => change(withAspect(E.edit.crop, swapAspect(cur), w, h), '长宽比') }, icon('swap')),
    );
    angle.update();
    reset.disabled = !cropEdited(E.edit.crop);
  };
  return { el: box, refresh, live: () => angle.update() };
}

// ---------- 预设 ----------
function presetGroups() {
  const ids = Object.keys(PRESETS);
  return [
    { id: 'user', name: '用户预设', items: ids.filter((id) => PRESETS[id].lr && PRESETS[id].imported && !PRESETS[id].lut) },
    { id: 'lut', name: 'LUT', items: ids.filter((id) => PRESETS[id].lut) },
    { id: 'builtin', name: '内置', items: ids.filter((id) => PRESETS[id].lr && !PRESETS[id].imported) },
    { id: 'filters', name: '滤镜', items: ids.filter((id) => !PRESETS[id].lr) },
  ].filter((g) => g.items.length && !(E.video && g.id === 'filters')); // a video: its filter is in the recording, and 拍到's own are too slow for every frame
}
function buildPresetsPanel() {
  let group = '', cur = null; // cur = the preset the photo has on, and its 数量
  const head = el('div', { class: 'ed-presethead' }), strip = thumbStrip();
  const amount = makeSlider(PRESET_AMOUNT, ctx, {
    read: () => cur?.amount ?? PRESET_AMOUNT.def,
    write: (e, v) => { if (!cur) return e; cur = { id: cur.id, amount: v }; return applyPreset(e, presetOp(cur.id), v); },
  });
  const amountBox = el('div', { class: 'ed-amount' }, amount.el), box = el('div', { class: 'ed-presets' }, head, strip.el, amountBox);
  const refresh = () => {
    if (!E.edit) return;
    const groups = presetGroups(), all = groups.flatMap((g) => g.items.map(presetOp));
    cur = presetOn(E.edit, all);
    const match = cur?.id;
    if (!groups.length) { // a video, before any Lightroom preset is there
      head.replaceChildren(el('p', { class: 'ed-note' }, '视频用 Lightroom 预设和 LUT。这里还没有，可以先在「编辑」里调好，再存成预设。'), ...(E.looks?.openLooks ? [el('button', { class: 'ed-text', onclick: importPreset }, '导入')] : []));
      strip.set([]); amountBox.hidden = true;
      return;
    }
    if (!groups.some((g) => g.id === group)) group = (match && groups.find((g) => g.items.includes(match))?.id) || groups[0].id;
    head.replaceChildren(...[
      el('div', { class: 'ed-chips', role: 'tablist' }, groups.map((g) => el('button', { class: g.id === group ? 'on' : '', role: 'tab', 'aria-selected': g.id === group ? 'true' : 'false', onclick: () => { group = g.id; refresh(); } }, g.name))),
      E.looks ? el('button', { class: 'ed-text', onclick: createPreset }, '创建预设') : null,
      E.looks?.openLooks ? el('button', { class: 'ed-text', onclick: importPreset }, '导入') : null, // an old App shell is told to update by the sheet itself
    ].filter(Boolean));
    strip.set(groups.find((g) => g.id === group).items.map((id) => ({
      id, name: PRESETS[id].name, on: id === match, ready: () => ctx.thumb(`preset:${id}`),
      make: () => ctx.thumb(`preset:${id}`, applyPreset(frameOf(E.edit), presetOp(id))),
      pick: () => ctx.set(applyPreset(E.edit, presetOp(id)), { label: `${PRESETS[id].lut ? 'LUT' : '预设'}「${PRESETS[id].name}」`, done: true }),
      hold: PRESETS[id].imported ? (b) => onHold(b, () => presetActions(id)) : null,
    })));
    amountBox.hidden = !(cur && PRESETS[cur.id]?.lr); // 拍到's own filters have no 数量
    amount.update();
  };
  return { el: box, refresh, live: () => amount.update() };
}
function presetActions(id) {
  const name = PRESETS[id]?.name || '', lut = !!PRESETS[id]?.lut, what = lut ? 'LUT' : '预设';
  const table = (label, sub, kind) => E.hooks.saveFile && { label, sub, act: () => saveMade(keptLutFile(id, kind)) }, loss = lut && editLutLoss(applyPreset(newEdit(), presetOp(id))); // a profile's own 晕影, 锐化 …
  openSheet({ title: name, items: [
    ...(lut ? [table('导出 LUT（.cube）', loss || '剪映、达芬奇、Premiere、Photoshop 都认', 'cube'), table('导出 Lightroom 配置文件（.xmp）', '导入到 Lightroom 的配置文件里', 'xmp')]
      : [E.hooks.saveFile && { label: '导出预设文件（.xmp，Lightroom 可用）', act: () => saveMade(presetFile(applyPreset(newEdit(), presetOp(id)), name)) }]),
    { label: `删除${lut ? ' LUT' : '预设'}`, danger: true, act: () => { if (E.looks?.deleteLook(id)) { E.hooks.toast(`已删除${what}「${name}」`); E.thumbs.clear(); refresh(); } } },
  ] });
}
/** A file that is still being made (web/lutstore.js lutFile, presetFile) to the phone. */
async function saveMade(file) {
  try { const f = await file; if (f) await E.hooks.saveFile(f.blob, f.name); else E.hooks.toast('这个 LUT 已经不在了'); } catch (e) { console.error(e); E.hooks.toast('没有导出成功'); }
}
/** The colours of this edit as a LUT: into the filters, or as a file for other programs. */
function lutSheet() {
  const loss = editLutLoss(E.edit), edit = E.edit, stats = E.view.stats;
  const made = (name) => ({ name, ...profileTable(editLut(edit, name, stats)) });
  askText('存成 LUT', 'LUT 名称', newName(), async (name) => {
    const res = await keepLut(name, made(name));
    E.hooks.toast(res.ok ? (res.already ? `已有颜色相同的 LUT「${res.name}」` : `已存成 LUT「${res.name}」，相机滤镜里也能用`) : res.error, 2600);
    if (res.ok) { E.looks?.looksChanged?.(); refresh(); }
  }, `把现在的滤镜、滑块、曲线和配置文件合成一张颜色表。${loss}${E.video ? '' : '高光、阴影、对比度会跟着画面变，表里记的是它们在这张照片上的效果。'}`,
  E.hooks.saveFile ? [{ label: '导出 .cube', act: (name) => saveMade(lutFile(made(name), 'cube')) }] : []);
}
function createPreset() {
  if (!E.looks) return;
  askText('创建预设', '预设名称', newName(), async (name) => {
    const res = await E.looks.importLooks([new File([toXmp(E.edit, name)], `${name}.xmp`, { type: 'application/rdf+xml' })]);
    const ok = res.find((r) => r.ok), bad = res.find((r) => !r.ok);
    E.hooks.toast(ok ? (ok.already ? `已有数值相同的预设「${ok.name}」` : `已创建预设「${ok.name}」，相机滤镜里也能用`) : bad?.error || '没有创建成功', 2600);
    refresh();
  }, E.edit.profile !== 'natural' ? `滤镜「${PRESETS[E.edit.profile]?.name || ''}」是拍到自带的，不会存进预设；预设只包含 Lightroom 的调整项。` : '预设按 Lightroom 的通用格式保存，裁剪不会存进去。');
}
function importPreset() {
  const sheet = document.getElementById('looks');
  E.looks.openLooks();
  if (!sheet) return;
  const mo = new MutationObserver(() => { if (sheet.hidden) { mo.disconnect(); E.thumbs.clear(); refresh(); } });
  mo.observe(sheet, { attributes: true, attributeFilter: ['hidden'] });
}

// ---------- 白平衡: 自动 and the 吸管 ----------
/** What 白平衡「自动」 sets for this photo. Worked out only when asked to (it takes a moment). */
function autoWbFor(work) {
  if (!E.bmp) return null;
  const edit = E.edit, key = `${JSON.stringify(edit.crop)}|${profileKey(edit)}|${spotsKey(edit.spots)}`;
  if (E.wbKey !== key) {
    if (!work) return null;
    const img = E.view.smallPixels(edit, 120);
    if (img) applyProfile(img.data, img.width, img.height, edit); // white balance sees the filter's colours
    E.wb = img ? autoWb(img.data, E.view.stats) : null; E.wbKey = key;
  }
  return E.wb;
}
function stopPick() {
  if (!E.picking) return;
  E.picking = false; E.view.tool = null; setStatus('');
}
/** 吸管: the next tap on the picture says "this should be grey". */
function pickWb() {
  if (E.picking) { stopPick(); return refresh(); }
  E.picking = true;
  setStatus('点一下本该是白色或灰色的地方');
  E.view.tool = { down: () => true, move() {}, cancel() {}, up: (e) => {
    const c = E.view.sample(e.clientX, e.clientY, E.edit);
    if (!c) return; // beside the picture: still picking
    const wb = wbToNeutral(c, E.view.stats);
    stopPick();
    if (!wb) { E.hooks.toast('这里太亮或太暗，换一处再点'); return refresh(); }
    ctx.set(withValues(E.edit, wb), { label: '白平衡吸管', done: true });
  } };
  refresh();
}

// ---------- 自动, 直方图 ----------
function autoFor(edit) {
  if (!E.bmp) return null;
  const key = JSON.stringify(edit.crop);
  if (E.autoKey !== key) { const img = E.view.smallPixels(edit, 120); E.auto = img ? autoTone(histogramOf(img.data).l) : null; E.autoKey = key; }
  return E.auto;
}
function drawHisto() { if (E.item && E.histoOn) drawHistogram(E.histo, E.view.histogram(E.edit)); }

// ---------- saving ----------
/** After every step: keep the numbers on the photo right away (the JPEG is made again on leaving). */
function keepEdit() {
  clearTimeout(E.saveTimer);
  E.saveTimer = setTimeout(() => {
    if (!E.item || E.closing) return;
    E.item.edit = E.history.current; E.item.stale = true;
    keepItem(E.item).catch((e) => console.error(e));
  }, 1200);
}
/** Make the finished JPEG and thumbnail again, if the edit is not the one they were made from. */
async function save() {
  if (E.video) return saveVideo();
  const item = E.item, edit = E.history.current;
  clearTimeout(E.saveTimer);
  if (editKey(edit) === E.savedKey && !item.stale) return false;
  setStatus('正在保存…');
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
  const c = E.view.finished(edit);
  item.blob = await stampExif(await E.hooks.canvasBlob(c, 'image/jpeg', 0.92), item);
  item.thumb = await E.hooks.thumbOf(c, c.width, c.height);
  item.edit = edit; item.edited = !sameEdit(edit, shotEdit(item)); item.stale = false; outdateCopy(item);
  await keepItem(item);
  E.savedKey = editKey(edit);
  setStatus('');
  return true;
}
// ---------- a video: numbers on leaving, the file when it is shared ----------
const clipLength = () => { const [from, to] = trimRange(E.edit, E.videoTool.duration); return to - from; };
/** Leaving a video keeps its edit as numbers and makes its small picture again; the file is only made when it is shared. */
async function saveVideo() {
  const item = E.item, edit = E.history.current, key = editKey(edit), edited = isEdited(edit);
  clearTimeout(E.saveTimer);
  if (key === E.thumbKey && !!item.stale === (edited && key !== E.savedKey)) return false;
  setStatus('正在保存…');
  await E.videoTool.still(trimRange(edit, E.videoTool.duration)[0]); // the first frame that is kept
  if (edited) clipEdited(item, edit, E.videoTool.duration);
  else { if (item.raw) outdateCopy(item); clipRestored(item); E.savedKey = key; } // no edit left: the recording itself again
  const c = E.view.finished(edit, 720);
  item.thumb = await E.hooks.thumbOf(c, c.width, c.height);
  item.edit = edit; item.edited = edited; item.stale = edited && key !== E.savedKey;
  await keepItem(item);
  E.thumbKey = key;
  setStatus('');
  return true;
}
/** 分享 / 存到手机: the file has to be the edit first. The kept part is played once and recorded, which takes as long as it is. */
async function shareVideo() {
  const item = E.item;
  if (E.videoTool.job) return;
  try { await saveVideo(); } catch (e) { console.error(e); setStatus(''); return E.hooks.toast('保存失败：手机空间可能不够了'); }
  if (!item.stale) return E.hooks.share(item);
  setTool(null);
  const edit = E.history.current, secs = Math.max(1, Math.round(clipLength())), fill = el('i');
  openSheet({ title: '正在导出视频', note: `把这 ${secs} 秒连同修改重新录一遍，要等差不多一样长的时间。请留在这一页，不要切到别的应用。`, body: el('div', { class: 'ed-progress' }, fill), actions: [{ label: '取消', act: () => E.videoTool.cancel() }] });
  const sheet = E.sheets.up;
  const out = await E.videoTool.export(edit, (p) => { fill.style.width = `${(p * 100).toFixed(1)}%`; if (E.sheets.up !== sheet) E.videoTool.cancel(); });
  if (E.sheets.up === sheet) closeSheet();
  if (E.item !== item) return;
  if (!out) {
    const why = E.videoTool.lastWhy;
    if (why) E.hooks.toast(why === 'hidden' ? '导出中断了：导出时要一直留在这一页' : '这台设备上没能导出，视频和修改都还在', 2600);
    return;
  }
  clipExported(item, out); item.stale = false; outdateCopy(item);
  try { await keepItem(item); } catch (e) { console.error(e); return E.hooks.toast('保存失败：手机空间可能不够了'); }
  E.savedKey = editKey(edit);
  const snags = `${out.silent ? '这台设备上没能录到声音，导出的视频没有声音。' : ''}${out.rough ? '手机这会儿跟不上，画面有些地方会卡；关掉别的应用再导一次会好一些。' : ''}`;
  openSheet({ title: '导出好了', note: `${secs} 秒，已带上修改。${snags}${snags ? '原视频还在。' : '原视频还在，随时能改回去。'}`, actions: [{ label: '完成' }, { label: E.hooks.shareName || '分享', solid: true, act: () => E.hooks.share(item) }] });
}
async function share() {
  if (!E.item || E.closing) return;
  if (E.video) return shareVideo();
  try { await save(); E.hooks.share(E.item); } catch (e) { console.error(e); E.hooks.toast('保存失败：手机空间可能不够了'); setStatus(''); }
}

// ---------- 更多: 复制设置, 粘贴设置, 创建预设, 版本, 复位, 直方图, 信息, 删除 ----------
/** What 复制设置 took (core/lredit.js copySettings), or null. */
export function readClip() { try { return JSON.parse(localStorage.getItem(CLIP_KEY)); } catch { return null; } }
function openMore() {
  if (!E.item) return;
  const clip = readClip(), n = E.item.versions?.length || 0;
  openSheet({ title: '更多', items: [
    { label: '复制设置', act: copySheet },
    { label: '粘贴设置', disabled: !clip?.groups?.length, sub: copyGroups(clip).join('、') || '还没有复制过', act: () => ctx.set(pasteSettings(E.edit, clip), { label: '粘贴设置' }) },
    E.looks && { label: '创建预设', act: createPreset },
    { label: '存成 LUT', sub: '在相机里当滤镜，或导出 .cube', act: lutSheet },
    { label: '版本', sub: n ? `${n} 个` : '', act: versionsSheet },
    { label: '复位', act: resetSheet },
    { label: E.histoOn ? '隐藏直方图' : '显示直方图', act: () => { E.histoOn = !E.histoOn; E.histo.hidden = !E.histoOn; drawHisto(); } },
    { label: '信息', act: infoSheet },
  ] });
}
function copySheet() {
  const picked = new Set(COPY_DEFAULT);
  const rows = COPY_GROUPS.map((g) => el('label', { class: 'ed-check' }, el('input', { type: 'checkbox', checked: picked.has(g.id), onchange: (e) => (e.target.checked ? picked.add(g.id) : picked.delete(g.id)) }), el('span', {}, g.name)));
  openSheet({ title: '复制设置', body: el('div', { class: 'ed-checks' }, rows), actions: [
    { label: '取消' },
    { label: '复制', solid: true, act: () => { try { localStorage.setItem(CLIP_KEY, JSON.stringify(copySettings(E.edit, [...picked]))); E.hooks.toast('已复制设置。打开另一张照片可以粘贴，也可以在相册里选多张一起粘贴', 3600); } catch { E.hooks.toast('复制失败'); } } },
  ] });
}
function resetSheet() {
  openSheet({ title: '复位', items: [
    { label: '调整', sub: E.video ? '滑块归零，保留剪辑' : '滑块归零，人像、蒙版和移除清掉，保留裁剪、文字和边框', act: () => ctx.set(resetAdjustments(E.edit), { label: '复位调整' }) },
    { label: '全部', sub: E.video ? '回到没有任何修改的原视频' : '回到没有任何修改的原片', act: () => ctx.set(resetAll(), { label: '复位全部' }) },
    { label: '至打开时', sub: E.video ? '回到这次打开视频时的样子' : '回到这次打开照片时的样子', act: () => ctx.set(E.history.opened, { label: '复位至打开时' }) },
  ] });
}
function versionsSheet() {
  const item = E.item, list = item.versions || [];
  const keep = () => keepItem(item).catch((e) => console.error(e));
  const rows = list.map((v, i) => el('div', { class: 'ed-version' },
    el('button', { class: 'ed-sheet-item', onclick: () => { closeSheet(); ctx.set(newEdit(v.edit), { label: `版本「${v.name}」` }); } }, el('span', {}, v.name), el('small', {}, new Date(v.created).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }))),
    el('button', { class: 'glyph', 'aria-label': `删除版本「${v.name}」`, onclick: () => { list.splice(i, 1); keep(); versionsSheet(); } }, icon('close'))));
  openSheet({ title: '版本', note: list.length ? '' : '把现在的调整存成一个版本，之后可以随时换回来。', body: el('div', {}, rows), actions: [
    { label: '完成' },
    { label: '创建版本', solid: true, act: () => askText('创建版本', '版本名称', `版本 ${list.length + 1}`, (name) => { item.versions = [...list, { name, created: Date.now(), edit: E.edit }]; keep(); E.hooks.toast(`已创建版本「${name}」`); }) },
  ] });
}
function infoSheet() {
  const item = E.item, o = outputSize(E.edit.crop, E.bmp.width, E.bmp.height), out = frameLayout(E.edit.frame, o.w, o.h);
  const x = item.exif || {}, when = (ms) => new Date(ms).toLocaleString('zh-CN'), taken = item.imported && exifTime(x);
  const row = (k, v) => el('div', { class: 'ed-info' }, el('span', {}, k), el('b', {}, v)), some = (k, v) => (v ? row(k, v) : null);
  openSheet({ title: '信息', body: el('div', {},
    row('文件名', item.name), some('拍摄时间', taken && when(taken)), row(item.imported ? '添加时间' : '拍摄时间', when(item.created)), some('拍法', sceneById[item.scene]?.name),
    item.imported ? row('来源', item.taken && !taken ? `从手机添加（文件日期 ${new Date(item.taken).toLocaleDateString('zh-CN')}）` : '从手机添加') : null,
    some('曝光', [exposureLine(x), x.flash && '闪光灯'].filter(Boolean).join(' · ')), some('焦距', x.focalLength35 && `${x.focalLength35} mm（等效）`), some('相机', [x.make, x.model].filter(Boolean).join(' ')),
    row('原片尺寸', `${E.bmp.width} × ${E.bmp.height}`), E.video ? row('时长', `${clipLength().toFixed(1)} 秒（整段 ${E.videoTool.duration.toFixed(1)} 秒）`) : row('成片尺寸', `${out.W} × ${out.H}`),
    row('修改', isEdited(E.edit) ? (sameEdit(E.edit, shotEdit(item)) ? '拍摄时的滤镜' : '已编辑') : '无')), actions: [{ label: '完成', solid: true }] });
}
/** 删除: at once, and the next photo comes; the message that follows offers 撤销. */
async function remove() {
  if (!E.history || E.closing) return;
  const item = E.item, from = E.from, next = E.pager.near[1] || E.pager.near[-1];
  closeSheet(); setTool(null);
  E.closing = true;
  clearTimeout(E.saveTimer);
  if (editKey(E.edit) !== E.savedKey) { item.edit = E.edit; item.stale = true; } // so that 撤销 brings the changes back too
  try { await E.hooks.removed(item, next?.id, from, putAway); } catch (e) { console.error(e); E.closing = false; E.hooks.toast('删除失败'); return; }
  if (!E.item) E.pager.close();
}
/** An item came back to the album: show it, or (while a tool is open) only count again. */
export async function showRestored(id) { if (!(await turnTo(id)) && E.item) E.pager.open(E.item.id); }

// ---------- the sheet (one for every menu and question) ----------
const closeSheet = () => E.sheets.close(), openSheet = (o) => E.sheets.open(o), askText = (...a) => E.sheets.ask(...a); // web/sheet.js

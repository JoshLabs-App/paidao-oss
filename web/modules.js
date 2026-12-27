// 模块: what is not needed every time the camera is opened (姿势参考, AI 修图, 证件照) sits behind one
// button on the camera and opens only when asked for. AI 修图 and 证件照 need a photo first: one
// taken now, a recent one from the album, or one from the phone. A new module is one line in MODULES.
import { listItems } from './album.js';
import { importPhotos } from './import.js';
import { canPickFiles, canBrowsePhone } from './native.js';
import { el, icon } from './editor-panels.js';

const MODULES = [
  { id: 'album', icon: 'photos', name: '相册', note: canBrowsePhone ? '拍到的和手机里的照片，都能看、能修' : '拍到的照片和视频，也能添加手机里的来修' },
  { id: 'pose', icon: 'pose', name: '姿势参考', note: '摆姿势、拍什么、运镜，跟着提示拍' },
  { id: 'ai', icon: 'ai', name: 'AI 修图', note: '选一个模板，或者写一句话来改照片', photo: true },
  { id: 'id', icon: 'person', name: '证件照', note: '一寸、二寸、护照、签证，换底和排版', photo: true },
];
const RECENT = 12;
const M = { hooks: null, root: null, panel: null, waiting: null, urls: [], run: 0, busy: false };

/** @param hooks {toast, library():void, album():void, ready():void (the camera is set to take a photo), leaveCamera():Promise, makeover({item, src, from, tab})} from web/app.js */
export function initModules(hooks) {
  M.hooks = hooks;
  M.root = document.getElementById('modules');
  M.panel = el('div', { class: 'sheet-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': '模块' });
  M.file = el('input', { type: 'file', accept: 'image/*', hidden: true, onchange: fromPhone });
  M.root.append(M.panel, M.file);
  M.root.onclick = (e) => { if (e.target === M.root) closeModules(); };
  document.getElementById('cam-modules').onclick = openModules;
}

export const modulesOpen = () => !M.root.hidden;
/** 「拍一张」: the next photo is for a module. */
export const modulesWait = () => !!M.waiting;
/** Closes the sheet, or takes back 「拍一张」. @returns {boolean} there was something to close */
export function modulesBack() {
  if (modulesOpen()) { if (!M.busy) closeModules(); return true; }
  if (!M.waiting) return false;
  wait(null);
  return true;
}
function closeModules() { M.root.hidden = true; M.run++; free(); }
function free() { for (const u of M.urls) URL.revokeObjectURL(u); M.urls = []; }

function openModules() {
  wait(null); free(); M.run++;
  M.panel.replaceChildren(
    el('h2', {}, '模块'),
    el('div', { class: 'mod-list' }, MODULES.map((m) => el('button', { 'data-module': m.id, onclick: () => (m.photo ? choosePhoto(m) : (closeModules(), m.id === 'album' ? M.hooks.album() : M.hooks.library())) },
      icon(m.icon), el('span', {}, el('b', {}, m.name), el('small', {}, m.note)), icon('chevron')))),
    el('div', { class: 'actions' }, el('button', { class: 'btn line light', onclick: closeModules }, '关闭')));
  M.root.hidden = false;
}

/** Which photo: a new one, a recent one, or one from the phone. */
async function choosePhoto(m) {
  const run = ++M.run, recent = el('div', { class: 'mod-recent', role: 'group', 'aria-label': '最近的照片' });
  M.module = m;
  M.panel.replaceChildren(
    el('h2', {}, m.name), el('p', { class: 'fine' }, '用哪张照片？'), recent,
    el('div', { class: 'actions' },
      el('button', { class: 'btn line light', 'data-from': 'phone', onclick: () => (canPickFiles() ? M.file.click() : M.hooks.toast('这一版 App 还不能选照片，更新 App 后再来。', 3200)) }, '从手机选'),
      el('button', { class: 'btn solid light', 'data-from': 'camera', onclick: () => { closeModules(); M.hooks.ready(); wait(m); } }, '拍一张')));
  const items = (await listItems().catch(() => [])).filter((i) => i.type === 'photo').slice(0, RECENT);
  if (run !== M.run) return;
  recent.hidden = !items.length;
  recent.append(...items.map((item, i) => {
    const url = URL.createObjectURL(item.thumb || item.blob);
    M.urls.push(url);
    return el('button', { 'aria-label': `最近第 ${i + 1} 张`, onclick: () => start(m, item) }, el('img', { src: url, alt: '', draggable: 'false' }));
  }));
}
async function fromPhone() {
  const [file] = M.file.files, m = M.module;
  M.file.value = '';
  if (!file || M.busy) return;
  M.busy = true;
  try {
    M.hooks.toast('正在打开…', 60000);
    const { added } = await importPhotos([file]);
    M.hooks.toast(added.length ? '照片已添加到相册' : '这个文件打不开。手机浏览器认 JPG、PNG、WebP，别的格式先转一下。', added.length ? 1600 : 3200);
    if (added.length) await start(m, added[0]);
  } finally { M.busy = false; }
}
async function start(m, item) {
  closeModules();
  await M.hooks.leaveCamera();
  // an edited photo goes on from what it looks like now, any other from the one without a filter
  await M.hooks.makeover({ item, src: item.edited ? item.blob : item.raw || item.blob, from: 'camera', tab: m.id });
}

/** 「拍一张」: the next photo goes to this module; a mark on the picture says so, tapping it takes it back. */
function wait(m) {
  const box = document.getElementById('after');
  M.waiting = m;
  box.hidden = !m;
  box.replaceChildren(...(m ? [el('button', { 'aria-label': `${m.name}：等你拍一张，点一下取消`, onclick: () => wait(null) }, icon(m.icon), `${m.name}：拍一张`, icon('close'))] : []));
}
/** After every photo, as soon as its original is in the album: opens the module that waits for it, if there is one. */
export async function photoTaken(item) {
  const m = M.waiting;
  if (!m) return;
  wait(null);
  await start(m, item);
}

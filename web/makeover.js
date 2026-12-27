// The page a photo goes to from 模块 (web/modules.js) or from the editor's AI: AI templates on
// one tab, 证件照 on the other. The photo itself is never changed; what is kept becomes a new photo
// in the album. AI 修图 is web/aiphoto.js (needs the internet), 证件照 is web/idphoto.js (on the phone).
import { AI_TEMPLATES, AI_OWN, AI_WISHES, AI_WISH_MAX, aiError, ID_SPECS, ID_GROUPS, ID_COLOURS, idSpec, idSizeText } from './core/index.js';
import { aiAgreed, aiAgree, aiInput, aiLeft, aiMake } from './aiphoto.js';
import { readPortrait, makeIdPhoto, idFile, idSheet } from './idphoto.js';
import { addItem } from './album.js';
import { canvasBlob, stamp, thumbOf } from './files.js';
import { el, icon } from './editor-panels.js';

const ID_KEY = 'paidao.idphoto';
const TABS = [{ id: 'ai', name: 'AI 修图' }, { id: 'id', name: '证件照' }];
const M = {
  hooks: null, root: null, ui: {}, open: false, from: 'album', item: null, src: null, tab: 'ai', run: 0,
  input: null, made: new Map(), template: '', wish: '', draft: '', busy: '', stop: null, left: null, holding: false,
  person: undefined, group: 'studio', spec: '1cun', colour: {}, id: null, saving: false,
};

/** @param hooks {show, toast, saved(item, what):Promise, closed(item, from)} from web/app.js */
export function initMakeover(hooks) {
  M.hooks = hooks;
  try { const p = JSON.parse(localStorage.getItem(ID_KEY)); if (idSpec(p?.spec)) { M.spec = p.spec; M.group = idSpec(p.spec).group; M.colour = p.colour || {}; } } catch { /* first time */ }
  const u = M.ui;
  M.root = document.getElementById('make');
  u.status = el('div', { class: 'ed-status', role: 'status' });
  u.photo = el('canvas', { class: 'mk-photo' });
  u.wait = el('div', { class: 'mk-wait', role: 'status', hidden: true });
  u.stage = el('div', { class: 'mk-stage' }, u.photo, u.wait);
  u.tabs = el('div', { class: 'ed-tabs mk-tabs', role: 'tablist' }, TABS.map((t) => el('button', { role: 'tab', 'data-tab': t.id, onclick: () => setTab(t.id) }, t.name)));
  u.body = el('div', { class: 'mk-body' });
  u.second = el('button', { class: 'btn line light' });
  u.save = el('button', { class: 'btn solid light', onclick: save }, '保存');
  M.root.replaceChildren(
    el('header', { class: 'ed-top' }, el('button', { class: 'glyph', 'aria-label': '返回', onclick: closeMakeover }, icon('back')), u.status, el('span', { class: 'glyph' })),
    u.stage, el('div', { class: 'mk-panel' }, u.tabs, u.body, el('div', { class: 'actions mk-actions' }, u.second, u.save)));
  const hold = (on) => { if (M.open && M.tab === 'ai' && M.made.has(M.template) && M.holding !== on) { M.holding = on; draw(); } };
  u.stage.addEventListener('pointerdown', () => hold(true));
  for (const e of ['pointerup', 'pointercancel', 'pointerleave']) u.stage.addEventListener(e, () => hold(false));
  u.stage.addEventListener('contextmenu', (e) => e.preventDefault());
}

export const makeoverBusy = () => M.open;
/** Android's back button. */
export function makeoverBack() {
  const sheet = M.root.querySelector('.sheet');
  if (sheet) sheet.click(); else if (M.open) closeMakeover();
  return true;
}

/** @param {{item:object, src:Blob|HTMLCanvasElement, from:'camera'|'album', tab?:'ai'|'id'}} o src = the photo without a filter */
export async function openMakeover({ item, src, from, tab = 'ai' }) {
  if (M.open) return;
  Object.assign(M, { open: true, item, from, src: null, input: null, template: '', wish: '', draft: '', busy: '', person: undefined, id: null, holding: false, saving: false });
  const run = ++M.run;
  M.made.clear();
  M.ui.save.disabled = M.ui.second.disabled = true;
  M.hooks.show('make');
  try { M.src = src instanceof Blob ? await createImageBitmap(src) : src; } catch (e) { console.error(e); M.hooks.toast('这张照片打不开'); return closeMakeover(); }
  if (run !== M.run) return;
  setTab(tab);
  aiLeft().then((n) => { if (run === M.run) { M.left = n; if (M.tab === 'ai') draw(); } });
}

function closeMakeover() {
  if (!M.open) return;
  M.open = false; M.run++;
  M.stop?.abort();
  M.src?.close?.();
  M.src = M.input = M.person = M.id = M.item = null;
  M.made.clear();
  M.ui.photo.width = M.ui.photo.height = 1;
  M.hooks.closed(null, M.from);
}

/** Asked once: this photo leaves the phone. */
function askAgree() {
  return new Promise((ok) => {
    const end = (yes) => { sheet.remove(); ok(yes); };
    const sheet = el('div', { class: 'sheet', onclick: (e) => { if (e.target === sheet) end(false); } }, el('div', { class: 'sheet-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'AI 修图要上传照片' },
      el('h2', {}, 'AI 修图要上传照片'),
      el('p', { class: 'fine' }, '点一个模板，或者自己写一句，就把这一张照片（和你写的那句话）传到云端修，修好传回手机。我们都不保存，拍摄时间和地点不会一起传。照片里有别人时，先问一下对方。'),
      el('div', { class: 'actions' }, el('button', { class: 'btn line light', onclick: () => end(false) }, '取消'), el('button', { class: 'btn solid light', onclick: () => end(true) }, '同意'))));
    M.root.append(sheet);
  });
}

/** 自己写: what to change, in a sentence. Answers the sentence, or '' when it was closed. */
function askWish() {
  return new Promise((ok) => {
    const end = (text) => { M.draft = text ? '' : box.value; sheet.remove(); ok(text); }; // closed by accident: the words are still there next time
    const box = el('textarea', { class: 'mk-wish', rows: 2, maxlength: AI_WISH_MAX, enterkeyhint: 'go', 'aria-label': '想怎么改', placeholder: '想怎么改这张照片？比如：背景换成海边' });
    const go = el('button', { class: 'btn solid light', onclick: () => end(box.value.trim()) }, '开始改');
    const tell = () => { go.disabled = box.value.trim().length < 2; };
    const sheet = el('div', { class: 'sheet mk-top', onclick: (e) => { if (e.target === sheet) end(''); } }, el('div', { class: 'sheet-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': '自己写' },
      el('h2', {}, '自己写'), box,
      el('div', { class: 'actions' }, el('button', { class: 'btn line light', onclick: () => end('') }, '取消'), go), // above the examples: the keyboard covers what is below
      el('div', { class: 'ed-chips mk-ideas', role: 'group', 'aria-label': '例句' }, AI_WISHES.map((t) => el('button', { onclick: () => { box.value = t; tell(); } }, t))),
      el('p', { class: 'fine' }, '一次改一两样效果最好。照片和这句话会传到云端修，我们不保存。不能换脸、改年龄，也不能改得暴露或拿去骗人。')));
    box.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (!go.disabled) go.click(); } };
    box.value = M.draft || M.wish; box.oninput = tell; tell();
    M.root.append(sheet);
    box.focus();
  });
}

function setTab(id) {
  M.tab = id;
  for (const b of M.ui.tabs.children) { const on = b.dataset.tab === id; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); }
  M.ui.body.replaceChildren(...(id === 'ai' ? aiPanel() : idPanel()));
  draw();
  if (id === 'id') readFaceOnce();
}

function put(src) {
  const c = M.ui.photo;
  c.width = src.width; c.height = src.height;
  c.getContext('2d').drawImage(src, 0, 0);
}
function wait(text) { M.ui.wait.hidden = !text; M.ui.wait.textContent = text; }

function draw() {
  if (!M.open || !M.src) return;
  const u = M.ui;
  if (M.tab === 'ai') {
    const done = M.made.get(M.template);
    put(done && !M.holding ? done : M.input || M.src);
    u.photo.classList.remove('paper-edge');
    wait(M.busy ? 'AI 正在修，约 5 到 10 秒' : '');
    u.status.textContent = M.holding ? '修改前' : done ? '按住看修改前' : '';
    for (const b of u.strip.children) { b.classList.toggle('on', b.dataset.t === M.template); b.setAttribute('aria-pressed', b.dataset.t === M.template ? 'true' : 'false'); b.disabled = !!M.busy; }
    const t = AI_TEMPLATES.find((x) => x.id === M.template), own = M.template === AI_OWN.id;
    u.note.textContent = `${own ? `「${M.wish}」。再点「自己写」可以改这句话。` : t ? `${t.note}。` : '选一个模板，或者自己写。'}照片会传到云端修，我们不保存。${M.left == null ? '' : `今天还能修 ${M.left} 张。`}`;
    u.second.textContent = '重做'; u.second.onclick = () => make(M.template, true);
    u.second.disabled = !done || !!M.busy;
    u.save.disabled = !done || !!M.busy || M.saving;
    return;
  }
  const spec = idSpec(M.spec), colour = colourFor(spec);
  put(M.id?.canvas || M.src);
  u.photo.classList.toggle('paper-edge', !!M.id);
  wait(M.person !== undefined ? '' : M.loading ? `正在下载识别模型 ${M.loading}，只下载这一次` : '正在找脸');
  u.status.textContent = M.id ? spec.name : '';
  for (const b of u.groups.children) b.classList.toggle('on', b.dataset.g === M.group);
  for (const b of u.colours.children) { const on = b.dataset.c === (colour?.id || 'own'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }
  u.size.textContent = idSizeText(spec);
  u.note.textContent = spec.plain && colour ? `${spec.name}：换过底的照片可能不被接受，建议用原背景、站在白墙前拍。` : spec.note;
  u.note.hidden = !u.note.textContent;
  const bad = M.person === null ? ['没有找到脸，请正对镜头重拍'] : M.id?.problems || [];
  u.problems.replaceChildren(...bad.map((t) => el('li', {}, t)), ...(M.id && !bad.length ? [el('li', { class: 'good' }, '姿势、光线、取景没发现问题，以受理单位的要求为准')] : []));
  u.second.textContent = '排版冲印'; u.second.onclick = saveSheet;
  u.second.disabled = u.save.disabled = !M.id || M.saving;
}

// ---------- AI 修图 ----------
function aiPanel() {
  const u = M.ui;
  u.strip = el('div', { class: 'mk-strip', role: 'group', 'aria-label': '优化模板' }, el('button', { 'data-t': AI_OWN.id, onclick: write }, el('span', { class: 'mk-own' }, icon('pen')), el('span', {}, AI_OWN.name)), AI_TEMPLATES.map((t) => el('button', { 'data-t': t.id, onclick: () => make(t.id) },
    el('img', { src: `samples/ai-${t.id}.webp`, alt: '', width: 72, height: 72, draggable: 'false' }), el('span', {}, t.name))));
  u.note = el('p', { class: 'ed-note mk-note' });
  return [u.strip, u.note];
}
/** 自己写: shows the picture made from the last sentence first; tapped again, asks for a new one. */
async function write() {
  if (M.busy || !M.src) return;
  if (M.template !== AI_OWN.id && M.made.has(AI_OWN.id)) return make(AI_OWN.id);
  const run = M.run, wish = await askWish();
  if (wish && run === M.run) make(AI_OWN.id, true, wish);
}
async function make(id, again = false, wish = M.wish) {
  if (M.busy || !M.src) return;
  if (!again && M.made.has(id)) { M.template = id; return draw(); } // made already: only shown again
  if (!aiAgreed()) { if (!(await askAgree())) return; aiAgree(); }
  if (!M.open || M.busy) return;
  const run = M.run, before = M.template, said = M.wish;
  if (id === AI_OWN.id) M.wish = wish;
  M.template = M.busy = id; M.stop = new AbortController();
  if (!again) M.made.delete(id);
  M.input ||= aiInput(M.src);
  draw();
  let error = '';
  try {
    const pic = await createImageBitmap(await aiMake(M.input, id, M.stop.signal, id === AI_OWN.id ? wish : ''));
    if (run !== M.run) return pic.close();
    M.made.get(id)?.close?.();
    M.made.set(id, pic);
    if (M.left) M.left--;
  } catch (e) { error = e.message; if (error !== 'stopped') console.error('AI 修图', error); }
  if (run !== M.run) return;
  M.busy = '';
  if (error) {
    if (!M.made.has(id)) M.template = M.made.has(before) ? before : '';
    else if (id === AI_OWN.id) M.wish = said; // the picture shown is still the one of the sentence before
    if (error === 'address' || error === 'day') M.left = 0;
    M.hooks.toast(aiError(error), 3600);
  }
  draw();
}

// ---------- 证件照 ----------
const OWN = { id: 'own', name: '原背景' };
/** The background for a size: what was picked for it, else white for studio sizes and the photo's own for official papers. */
function colourFor(spec) {
  const id = M.colour[spec.id] || (spec.plain ? OWN.id : 'white');
  return ID_COLOURS.find((c) => c.id === id) || null;
}
function idPanel() {
  const u = M.ui;
  u.groups = el('div', { class: 'ed-chips mk-row' }, ID_GROUPS.map((g) => el('button', { 'data-g': g.id, onclick: () => { M.group = g.id; pickSpec(ID_SPECS.find((s) => s.group === g.id).id); } }, g.name)));
  u.specs = el('div', { class: 'mk-specs mk-row', role: 'group', 'aria-label': '尺寸' });
  u.colours = el('div', { class: 'ed-chips mk-row', role: 'group', 'aria-label': '背景' }, [OWN, ...ID_COLOURS].map((c) => el('button', { 'data-c': c.id, onclick: () => { M.colour[M.spec] = c.id; remake(); } },
    (() => { const s = c.rgb && el('i', { class: 'ed-swatch' }); if (s) s.style.background = `rgb(${c.rgb})`; return s; })(), c.name)));
  u.size = el('p', { class: 'mk-size' });
  u.note = el('p', { class: 'ed-note mk-note' });
  u.problems = el('ul', { class: 'mk-problems' });
  listSpecs();
  return [u.groups, u.specs, u.colours, el('div', { class: 'mk-text' }, u.size, u.problems, u.note)];
}
function listSpecs() {
  M.ui.specs.replaceChildren(...ID_SPECS.filter((s) => s.group === M.group).map((s) => el('button', { class: s.id === M.spec ? 'on' : '', 'aria-pressed': s.id === M.spec ? 'true' : 'false', 'data-s': s.id, onclick: () => pickSpec(s.id) }, s.name)));
}
function pickSpec(id) { M.spec = id; listSpecs(); remake(); }
function remake() {
  try { localStorage.setItem(ID_KEY, JSON.stringify({ spec: M.spec, colour: M.colour })); } catch { /* private mode */ }
  const spec = idSpec(M.spec);
  M.id = M.person ? makeIdPhoto(M.person, spec, colourFor(spec)) : null;
  draw();
}
async function readFaceOnce() {
  if (M.person !== undefined) return remake();
  const run = M.run;
  M.loading = '';
  try {
    await new Promise((ok) => setTimeout(ok, 60)); // the page is drawn first
    const p = await readPortrait(M.src, (part) => {
      const now = part < 1 ? `${Math.floor(part * 100)}%` : '';
      if (run !== M.run || now === M.loading) return;
      M.loading = now;
      if (M.tab === 'id') draw();
    });
    if (run !== M.run) return;
    M.person = p;
  } catch (e) {
    if (run !== M.run) return;
    console.error(e);
    M.hooks.toast('识别模型没有加载成功，连上网再试一次', 3600);
    return setTab('ai');
  }
  if (M.tab === 'id') remake();
}

// ---------- keep ----------
async function keep(blob, canvas, label) {
  if (M.saving) return;
  M.saving = true; draw();
  try {
    const item = { type: 'photo', created: Date.now(), raw: blob, blob, thumb: await thumbOf(canvas, canvas.width, canvas.height), preset: 'natural', mime: 'image/jpeg', name: `paidao-${label}-${stamp()}.jpg`, w: canvas.width, h: canvas.height, made: label };
    item.id = await addItem(item);
    await M.hooks.saved(item, label === 'AI' ? '修好的照片' : label === '排版' ? '冲印排版' : '证件照');
  } catch (e) { console.error(e); M.hooks.toast('保存失败：手机空间可能不够了'); }
  M.saving = false; draw();
}
async function save() {
  if (M.tab === 'id') return M.id && keep(await idFile(M.id.canvas, idSpec(M.spec)), M.id.canvas, idSpec(M.spec).name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/-$/, ''));
  const pic = M.made.get(M.template);
  if (!pic) return;
  const c = document.createElement('canvas');
  c.width = pic.width; c.height = pic.height; c.getContext('2d').drawImage(pic, 0, 0);
  return keep(await canvasBlob(c, 'image/jpeg', 0.95), c, 'AI');
}
async function saveSheet() {
  if (!M.id) return;
  const s = await idSheet(M.id.canvas, idSpec(M.spec));
  await keep(s.blob, s.canvas, '排版');
}

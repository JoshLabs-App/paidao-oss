// Lightroom presets and LUTs in the filter strip: the presets that ship with the app
// (presets/index.json lists the .xmp files next to it) and what the user imports from a file: a
// preset (.xmp, .lrtemplate, or a .dng / photo that carries one) or a LUT (.cube, .3dl, a HaldCLUT
// picture, a Lightroom profile), one by one or in a .zip. All of it stays on this phone: only the
// numbers are kept (presets here in localStorage, colour tables in web/lutstore.js), the file
// itself is not stored or sent anywhere.
import { addLook, removeLook, lookOf, warmLooks, parseLrPreset, PRESETS } from './core/index.js';
import { canPickFiles } from './native.js';
import { importLut, unpack, deleteLut, sweepLuts, lutList, initLuts, lutsReady } from './lutstore.js';
import { profileKey } from './core/lutprofile.js';
import { addBeside } from './core/lutfile.js';
import { listItems, binItems } from './album.js';

const KEY = 'paidao.looks';
const MAX_BYTES = 150 * 1024 * 1024; // a DNG that carries a preset is a whole photo

const $ = (id) => document.getElementById(id);

/** Same numbers give the same id, so importing a preset twice does not add it twice. */
function fingerprint({ settings = {}, curves = {}, look = null }) {
  const sorted = (o) => Object.keys(o).sort().map((k) => [k, o[k]]);
  const text = JSON.stringify([sorted(settings), sorted(curves), look]);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

const byPrint = new Map(); // fingerprint -> preset id, for every Lightroom preset in the list

function readSaved() {
  try { const a = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(a) ? a.filter((l) => l && l.id && l.settings) : []; } catch { return []; }
}
function writeSaved() {
  try { localStorage.setItem(KEY, JSON.stringify(saved)); return true; } catch { return false; }
}

// Imported presets are put back as this file loads, before the app reads the last-used filter.
let saved = readSaved();
for (const l of saved) { addLook(l.id, l, { imported: true }); byPrint.set(fingerprint(l), l.id); }

// Set by initLooks. changed() runs whenever the list of presets changes, whoever changed it
// (the import sheet here, or another screen calling importLooks / deleteLook).
let hooks = { changed() {}, picked() {}, toast() {}, removed() {}, tuned: () => [] };
/** For a screen that put a LUT into the list itself (web/lutstore.js keepLut). */
export const looksChanged = () => hooks.changed();

/** Imported presets, oldest first (the LUTs are lutList of web/lutstore.js). */
export const importedLooks = () => saved.map(({ id, name }) => ({ id, name }));

/** Built-in preset ids start with this; the app keeps such a last-used filter until they have loaded. */
export const BUILTIN_PREFIX = 'lr-';

/** Load the presets that ship with the app. Returns how many were added. */
export async function loadBuiltinLooks() {
  const get = async (path) => {
    const u = `presets/${path}`;
    const r = await fetch(u);
    if (!r.ok) throw new Error(`${u}: ${r.status}`);
    return r.text();
  };
  let n = 0;
  try {
    const list = JSON.parse(await get('index.json')).presets || [];
    const texts = await Promise.all(list.map((p) => get(encodeURIComponent(p.file)).catch(() => '')));
    list.forEach((p, i) => {
      const parsed = texts[i] ? parseLrPreset(texts[i], p.file) : { ok: false };
      if (!parsed.ok || !/^[\w-]+$/.test(p.id)) return;
      const id = BUILTIN_PREFIX + p.id;
      addLook(id, parsed);
      byPrint.set(fingerprint(parsed), id);
      n++;
    });
  } catch (e) { console.warn('built-in presets unavailable', e); }
  setTimeout(warm, 1500);
  return n;
}

/** Gets the presets' colour tables ready while the camera runs: 5 ms at a time, with room for frames in between. */
function warm(steps = warmLooks()) {
  const until = performance.now() + 5;
  try { while (performance.now() < until) if (steps.next().done) return; } catch { return; } // a preset the engine cannot draw fails where it is used
  setTimeout(warm, 40, steps);
}

/**
 * Import presets and LUTs from files picked by the user (or made by another screen of the app).
 * A .zip is opened and every preset and LUT in it is taken.
 * @param {Array<File|{name:string,size:number,arrayBuffer:()=>Promise<ArrayBuffer>}>} files
 * @param {(done:number, all:number)=>void} [onStep]
 * @returns {Promise<Array<{ok:true,id:string,name:string,notes:string[],already?:boolean,lut?:boolean}|{ok:false,file:string,error:string}>>}
 */
export async function importLooks(files, onStep) {
  const pack = await unpack([...files]), out = [...pack.problems];
  let added = false, lutAdded = false, rest = performance.now();
  for (const [i, f] of pack.files.entries()) {
    if (performance.now() - rest > 40) { // a pack can hold hundreds: the viewfinder keeps running in between
      onStep?.(i, pack.files.length);
      await new Promise((r) => setTimeout(r));
      rest = performance.now();
    }
    let parsed;
    if (f.size > MAX_BYTES) parsed = { ok: false, error: '文件太大了' };
    else {
      try {
        const bytes = new Uint8Array(await f.arrayBuffer()), lut = await importLut(f.name, bytes, !!f.fromPack);
        if (lut?.skip) continue;
        if (lut?.result) {
          out.push(lut.result.ok ? { ...lut.result, lut: true } : { ...lut.result, file: f.name });
          lutAdded ||= lut.result.ok && !lut.result.already;
          continue;
        }
        parsed = parseLrPreset(bytes, f.name);
        if (parsed.ok && lut?.look) { // the preset brought its profile along: the table, and what the profile has beside it
          parsed.look = { name: lut.look, amount: parsed.look?.amount ?? 1 };
          parsed.settings = addBeside(parsed.settings, lut.beside, parsed.look.amount);
          lutAdded = true;
        }
      } catch (e) { console.error(e); parsed = { ok: false, error: '读不了这个文件' }; }
    }
    if (!parsed.ok) { out.push({ ok: false, file: f.name, error: parsed.error }); continue; }
    const print = fingerprint(parsed);
    const known = byPrint.get(print);
    if (known && PRESETS[known]) { out.push({ ok: true, id: known, name: PRESETS[known].name, notes: [], already: true }); continue; }
    const id = `lru-${print}`;
    const entry = { id, name: parsed.name, settings: parsed.settings, curves: parsed.curves, look: parsed.look, pv: parsed.pv, added: Date.now() };
    addLook(id, entry, { imported: true });
    let notes = parsed.notes || [];
    try { notes = [...notes, ...lookOf(id).notes]; } catch (e) { // a preset the engine cannot draw is not kept
      console.error(e); removeLook(id); out.push({ ok: false, file: f.name, error: '这个预设套不上，没有导入' }); continue;
    }
    saved.push(entry); byPrint.set(print, id); added = true;
    out.push({ ok: true, id, name: PRESETS[id].name, notes });
  }
  if (added && !writeSaved()) out.push({ ok: false, file: '', error: '手机存不下了：这次导入的预设关掉应用后会消失' });
  if (added || lutAdded) hooks.changed();
  return out;
}

/** Remove an imported preset or LUT. Photos already taken with it keep their look. */
export function deleteLook(id) {
  if (!deleteLut(id)) {
    if (!saved.some((l) => l.id === id)) return false;
    saved = saved.filter((l) => l.id !== id);
    for (const [k, v] of byPrint) if (v === id) byPrint.delete(k);
    removeLook(id);
    writeSaved();
  }
  hooks.changed();
  hooks.removed(id);
  sweepSoon(5000); // an edit made a moment ago is in the album by then
  return true;
}

/** Colour tables that are no longer among the filters go for good, unless a preset, a filter changed in 调色 or a photo in the album still names them. */
async function sweep() {
  await lutsReady;
  if (!lutList().some((l) => !l.strip)) return;
  let items;
  try { items = [...await listItems(), ...(await binItems()).map((b) => b.item)]; } catch { return; } // the album cannot be read: keep everything
  const edits = items.flatMap((it) => [it.edit, it.shot, ...(it.versions || []).map((v) => v.edit)]);
  const named = new Set([...saved, ...hooks.tuned(), ...edits].filter((x) => x?.look).map((x) => profileKey(x.look.name)));
  sweepLuts((name) => named.has(profileKey(name)));
}
let sweeping = 0;
function sweepSoon(ms) { clearTimeout(sweeping); sweeping = setTimeout(sweep, ms); }
sweepSoon(15000);

// ---------- the sheet: pick files, see and remove what was imported ----------

/** A button that asks once more: the second tap within 3 s does it. */
function twice(label, sure, act) {
  const b = document.createElement('button');
  let armed = 0;
  b.textContent = label;
  b.onclick = () => {
    if (!armed) {
      b.textContent = sure; b.classList.add('warn');
      armed = setTimeout(() => { armed = 0; b.textContent = label; b.classList.remove('warn'); }, 3000);
      return;
    }
    clearTimeout(armed);
    act();
  };
  return b;
}
const row = (name, button, cls = '') => {
  const li = document.createElement('li'), label = document.createElement('span');
  li.className = cls; label.textContent = name;
  li.append(label, button);
  return li;
};
function renderList() {
  const box = $('looks-list'), groups = [['预设', importedLooks()], ['LUT', lutList().filter((l) => l.strip)]];
  box.replaceChildren(...groups.filter(([, list]) => list.length).flatMap(([kind, list]) => [
    row(`${kind} · ${list.length} 个`, list.length > 1 ? twice('全部删除', `删掉这 ${list.length} 个`, () => { for (const { id } of list) deleteLook(id); renderList(); }) : '', 'kind'),
    ...list.map(({ id, name }) => row(name, twice('删除', '确认删除', () => { deleteLook(id); renderList(); }))),
  ]));
  box.hidden = !box.children.length;
}

function note(text) {
  const n = $('looks-note');
  n.textContent = text; n.hidden = !text;
}

export function looksOpen() { return !$('looks').hidden; }
export function openLooks() { note(''); renderList(); $('looks').hidden = false; }
export function closeLooks() { $('looks').hidden = true; }

/**
 * Wire the sheet up once.
 * @param {{changed:()=>void, picked:(id:string)=>void, toast:(text:string, ms?:number)=>void, removed?:(id:string)=>void, tuned?:()=>object[]}} h
 *   changed: the list of presets changed; picked: use this preset now; removed: this one is gone;
 *   tuned: the edits 调色 keeps for the filters (they can name a LUT)
 */
export function initLooks(h) {
  hooks = { ...hooks, ...h };
  initLuts({ changed: () => hooks.changed() }); // the tables arrive a moment after the start
  const file = $('looks-file');
  $('looks-pick').onclick = () => {
    if (!canPickFiles()) { note('这一版 App 还不能选文件，更新 App 后再来导入。'); return; }
    file.value = ''; file.click();
  };
  $('looks-close').onclick = closeLooks;
  $('looks').addEventListener('click', (e) => { if (e.target === $('looks')) closeLooks(); });
  file.onchange = async () => {
    const files = [...file.files];
    if (!files.length) return;
    note('正在读取…');
    const res = await importLooks(files, (done, all) => { if (all > 1) note(`正在读取 ${done + 1} / ${all}…`); });
    const good = res.filter((r) => r.ok), bad = res.filter((r) => !r.ok);
    if (good.length) hooks.picked(good[good.length - 1].id);
    if (bad.length) { // stay open so the reason can be read
      renderList();
      note(bad.map((r) => (r.file ? `${r.file}：${r.error}` : r.error)).join('\n'));
      return;
    }
    closeLooks();
    const last = good[good.length - 1];
    if (!last) { hooks.toast('没有找到预设或 LUT'); return; } // a pack of nothing but pictures
    const hint = [...new Set(good.flatMap((r) => r.notes))].join('；');
    const fresh = good.filter((r) => !r.already), luts = fresh.filter((r) => r.lut).length, plain = fresh.length - luts;
    const head = !fresh.length ? (good.length > 1 ? `这 ${good.length} 个都已经在滤镜里` : `「${last.name}」已经在滤镜里`)
      : fresh.length === 1 ? `已导入「${fresh[0].name}」` : `已导入 ${[plain && `${plain} 个预设`, luts && `${luts} 个 LUT`].filter(Boolean).join('、')}`;
    hooks.toast(hint ? `${head}（${hint}）` : head, hint ? 4200 : 2200);
  };
}

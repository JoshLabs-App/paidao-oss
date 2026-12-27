// LUTs on this phone: colour tables read from files the user picks (.cube, .3dl, HaldCLUT
// pictures, Lightroom profiles, .zip packs of any of them). A LUT is used the way Lightroom
// uses one, as a profile (core/lutprofile.js), and shows among the filters like a preset.
//
// Only the numbers of a table are kept, in the app's own storage on this phone; the picked file
// is not stored or sent anywhere. A table is too big for localStorage (up to 216 KB), so the
// tables live in an IndexedDB database of their own ("paidao-luts": the album's database is not
// touched). The list (id and name) is in localStorage, so the filter strip is complete the
// moment the app starts; the tables arrive a moment later (lutsReady), and whatever is drawn
// after that has them.
import { addLook, removeLook } from './core/color.js';
import { addProfile, removeProfile, profileById, profileNamed, freeProfileName, profileId, profileTable, profileLut } from './core/lutprofile.js';
import { fileKind, readTableFile, notALook, baseName } from './core/lutfile.js';
import { lutFromHald, serializeCube } from './core/lut.js';
import { buildProfileXmp, carriedProfile } from './core/xmp.js';
import { toXmp } from './core/lredit.js';
import { zipEntries } from './core/zip.js';

const KEY = 'paidao.luts', DB = 'paidao-luts', STORE = 'tables';
/** How many tables are kept at most (each is in memory while the app runs). */
export const MAX_LUTS = 300;
const PACK_MAX_BYTES = 150 * 1024 * 1024, ENTRY_MAX_BYTES = 64 * 1024 * 1024, PACK_MAX_FILES = 2000;
const PACK_TYPES = new Set(['cube', '3dl', 'xmp', 'lrtemplate', 'dng', 'png', 'zip']);

let dbp = null;
function db() {
  if (!dbp) {
    dbp = new Promise((ok, fail) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
      r.onblocked = () => fail(new Error('blocked'));
    });
    dbp.catch(() => { dbp = null; }); // asked again next time
  }
  return dbp;
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((ok, fail) => {
    const t = d.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => ok(req?.result);
    t.onerror = () => fail(t.error);
    t.onabort = () => fail(t.error);
  });
}

/** @type {Array<{id:string, name:string, n:number, mono:boolean, strip:boolean, added:number, settings?:Object<string,number>, temp?:boolean}>} settings: what a profile has beside its table (晕影, 颗粒, 清晰度…) */
let list = (() => {
  try { const a = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(a) ? a.filter((l) => l && typeof l.id === 'string' && typeof l.name === 'string') : []; } catch { return []; }
})();
function writeList() {
  try { localStorage.setItem(KEY, JSON.stringify(list.filter((l) => !l.temp))); return true; } catch { return false; }
}
/** A LUT among the filters: a preset that is nothing but its profile, and the sliders that came with it. */
const show = (l) => addLook(l.id, { name: l.name, settings: l.settings || {}, curves: {}, look: { name: l.name, amount: 1 } }, { imported: true, lut: true });
// Put back as this file loads, before the app reads the last-used filter.
for (const l of list) if (l.strip) show(l);

let changed = () => {};
/** changed() runs when tables arrive or go without anyone importing (start-up, storage cleared). */
export function initLuts(h) { changed = h.changed || changed; }

/**
 * Resolves once the kept tables are in memory, with the number of LUTs whose table was gone
 * (the phone cleared the app's storage): those leave the filter strip.
 */
export const lutsReady = (async () => {
  if (!list.length) return 0;
  let rows;
  try { rows = (await tx('readonly', (s) => s.getAll())) || []; } catch (e) { console.warn('LUT tables cannot be read', e); return 0; } // the list is left alone: they may be readable next time
  const have = new Map(rows.map((r) => [r.id, r])), lost = [];
  for (const l of list) {
    const r = have.get(l.id);
    try { if (!r) throw new Error('gone'); addProfile({ id: l.id, name: l.name, n: r.n, data: r.data, mono: l.mono }); } catch { lost.push(l); }
  }
  if (lost.length) {
    list = list.filter((l) => !lost.includes(l));
    for (const l of lost) removeLook(l.id);
    writeList();
  }
  for (const r of rows) if (!list.some((l) => l.id === r.id)) tx('readwrite', (s) => s.delete(r.id)).catch(() => {}); // an import that was cut off
  changed();
  return lost.length;
})();

/** The kept LUTs, oldest first. strip = shown among the filters (false: it came inside a preset, or was taken out of the filters while photos still use it). */
export const lutList = () => list.map(({ id, name, n, strip }) => ({ id, name, n, strip }));
export const isLut = (id) => list.some((l) => l.id === id);

const message = (e) => (e?.message && /[\u4e00-\u9fff]/.test(e.message) ? e.message : '读不了这个文件');

/** A HaldCLUT picture as a table, or null when the picture is something else. */
async function haldLut(bytes) {
  let bmp;
  try { bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }); } catch { return null; }
  try {
    if (bmp.width !== bmp.height || bmp.width < 8 || bmp.width > 4096) return null;
    const c = document.createElement('canvas');
    c.width = c.height = bmp.width;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(bmp, 0, 0);
    return lutFromHald(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
  } catch { return null; } finally { bmp.close?.(); }
}

/** Keep a table made in the app (an edit saved as a LUT) as a filter. @returns {Promise<{ok:true,id,name,notes,already?}|{ok:false,error}>} */
export async function keepLut(name, table) { await lutsReady; return keep(name, table, { strip: true }); }
async function keep(name, table, { strip, notes = [], settings = {} }) {
  const more = Object.keys(settings).length ? { settings } : null;
  const id = profileId(table.n, table.data, more ? JSON.stringify(settings) : ''), known = list.find((l) => l.id === id);
  if (known) {
    if (!strip || known.strip) return { ok: true, id, name: known.name, notes: [], already: true };
    known.strip = true; show(known); writeList(); // so far it was only there for a preset or a photo: now it is a filter of its own
    return { ok: true, id, name: known.name, notes: [] };
  }
  if (list.length >= MAX_LUTS) return { ok: false, error: `最多存 ${MAX_LUTS} 个 LUT，先删掉几个不用的再导入` };
  const entry = { id, name: freeProfileName(name, id), n: table.n, mono: !!table.mono, strip: !!strip, added: Date.now(), ...more };
  try { await tx('readwrite', (s) => s.put({ id, n: table.n, data: table.data })); } catch (e) { console.error(e); entry.temp = true; }
  addProfile({ id, name: entry.name, n: table.n, data: table.data, mono: entry.mono });
  list.push(entry);
  if (strip) show(entry);
  if (entry.temp || !writeList()) notes = [...notes, '手机存不下了：这个 LUT 关掉应用后会消失'];
  return { ok: true, id, name: entry.name, notes };
}

/**
 * Try a picked file as a LUT.
 * @param {string} name the file's name
 * @param {Uint8Array} bytes its contents
 * @param {boolean} [fromPack] it came out of a .zip (pictures that are not LUTs are passed over quietly there)
 * @returns {Promise<null | {result:object} | {look:string, beside:object} | {skip:true}>} null: not a LUT, read
 *   it as a preset. result: a LUT was added ({ok:true, id, name, notes, already?}) or the file
 *   cannot be used ({ok:false, error}). look: a preset that carries its profile's table; the
 *   table is kept now, under this name, and the file is still to be read as a preset (beside:
 *   the sliders the profile has beside its table, for core/lutfile.js addBeside).
 */
export async function importLut(name, bytes, fromPack = false) {
  await lutsReady;
  const kind = fileKind(name, bytes);
  try {
    if (kind === 'png') {
      const lut = await haldLut(bytes);
      if (lut) return { result: await keep(baseName(name), profileTable(lut), { strip: true }) };
      return fromPack ? { skip: true } : null;
    }
    if (kind === 'cube' || kind === '3dl' || kind === 'xmp' || kind === 'tiff') {
      const t = readTableFile(kind, bytes, name);
      if (!t) return null;
      const res = await keep(t.name, t.table, { strip: t.own, notes: t.notes, settings: t.own ? t.beside : {} });
      return t.own || !res.ok ? { result: res } : { look: res.name, beside: t.beside };
    }
  } catch (e) {
    if (!/[\u4e00-\u9fff]/.test(e?.message || '')) console.error(e);
    return { result: { ok: false, error: message(e) } };
  }
  if (!kind) { const why = notALook(name, bytes); if (why) return { result: { ok: false, error: why } }; }
  return null;
}

/**
 * Take a LUT out of the filters. Its table stays for the photos and presets made with it, which
 * name it: sweepLuts lets go of it once nothing does.
 */
export function deleteLut(id) {
  const l = list.find((x) => x.id === id && x.strip);
  if (!l) return false;
  l.strip = false;
  removeLook(id);
  writeList();
  return true;
}
/** Forget the tables that are not among the filters and that nothing needs. @param {(name:string)=>boolean} needed is this table still named by a photo or a preset? */
export function sweepLuts(needed) {
  const gone = list.filter((l) => !l.strip && !needed(l.name));
  if (!gone.length) return;
  list = list.filter((l) => !gone.includes(l));
  writeList();
  for (const { id } of gone) {
    removeProfile(id);
    tx('readwrite', (s) => s.delete(id)).catch((e) => console.error(e));
  }
}

const fileName = (name) => name.replace(/[\\/:*?"<>|]/g, '_'), xmpBlob = (text) => new Blob([text], { type: 'application/rdf+xml' });
/** A table as a file other programs open. @param {{name:string}} p a profile (core/lutprofile.js) or anything with its fields @param {'cube'|'xmp'} kind @param {object} [settings] sliders that go with it (a .cube has no room for them) */
export async function lutFile(p, kind, settings) {
  const lut = profileLut(p);
  if (kind === 'xmp') return { name: `${fileName(p.name)}.xmp`, blob: xmpBlob(await buildProfileXmp({ name: p.name, group: '拍到', lut, settings })) };
  return { name: `${fileName(p.name)}.cube`, blob: new Blob([serializeCube(lut, { title: p.name, comment: 'Exported from Paidao' })], { type: 'text/plain' }) };
}
/** An edit as a Lightroom preset, with its LUT inside: on another phone or in Lightroom it looks the same, whether the LUT is there or not. */
export async function presetFile(edit, name) {
  await lutsReady;
  const p = edit.look && profileNamed(edit.look.name), carried = p ? await carriedProfile({ name: p.name, lut: profileLut(p) }) : null;
  return { name: `${fileName(name)}.xmp`, blob: xmpBlob(toXmp(edit, name, carried)) };
}
/** The file of a kept LUT, or null when it is gone. */
export const keptLutFile = (id, kind) => { const p = profileById(id); return p ? lutFile(p, kind, list.find((l) => l.id === id)?.settings) : null; };

/**
 * The picked files with every .zip replaced by the look files inside it (a zip inside a zip is
 * opened too, deeper ones are not).
 * @param {Array<File|{name:string,size:number,arrayBuffer:()=>Promise<ArrayBuffer>}>} files
 * @returns {Promise<{files:Array, problems:Array<{ok:false, file:string, error:string}>}>}
 */
export async function unpack(files) {
  const out = [], problems = [];
  let count = 0, total = 0, full = false;
  const bad = (file, error) => problems.push({ ok: false, file, error });
  const open = (bytes, label, depth) => {
    let entries;
    try { entries = zipEntries(bytes); } catch (e) { bad(label, message(e)); return; }
    if (entries.encrypted) bad(label, `有 ${entries.encrypted} 个文件加了密码，读不了：请先解压，再选解压出来的文件`);
    if (entries.unsupported) bad(label, `有 ${entries.unsupported} 个文件的压缩方式读不了：请先解压，再选解压出来的文件`);
    const seen = new Set();
    let found = 0;
    for (const en of entries) {
      const ext = en.name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || '', short = en.name.replace(/^.*[\\/]/, '');
      if (!PACK_TYPES.has(ext) || seen.has(en.offset)) continue; // (two names can point at the same data)
      seen.add(en.offset);
      found++;
      if (full) continue;
      if (en.size > ENTRY_MAX_BYTES) { bad(short, '文件太大了'); continue; }
      if (++count > PACK_MAX_FILES || total + en.size > PACK_MAX_BYTES * 4) { full = true; bad(label, '压缩包里的文件太多了：请先解压，再分几次导入'); continue; }
      total += en.size;
      if (ext === 'zip') {
        if (depth >= 1) { bad(short, '压缩包里套了好几层压缩包：请先解压'); continue; }
        let inner;
        try { inner = en.read(); } catch (e) { bad(short, message(e)); continue; }
        open(inner, short, depth + 1);
        continue;
      }
      out.push({ name: short, size: en.size, fromPack: true, arrayBuffer: async () => { const b = en.read(); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); } });
    }
    if (!found && !entries.encrypted && !entries.unsupported) bad(label, '压缩包里没有预设或 LUT 文件');
  };
  for (const f of files) {
    let zip = /\.zip$/i.test(f.name);
    if (!zip && typeof f.slice === 'function') { // a file picker can drop the extension
      try { const h = new Uint8Array(await f.slice(0, 4).arrayBuffer()); zip = h[0] === 0x50 && h[1] === 0x4b && (h[2] === 3 || h[2] === 5); } catch { /* read below, as it is */ }
    }
    if (!zip) { out.push(f); continue; }
    if (f.size > PACK_MAX_BYTES) { bad(f.name, '文件太大了'); continue; }
    try { open(new Uint8Array(await f.arrayBuffer()), f.name, 0); } catch (e) { console.error(e); bad(f.name, '读不了这个文件'); }
  }
  return { files: out, problems };
}

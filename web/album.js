// The in-app album: every photo and video is saved here automatically (IndexedDB, on
// the phone only). Photos keep the unfiltered original too, so the filter can be changed later.
import { BIN_MS } from './core/series.js';

const DB = 'paidao', STORE = 'album';
let dbp = null;

function db() {
  dbp ||= new Promise((ok, fail) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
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

/**
 * @typedef {{id?:number, type:'photo'|'video', created:number, blob:Blob, thumb:Blob,
 *   raw?:Blob, preset?:string, mime:string, name:string, template?:string, seconds?:number}} Item
 */
/** @param {Item} item @returns {Promise<number>} id */
export async function addItem(item) {
  for (;;) {
    try { return await tx('readwrite', (s) => s.add(item)); } catch (e) {
      // no room: a new photo is worth more than what was deleted, the oldest of that first
      const old = e?.name === 'QuotaExceededError' && Object.entries(gone()).sort((a, b) => a[1] - b[1])[0];
      if (!old) throw e;
      await deleteItem(Number(old[0]));
    }
  }
}
export const putItem = (item) => tx('readwrite', (s) => s.put(item));
/**
 * 最近删除: deleted items, {id: when}. For 30 days they stay in the store, and nothing below but binItems() finds
 * them any more: a browser may lose the pictures held in memory the moment their item is really deleted
 * (the iPhone's does), and then there would be nothing to bring back. The list is kept beside the
 * store, so that deleting needs no space on a full phone. sweepItems() deletes for good.
 */
const GONE = 'paidao.gone', COPIES = 'paidao.gone.copies';
const gone = () => { try { return JSON.parse(localStorage.getItem(GONE)) || {}; } catch { return {}; } };
function setGone(id, when) {
  const g = gone();
  if (when) g[id] = when; else delete g[id];
  try { localStorage.setItem(GONE, JSON.stringify(g)); } catch { /* seen by dropItem */ }
  if (!when) noteCopies(id, null);
}
const goneCopies = () => { try { return JSON.parse(localStorage.getItem(COPIES)) || {}; } catch { return {}; } };
/** What became of a deleted item's copies in the phone's gallery (web/gallery.js), for when it comes back. Not in the store: writing an item again may lose the pictures 撤销 holds. */
export function noteCopies(id, what) {
  const all = goneCopies();
  if (!what && !(id in all)) return;
  if (what) all[id] = what; else delete all[id];
  try { localStorage.setItem(COPIES, JSON.stringify(all)); } catch { /* it comes back without them */ }
}
export const getItem = async (id) => (id in gone() ? undefined : tx('readonly', (s) => s.get(id)));
export const deleteItem = async (id) => { await tx('readwrite', (s) => s.delete(id)); if (id in gone()) setGone(id, 0); };
/** Change one stored item in a single step (`change(item)` edits it in place), so that a save going on elsewhere is never overwritten with an older copy. */
export const patchItem = async (id, change) => (id in gone() ? undefined : tx('readwrite', (s) => { const r = s.get(id); r.onsuccess = () => { if (r.result) { change(r.result); s.put(r.result); } }; return r; }));
/** Store an item somebody has worked on for a while (the editor). A copy that went to the phone's gallery meanwhile is noted only in the store: it is not forgotten. */
export const keepItem = (item) => tx('readwrite', (s) => {
  const r = s.get(item.id);
  r.onsuccess = () => {
    const now = r.result, all = [...(now?.galleryUris || []), now?.galleryUri, ...(item.galleryUris || []), item.galleryUri].filter(Boolean);
    if (all.length) item.galleryUris = [...new Set(all)];
    s.put(item);
  };
  return r;
});
/** Newest first. */
export async function listItems() {
  const all = (await tx('readonly', (s) => s.getAll())) || [], g = gone();
  return all.filter((it) => !(it.id in g)).sort((a, b) => b.created - a.created);
}
/** 最近删除, the last deleted first. @returns {Promise<{item:object, when:number}[]>} item: with what noteCopies knows */
export async function binItems() {
  const g = gone(), notes = goneCopies();
  if (!Object.keys(g).length) return [];
  const all = (await tx('readonly', (s) => s.getAll())) || [];
  return all.filter((it) => it.id in g).map((it) => ({ item: Object.assign(it, notes[it.id]), when: g[it.id] })).sort((a, b) => b.when - a.when || b.item.created - a.item.created);
}
export const binCount = () => Object.keys(gone()).length;
/** Delete an item, but so that backItem() can still undo it. */
export async function dropItem(id) { setGone(id, Date.now()); if (!(id in gone())) await deleteItem(id); }
/** @param {Item} item the item as it is to come back */
export async function backItem(item) { await putItem(item); setGone(item.id, 0); }
/** Delete for good what was dropped more than `ms` ago. */
export async function sweepItems(ms = BIN_MS) { for (const [id, when] of Object.entries(gone())) if (Date.now() - when >= ms) await deleteItem(Number(id)); }
export async function lastItem() { return (await listItems())[0] || null; }

/** Ask the browser not to clear the album when space runs low. */
export function keepAlbum() { navigator.storage?.persist?.().catch(() => {}); }

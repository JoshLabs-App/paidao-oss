// The copies of a photo or video in the phone's own gallery (in the apps only; Android: DCIM/拍到), and
// deleting an item together with them. item.galleryUri = the copy that shows the item as it is now;
// item.galleryUris = every copy ever made of it (an edited photo is shared under its own name).
import { dropItem, backItem, sweepItems, listItems, patchItem, binItems, noteCopies } from './album.js';
import { hasOriginal, originalName } from './core/series.js';
import { flagOf } from './core/flags.js';
import { stampExif } from './darkroom.js';
import { download } from './files.js';
import { prefs } from './prefs.js';
import { isNative, saveToGallery, trashInGallery, untrashInGallery, findInGallery, canTrashInGallery } from './native.js';

const UNDO_MS = 6000;
const copies = (item) => [...new Set([...(item.galleryUris || []), item.galleryUri].filter(Boolean))];

/** Put a copy into the phone's gallery and note where it is. */
export async function addCopy(item, name = item.name) {
  const uri = await saveToGallery(item.blob, name, item.mime);
  item.galleryUris = [...copies(item), uri]; item.galleryUri = uri;
}
/** The item looks different now: the copies there are no longer the current one (but still its copies). */
export function outdateCopy(item) { item.galleryUris = copies(item); item.galleryUri = null; }

/** A fresh shot: a copy into the gallery, unless it was deleted here in the meantime. */
export async function addShot(item) {
  await addCopy(item);
  // the open photo may be saved by the editor at the same time: only the place of the copy is added
  if (!await patchItem(item.id, (now) => Object.assign(now, { galleryUri: now.stale || now.edited ? null : item.galleryUri, galleryUris: [...new Set([...copies(now), ...copies(item)])] }))) trashInGallery(item.galleryUri);
}

/** Copies of the untouched original on their way (item ids). */
const going = new Set();
/**
 * 同时存原图: a photo that is kept (留用) also goes out without its filter, beside the finished one: into the phone's
 * gallery in the apps, to the downloads in a browser that downloads every photo anyway. Once per photo; it is deleted with it.
 */
export async function keepOriginal(item) {
  if (prefs.keepRaw === false || !item?.id || !hasOriginal(item) || item.rawUri || going.has(item.id) || !(isNative || prefs.autoDownload)) return;
  going.add(item.id);
  try {
    const blob = await stampExif(item.raw, { ...item, preset: null }), name = originalName(item.name);
    if (isNative) item.rawUri = await saveToGallery(blob, name, 'image/jpeg');
    else { download(blob, name); item.rawUri = 'download'; }
    if (isNative) item.galleryUris = [...copies(item), item.rawUri]; // goes with the photo when that is deleted
    const there = await patchItem(item.id, (now) => Object.assign(now, { rawUri: item.rawUri, ...(isNative ? { galleryUris: [...new Set([...copies(now), item.rawUri])] } : {}) }));
    if (!there && isNative) trashInGallery(item.rawUri); // deleted here in the meantime
  } catch (e) { console.error(e); } finally { going.delete(item.id); }
}

/** Move all copies to the phone's bin. → 'none' | 'done' | 'kept' (some could not be moved) */
async function trashCopies(item) {
  if (!isNative) return 'none';
  let uris = copies(item);
  if (!canTrashInGallery) return uris.length || item.edited ? 'kept' : 'none';
  // photos edited before 2026-12-23 no longer know their first copy: it has the photo's name
  if (!item.galleryUris && !item.imported && !(await listItems()).some((x) => x.id !== item.id && x.name === item.name)) uris = [...new Set([...uris, findInGallery(item.name)].filter(Boolean))];
  item.galleryUris = uris;
  const how = uris.map((u) => trashInGallery(u));
  item.goneUris = uris.filter((_, i) => how[i] === 'deleted'); // no way back: Android 10, iPhone
  item.binUris = uris.filter((_, i) => how[i] === 'trashed');
  noteCopies(item.id, { galleryUris: uris, goneUris: item.goneUris, binUris: item.binUris });
  return !uris.length ? 'none' : how.includes('') ? 'kept' : 'done';
}
async function restoreCopies(item) {
  const { goneUris = [], binUris = [] } = item;
  delete item.goneUris; delete item.binUris;
  if (!isNative || !canTrashInGallery) return;
  const lost = [...goneUris, ...binUris.filter((u) => !untrashInGallery(u))]; // or the phone's bin was emptied
  if (!lost.length) return;
  const only = lost.every((u) => u === item.rawUri), left = copies(item).filter((u) => !lost.includes(u));
  if (lost.includes(item.rawUri)) delete item.rawUri; // bringBack() makes another
  item.galleryUris = left;
  if (only) return;
  item.galleryUri = null;
  await addCopy(item).catch((e) => console.error(e));
}
/** Back into the album, with its copies in the phone's gallery. */
async function bringBack(item) {
  await restoreCopies(item); await backItem(item);
  if (flagOf(item) === 'pick') keepOriginal(item);
}
/** Out of 最近删除. @param {number[]} ids */
export async function restoreItems(ids) {
  for (const { item } of (await binItems()).filter((b) => ids.includes(b.item.id))) await bringBack(item);
}

/**
 * Delete at once, here and in the phone's gallery, and show the next one. 撤销 in the message brings back
 * everything deleted while it was up; after that it is in 最近删除 for 30 days (web/bin.js).
 * @param {{toast:Function, leave:(nextId?:number, from:string)=>Promise<void>, restored:(id:number)=>Promise<void>}} on
 * @returns {(items:object|object[], next?:number, from?:string, putAway?:()=>void, own?:{said:string, leave:()=>Promise<void>, undone:()=>Promise<void>})=>Promise<void>}
 *   own: a page that says, goes on and undoes in its own way (web/keep.js); such a deletion is undone by itself
 */
export function createRemover(on) {
  let list = [], at = 0, kept = false, alone = false;
  sweepItems().catch((e) => console.error(e));
  return async (items, next, from, putAway, own = null) => {
    if (own || alone || performance.now() - at > UNDO_MS) { list = []; kept = false; }
    alone = !!own;
    for (const item of [items].flat()) {
      await dropItem(item.id);
      list.push(item);
      if (await trashCopies(item) === 'kept') kept = true;
    }
    at = performance.now();
    putAway?.();
    if (own) await own.leave(); else await on.leave(next, from);
    const mine = list;
    on.toast(`${own?.said || `已删除${list.length > 1 ? ` ${list.length} 个` : ''}`}${!kept ? '' : canTrashInGallery ? '，手机相册那份没删掉' : '，手机相册那份还在（更新 App 后可一起删）'}`, UNDO_MS, ['撤销', async () => {
      const back = mine.splice(0);
      for (const it of back) await bringBack(it);
      if (own) await own.undone(); else await on.restored(back[back.length - 1].id);
      on.toast('已恢复');
    }]);
  };
}

// Photos from the phone's own gallery or files, added to the album so they can be edited like
// the ones 拍到 took (Lightroom's 添加照片). The file itself is the original (item.raw); nothing
// is changed on the phone, and nothing is written back to the phone's gallery.
import { addItem } from './album.js';
import { canvasBlob, thumbOf } from './files.js';
import { canPickFiles } from './native.js';
import { readExif, keptExif, exifTime } from './core/exif.js';
import { stampExif } from './darkroom.js';

/** Bigger photos are scaled to this long side: the editor works on the whole picture in memory. */
export const IMPORT_LONG = 4096;
const cleanName = (name) => String(name || '').replace(/[\\/:*?"<>|]/g, '_').replace(/\.[^.]*$/, '').slice(0, 60) || 'photo';

/** One picture file → an album item (not stored yet). Throws when the browser cannot read the file. */
export async function itemFromFile(file, created = Date.now()) {
  const bmp = await createImageBitmap(file); // turned the way the photo's own rotation mark says
  const exif = keptExif(readExif(new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer()))); // when it was taken and how; not where
  try {
    const k = Math.min(1, IMPORT_LONG / Math.max(bmp.width, bmp.height)), w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, 0, 0, w, h);
    // a JPEG that fits is kept byte for byte; anything else (PNG, WebP, a very large photo) becomes a JPEG
    const raw = k === 1 && file.type === 'image/jpeg' ? file.slice(0, file.size, 'image/jpeg') : await stampExif(await canvasBlob(c, 'image/jpeg', 0.95), { exif, imported: true });
    if (!raw) throw new Error('could not be written');
    return {
      type: 'photo', created, raw, blob: raw, thumb: await thumbOf(c, w, h), preset: 'natural', mime: 'image/jpeg',
      name: `${cleanName(file.name)}.jpg`, w, h, imported: true, taken: exifTime(exif) || file.lastModified || null, exif,
    };
  } finally { bmp.close?.(); }
}

/**
 * Add picture files to the album, one after another (a phone has little memory).
 * @param {(File|(() => Promise<{file:File, more:object}>))[]} files or how to get one, when its turn comes, with what else its item is to know @param {(done:number, all:number)=>void} [onStep]
 * @returns {Promise<{added:object[], failed:string[]}>} failed = the names of the files that could not be read
 */
export async function importPhotos(files, onStep) {
  const added = [], failed = [], t0 = Date.now();
  running++;
  try {
    for (let i = 0; i < files.length; i++) {
      onStep?.(i + 1, files.length);
      try {
        const { file, more } = typeof files[i] === 'function' ? await files[i]() : { file: files[i] };
        const item = { ...await itemFromFile(file, t0 + i), ...more }; // in the order they were picked
        item.id = await addItem(item);
        added.push(item);
      } catch (e) { console.error(e); failed.push(files[i].name || ''); }
    }
  } finally { running--; }
  return { added, failed };
}
let running = 0;
/** Photos are on their way into the album. */
export const importBusy = () => running > 0;

/** The 添加照片 button of the album page. @param {{toast:(text:string, ms?:number)=>void, done:(added:object[])=>void}} hooks */
export function initImport({ toast, done }) {
  const pick = document.getElementById('a-add'), input = document.getElementById('a-file');
  if (!pick || !input) return;
  let busy = false;
  pick.onclick = () => {
    if (busy) return;
    if (!canPickFiles()) return toast('这一版 App 还不能选照片，更新 App 后再来添加。', 3200);
    input.click();
  };
  input.onchange = async () => {
    const files = [...input.files];
    input.value = '';
    if (!files.length || busy) return;
    busy = true; pick.disabled = true;
    try {
      const { added, failed } = await importPhotos(files, (i, n) => toast(n > 1 ? `正在添加 ${i} / ${n}…` : '正在添加…', 60000));
      toast(added.length
        ? `已添加 ${added.length} 张${failed.length ? `，另有 ${failed.length} 张打不开` : ''}，点开就能修`
        : '这些文件打不开。手机浏览器认 JPG、PNG、WebP，别的格式先转一下。', 3200);
      if (added.length) done(added);
    } finally { busy = false; pick.disabled = false; }
  };
}

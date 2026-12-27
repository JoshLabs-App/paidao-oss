// From the raw picture of a shot to the finished photo: the filter in use, or, when it was changed in
// 调色 (web/tune.js), every slider, curve and LUT that was set. It is the arithmetic of the editor
// (core/lrextra.js), so a photo looks as it did in the viewfinder and stays that way when it is opened.
// The work is done in a worker (web/develop-worker.js), away from the viewfinder; where there is none,
// or it fails, the page does it.
import { VERSION } from './core/index.js';
import { PRESETS } from './core/color.js';
import { profileNamed } from './core/lutprofile.js';
import { buildExif, insertExif } from './core/exif.js';
import { cutOf, photoFits, rectOnPhoto } from './core/drive.js';
import { cutOut, developed } from './cutout.js';
import { lutsReady } from './lutstore.js';
import { canvasBlob, thumbOf } from './files.js';

/** A canvas in memory, not on the graphics card: every pixel of it is read. */
const sheet = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d', { willReadFrequently: true }); return c; };
/**
 * Develop on the page.
 * @param {{preset:string, shot?:object}} item preset: the filter; shot: the edit 调色 made of it, or any edit the worker could do (core/batch.js plainEdit)
 * @param {ImageData} raw the picture without any colour of ours; it is left as it is
 * @returns {Promise<{blob:Blob, thumb:Blob}>} the finished JPEG and its small picture
 */
export async function develop(item, raw) {
  await lutsReady; // the filter may be a LUT, and its table may still be on its way right after the start
  const from = sheet(raw.width, raw.height);
  from.getContext('2d').putImageData(raw, 0, 0);
  const c = developed(from, item, sheet);
  return { blob: await canvasBlob(c, 'image/jpeg', 0.92), thumb: await thumbOf(c, c.width, c.height) };
}

/** Write what is known about a shot (item.exif: when, how exposed, with what, never where) into its JPEG, and the filter's name. */
export async function stampExif(blob, item) {
  if (!item.exif || !blob) return blob;
  try {
    const name = PRESETS[item.preset]?.name, seg = buildExif({ ...item.exif, software: `Paidao ${VERSION}`, comment: name && !item.imported ? `滤镜：${name}` : '' });
    return new Blob([insertExif(new Uint8Array(await blob.arrayBuffer()), seg)], { type: 'image/jpeg' });
  } catch (e) { console.error(e); return blob; }
}

const STARTS_MS = 8000; // the worker says that it is there; one that is still silent then never will be

export class Darkroom {
  constructor() {
    this.no = 0;
    this.jobs = new Map(); // no -> {ok, fail}
    this.looks = new Map(); this.tables = new Set(); // the Lightroom presets and colour tables (LUTs) the worker knows
    this.worker = undefined; // null: none here, or it broke
  }
  start() {
    if (this.worker !== undefined) return !!this.worker;
    this.worker = null;
    if (typeof OffscreenCanvas !== 'function' || !OffscreenCanvas.prototype.convertToBlob) return false;
    try { this.worker = new Worker(new URL('./develop-worker.js', import.meta.url), { type: 'module' }); } catch (e) { console.warn('no worker for the darkroom', e); return false; }
    const silent = setTimeout(() => this.worker?.onerror({ message: 'it did not start' }), STARTS_MS);
    this.worker.onmessage = ({ data: m }) => { clearTimeout(silent); if (m.ready) return; const j = this.jobs.get(m.no); this.jobs.delete(m.no); if (m.error) j?.fail(new Error(m.error)); else j?.ok(m); };
    this.worker.onerror = (e) => { // it could not be loaded, or gave up
      console.warn('the darkroom goes on without its worker', e.message);
      clearTimeout(silent);
      this.worker?.terminate(); this.worker = null;
      const all = [...this.jobs.values()]; this.jobs.clear();
      for (const j of all) j.fail(new Error('worker'));
    };
    return true;
  }
  ask(m, transfer = []) {
    return new Promise((ok, fail) => {
      this.jobs.set(m.no, { ok, fail });
      try { this.worker.postMessage(m, transfer); } catch (e) { this.jobs.delete(m.no); fail(e); }
    });
  }

  /**
   * The original of a photo as a JPEG.
   * @param {HTMLCanvasElement|{still:Blob, rect:object, live:number, digital:number, turn:number, mirror:boolean, least:{w:number, h:number}}} from
   *   the picture itself, or a full-size photo of the camera and what to cut out of it
   * @returns {Promise<{no:number, raw:Blob, w:number, h:number}>} no: for finish()
   */
  async cut(from) {
    const no = ++this.no;
    if (this.start()) {
      try {
        const bmp = from.still ? null : await createImageBitmap(from);
        return await this.ask({ no, cut: bmp ? { bmp } : from }, bmp ? [bmp] : []);
      } catch (e) { if (from.still) throw e; console.warn('done on the page', e); }
    }
    let c = from;
    if (from.still) {
      const b = await createImageBitmap(from.still);
      try {
        if (!photoFits(from.least, { w: b.width, h: b.height })) throw new Error('does not fit');
        c = cutOut(document.createElement('canvas'), b, cutOf(rectOnPhoto(from.rect, from.live, b.width / b.height), b.width, b.height, from));
      } finally { b.close?.(); }
    }
    const raw = await canvasBlob(c, 'image/jpeg', 0.95);
    if (!raw) throw new Error('could not be written');
    return { no, raw, w: c.width, h: c.height };
  }

  /** The finished photo. @param {{raw:Blob, preset:string, shot?:object}} item shot: its edit, see develop() @param {number} [no] of its cut() @returns {Promise<{blob:Blob, thumb:Blob}>} */
  async finish(item, no = ++this.no) {
    await lutsReady;
    if (this.start()) {
      const p = PRESETS[item.preset], profiles = [], m = { no, finish: { raw: item.raw, preset: item.preset, shot: item.shot }, profiles };
      if (p?.lr && this.looks.get(item.preset) !== p) { this.looks.set(item.preset, p); m.look = { name: p.name, ...p.lr }; }
      const look = item.shot ? item.shot.look : p?.lr?.look, table = look && profileNamed(look.name);
      if (table && !this.tables.has(table.id)) { this.tables.add(table.id); profiles.push(table); }
      try {
        const made = await this.ask(m);
        if (!made.blob?.size) throw new Error('empty');
        return { blob: made.blob, thumb: made.thumb };
      } catch (e) { console.warn('done on the page', e); }
    }
    const b = await createImageBitmap(item.raw), c = document.createElement('canvas');
    c.width = b.width; c.height = b.height;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(b, 0, 0); b.close?.();
    const made = await develop(item, g.getImageData(0, 0, c.width, c.height));
    if (!made.blob?.size) throw new Error('could not be written');
    return made;
  }
}

// The darkroom away from the page (web/darkroom.js): a photo of 12 million pixels takes seconds, and the
// viewfinder must not stand still for it. One job after another.
//   page → worker  {no, cut: {bmp: ImageBitmap} | {still: Blob, rect, live, digital, turn, mirror, least}}
//                    the picture from the camera: as it is, or a full-size photo of which `rect` is wanted
//                    (live: the shape of the frame rect belongs to; least: that frame's size, which it must not fall short of)
//                  {no, finish: {raw: Blob, preset, shot}, look, profiles}  its filter, or the edit (`shot`; with a crop it is cropped too); look and profiles: what the worker does not know yet
//   worker → page  {ready: true} once it has started · {no, raw: Blob, w, h} · {no, blob: Blob, thumb: Blob} · {no, error: string}
import { addLook } from './core/color.js';
import { addProfile } from './core/lutprofile.js';
import { cutOf, photoFits, rectOnPhoto } from './core/drive.js';
import { cutOut, developed } from './cutout.js';

let held = null; // {no, canvas}: the original of the last cut, so that it need not be read back from its file
const jpeg = (c, quality) => c.convertToBlob({ type: 'image/jpeg', quality });
/** A canvas in memory, not on the graphics card: every pixel of it is read. */
const sheet = (w, h) => { const c = new OffscreenCanvas(w, h); c.getContext('2d', { willReadFrequently: true }); return c; };

async function cut(no, o) {
  const src = o.bmp || await createImageBitmap(o.still), c = sheet(1, 1), { width: w, height: h } = src;
  try {
    if (o.still && !photoFits(o.least, { w, h })) throw new Error(`${w} × ${h} does not fit`);
    cutOut(c, src, o.still ? cutOf(rectOnPhoto(o.rect, o.live, w / h), w, h, o) : { x: 0, y: 0, w, h, W: w, H: h, turn: 0, mirror: false });
  } finally { src.close(); }
  const raw = await jpeg(c, 0.95);
  held = { no, canvas: c };
  return { raw, w: c.width, h: c.height };
}
async function finish(no, o) {
  let c = held?.no === no ? held.canvas : null;
  held = null;
  if (!c) {
    const b = await createImageBitmap(o.raw);
    c = sheet(b.width, b.height);
    c.getContext('2d').drawImage(b, 0, 0);
    b.close();
  }
  c = developed(c, o, sheet);
  const { width: w, height: h } = c, k = Math.min(1, 360 / Math.max(w, h)), t = sheet(Math.round(w * k), Math.round(h * k)); // as files.js thumbOf
  t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
  return { blob: await jpeg(c, 0.92), thumb: await jpeg(t, 0.8) };
}

let line = Promise.resolve();
onmessage = ({ data: m }) => {
  line = line.then(async () => {
    try {
      for (const p of m.profiles || []) addProfile(p);
      if (m.look) addLook(m.finish.preset, m.look);
      postMessage({ no: m.no, ...(m.cut ? await cut(m.no, m.cut) : await finish(m.no, m.finish)) });
    } catch (e) { postMessage({ no: m.no, error: String(e?.message || e) }); }
  });
};
postMessage({ ready: true });

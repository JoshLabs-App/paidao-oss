// Paints the filter thumbnails away from the page: a Lightroom preset is worked out anew for every
// picture, 45–125 ms each on a phone, which would make the viewfinder stutter (web/filters.js).
//   page → worker  {looks: {id: preset}, edits: {id: what 调色 made of a filter, or null}, profiles: [colour tables they name], gone: [table ids]} · {no, shot: ImageBitmap, mirror} · {want: [ids]}
//   worker → page  {no, id, px: ArrayBuffer (RGBA)}
import { addLook, applyColor } from './core/color.js';
import { addProfile, removeProfile } from './core/lutprofile.js';
import { renderEdit } from './core/lrextra.js';
import { lookStats } from './core/lrstats.js';

const edits = new Map();
let shot = null, no = 0, want = [], busy = false;
const next = () => {
  const id = want.shift();
  if (!id || !shot) { busy = false; return; }
  busy = true;
  const px = new Uint8ClampedArray(shot.data), { width: w, height: h } = shot, edit = edits.get(id);
  try {
    if (edit) renderEdit(px, w, h, edit, { scale: w / 1440, stats: lookStats(px, w, h) }); else applyColor(px, w, h, id);
  } catch { /* a preset the engine cannot draw: plain picture */ }
  postMessage({ no, id, px: px.buffer }, [px.buffer]);
  setTimeout(next); // newer wishes come in between
};
onmessage = ({ data: m }) => {
  for (const id of m.gone || []) removeProfile(id);
  for (const p of m.profiles || []) addProfile(p);
  if (m.looks) for (const [id, p] of Object.entries(m.looks)) addLook(id, p);
  if (m.edits) for (const [id, e] of Object.entries(m.edits)) if (e) edits.set(id, e); else edits.delete(id);
  if (m.shot) {
    const { width: w, height: h } = m.shot, g = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
    if (m.mirror) { g.translate(w, 0); g.scale(-1, 1); }
    g.drawImage(m.shot, 0, 0);
    m.shot.close();
    shot = g.getImageData(0, 0, w, h); no = m.no; want = [];
  }
  if (m.want) { want = m.want; if (!busy) next(); }
};

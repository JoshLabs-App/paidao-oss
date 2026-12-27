// 证件照 on the phone: finds the face, cuts the person out, crops to a size and writes the file.
// The working picture is the part around the head, turned so the eyes are level. The rules are
// core/idphoto.js and core/idspecs.js; the photo is not sent anywhere.
import { readIdFace, crownOf, idCrop, refineAlpha, onlyThisPerson, changeBackground, backgroundNoise, cheekLight, idProblems, printSheet, withDpi } from './core/index.js';
import { createPortraitReader } from './detector.js';
import { canvasBlob } from './files.js';

const FIND = 1280, WORK = 1400; // long side for finding the face; side of the working picture
const AROUND = 3.5, ABOVE = 0.43; // the working picture is this many faces wide and high (no size needs more); the face sits here in its height
const canvasOf = (w, h) => { const c = document.createElement('canvas'); c.width = Math.round(w); c.height = Math.round(h); return c; };
const pen = (c) => { const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; return g; };

let reader = null;
/** Loads the models (about 20 MB the first time). */
const getReader = (progress) => { reader ||= createPortraitReader(progress).catch((e) => { reader = null; throw e; }); return reader; };
const drop = (...all) => { for (const c of all) c.width = c.height = 0; }; // a canvas keeps its memory until it is collected; this gives it back now

/**
 * Everything about a photo that does not depend on the size picked.
 * @param {HTMLCanvasElement|ImageBitmap} src @param {(part:number)=>void} [progress] 0..1 while the models are being fetched
 * @returns {Promise<object|null>} null = no face
 */
export async function readPortrait(src, progress) {
  const r = await getReader(progress), k = Math.min(1, FIND / Math.max(src.width, src.height)), small = canvasOf(src.width * k, src.height * k);
  pen(small).drawImage(src, 0, 0, small.width, small.height);
  const faces = (await r.faces(small)).map((f) => ({ raw: f, face: readIdFace(f, small.width, small.height) })).sort((a, b) => b.face.size - a.face.size);
  drop(small);
  if (!faces.length) return null;
  // the working picture: a square around the head, wide enough for the widest size, eyes level
  const f = faces[0].face, side = f.size / k * AROUND, zoom = Math.min(1, WORK / side), n = Math.round(side * zoom), work = canvasOf(n, n), g = pen(work);
  const cx = f.centre.x / k, cy = f.centre.y / k;
  const turn = (t) => { t.translate(n / 2, n * ABOVE); t.rotate(-f.roll); t.scale(zoom, zoom); t.translate(-cx, -cy); };
  g.save(); turn(g); g.drawImage(src, 0, 0); g.restore();
  // where the working picture shows the photo at all (it can reach past its edges)
  const area = canvasOf(n, n), ag = pen(area);
  ag.save(); turn(ag); ag.fillRect(1, 1, src.width - 2, src.height - 2); ag.restore();
  const inside = new Uint8Array(n * n), seen = ag.getImageData(0, 0, n, n).data, img = g.getImageData(0, 0, n, n);
  for (let i = 0; i < inside.length; i++) inside[i] = seen[i * 4 + 3] >= 250 ? 1 : 0;
  drop(area);
  // The model answers with 256 pixels a side whatever it is shown, so it looks twice: at everything,
  // then at the head alone for the hair. Grey where the photo ends. The second answer fades in from its edges.
  const alpha = new Float32Array(n * n), head = Math.round(n * 0.62), view = canvasOf(512, 512), vg = pen(view);
  await r.person((look) => { for (const [px, py, part] of [[0, 0, n], [Math.round((n - head) / 2), Math.round(n * 0.06), head]]) {
    vg.fillStyle = '#888'; vg.fillRect(0, 0, 512, 512); vg.drawImage(work, px, py, part, part, 0, 0, 512, 512);
    const m = look(view), fade = part < n ? part * 0.12 : 0;
    for (let y = py; y < py + part; y++) for (let x = px; x < px + part; x++) {
      const i = y * n + x;
      if (!inside[i]) continue;
      const u = Math.min(m.w - 1.001, Math.max(0, (x - px + 0.5) / part * m.w - 0.5)), v = Math.min(m.h - 1.001, Math.max(0, (y - py + 0.5) / part * m.h - 0.5));
      const a = u | 0, b = v | 0, fu = u - a, fv = v - b, q = b * m.w + a;
      const one = (m.data[q] * (1 - fu) + m.data[q + 1] * fu) * (1 - fv) + (m.data[q + m.w] * (1 - fu) + m.data[q + m.w + 1] * fu) * fv;
      const t = fade ? Math.min(1, Math.min(x - px, y - py, px + part - 1 - x, py + part - 1 - y) / fade) : 1;
      alpha[i] += (one - alpha[i]) * t;
    }
  } });
  drop(work, view);
  const move = (p) => { const x = (p.x / k - cx) * zoom, y = (p.y / k - cy) * zoom, c = Math.cos(-f.roll), s = Math.sin(-f.roll); return { x: x * c - y * s + n / 2, y: x * s + y * c + n * ABOVE }; };
  const face = { ...f, chin: move(f.chin), top: move(f.top), eyes: move(f.eyes), centre: move(f.centre), size: f.size / k * zoom, width: f.width / k * zoom };
  const sharp = refineAlpha(img.data, alpha, n, n);
  for (let i = 0; i < sharp.length; i++) if (!inside[i]) sharp[i] = 0;
  onlyThisPerson(sharp, n, n, face);
  return { n, zoom, img, alpha: sharp, inside, face, faces: faces.length, crown: crownOf(sharp, n, n, face), light: cheekLight(img.data, n, n, face), noise: backgroundNoise(img.data, sharp, n, n, face), cuts: new Map() };
}

function cutOut(p, colour) { // the working picture with this background; colour null = its own
  const id = colour?.id || 'own';
  if (!p.cuts.has(id)) {
    const c = canvasOf(p.n, p.n), d = new ImageData(new Uint8ClampedArray(p.img.data), p.n, p.n);
    if (colour) changeBackground(d.data, p.alpha, p.n, p.n, colour.rgb);
    pen(c).putImageData(d, 0, 0);
    drop(...p.cuts.values()); p.cuts.clear(); // only the one that is shown
    p.cuts.set(id, c);
  }
  return p.cuts.get(id);
}

/** What the crop runs into: the edges of the photo, and the person where the photo ends. */
function edges(p, crop) {
  const { n, inside, alpha } = p, on = (x, y) => x >= 0 && y >= 0 && x < n && y < n && inside[y * n + x] === 1;
  let outside = false, sides = false;
  const x0 = Math.round(crop.x), x1 = Math.round(crop.x + crop.w) - 1, y0 = Math.round(crop.y), y1 = Math.round(crop.y + crop.h) - 1;
  for (let y = y0; y <= y1; y += 2) for (const [from, step] of [[x0, 1], [x1, -1]]) {
    if (on(from, y)) continue;
    outside = true;
    for (let x = from; x >= x0 && x <= x1; x += step) if (on(x, y)) { for (let d = 0; d < 6; d++) if (on(x + d * step, y) && alpha[y * n + x + d * step] > 0.5) { sides = true; break; } break; }
  }
  for (let x = x0; x <= x1; x += 2) if (!on(x, y0)) outside = true;
  const bottom = !on(Math.round(p.face.centre.x), y1), crown = Math.round(p.crown), top = !on(Math.round(p.face.centre.x), crown - 3);
  return { outside: outside || bottom, cut: { sides, bottom, top } };
}

/** One ID photo. @returns {{canvas, problems:string[]}} */
export function makeIdPhoto(p, spec, colour) {
  const crop = idCrop(spec, p.crown, p.face.chin.y, p.face.centre.x), [w, h] = spec.px, c = canvasOf(w, h), g = pen(c), k = w / crop.w;
  g.fillStyle = colour ? `rgb(${colour.rgb})` : '#fff'; g.fillRect(0, 0, w, h);
  // big steps down are halved first, so nothing flickers
  let src = cutOut(p, colour), f = 1;
  while (k / f < 0.5) { const half = canvasOf(src.width / 2, src.height / 2); pen(half).drawImage(src, 0, 0, half.width, half.height); src = half; f /= 2; }
  g.drawImage(src, -crop.x * k, -crop.y * (h / crop.h), p.n * k, p.n * (h / crop.h));
  const e = edges(p, crop), head = p.face.chin.y - p.crown;
  return { canvas: c, problems: idProblems({ face: p.face, faces: p.faces, light: p.light, noise: p.noise, headPx: head / p.zoom, needPx: spec.head / spec.h * h, keepBackground: !colour, ...e }) };
}

/** The JPEG, as good as the size limit allows, marked with its print resolution. */
export async function idFile(canvas, spec) {
  let blob = null;
  for (const q of [0.96, 0.92, 0.87, 0.8, 0.72, 0.62, 0.5, 0.4]) {
    blob = await canvasBlob(canvas, 'image/jpeg', q);
    if (!spec.kb || blob.size <= spec.kb * 1000) break;
  }
  return new Blob([withDpi(await blob.arrayBuffer(), Math.round(canvas.width / spec.w * 25.4))], { type: 'image/jpeg' });
}

/** A 6-inch sheet full of copies, for a print shop. */
export async function idSheet(canvas, spec) {
  const s = printSheet(spec), c = canvasOf(s.W, s.H), g = pen(c);
  g.fillStyle = '#fff'; g.fillRect(0, 0, s.W, s.H);
  g.strokeStyle = '#c8c8c8'; g.lineWidth = 1;
  for (const r of s.cells) {
    g.save();
    if (s.turned) { g.translate(r.x + r.w, r.y); g.rotate(Math.PI / 2); g.drawImage(canvas, 0, 0, r.h, r.w); } else g.drawImage(canvas, r.x, r.y, r.w, r.h);
    g.restore();
    g.strokeRect(r.x - 0.5, r.y - 0.5, r.w + 1, r.h + 1); // a hairline to cut along
  }
  const blob = await canvasBlob(c, 'image/jpeg', 0.95);
  return { canvas: c, count: s.cells.length, blob: new Blob([withDpi(await blob.arrayBuffer(), 300)], { type: 'image/jpeg' }) };
}

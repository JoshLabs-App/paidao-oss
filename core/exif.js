// 拍到 core — EXIF for saved JPEGs: when the picture was taken, with what, and how.
// A canvas-encoded JPEG has no EXIF at all, so the phone's gallery would sort it by file date
// and show no details. buildExif writes a small block; readExif reads the block the phone's
// camera wrote (full-resolution captures), so its exposure details can be carried over.
// Location is never written.

const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];

function findExif(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let p = 2;
  while (p + 4 <= bytes.length && bytes[p] === 0xff) {
    const marker = bytes[p + 1];
    if (marker === 0xda || marker === 0xd9) break; // start of scan / end of image
    const len = (bytes[p + 2] << 8) | bytes[p + 3];
    if (len < 2) break;
    if (marker === 0xe1 && len >= 8 && bytes[p + 4] === 0x45 && bytes[p + 5] === 0x78 && bytes[p + 6] === 0x69 && bytes[p + 7] === 0x66 && bytes[p + 8] === 0 && bytes[p + 9] === 0) {
      return { start: p, end: p + 2 + len, tiff: p + 10 };
    }
    p += 2 + len;
  }
  return null;
}

/**
 * Read the EXIF details of a JPEG.
 * @param {Uint8Array} bytes
 * @returns {{make?:string, model?:string, lens?:string, software?:string, orientation?:number, date?:string,
 *   offset?:string, exposureTime?:number, fNumber?:number, iso?:number, focalLength?:number,
 *   focalLength35?:number, flash?:boolean, width?:number, height?:number}|null} null = no EXIF
 */
export function readExif(bytes) {
  const at = findExif(bytes);
  if (!at) return null;
  const t = bytes.subarray(at.tiff, at.end);
  if (t.length < 8) return null;
  const le = t[0] === 0x49 && t[1] === 0x49;
  if (!le && !(t[0] === 0x4d && t[1] === 0x4d)) return null;
  const dv = new DataView(t.buffer, t.byteOffset, t.byteLength);
  const u16 = (p) => dv.getUint16(p, le), u32 = (p) => dv.getUint32(p, le);
  const out = {};
  const value = (type, count, p) => {
    const size = (TYPE_SIZE[type] || 0) * count;
    if (!size) return null;
    const at2 = size <= 4 ? p : u32(p);
    if (at2 + size > t.length) return null;
    if (type === 2) { let s = ''; for (let i = 0; i < count && t[at2 + i]; i++) s += String.fromCharCode(t[at2 + i]); return s.trim(); }
    if (type === 3) return u16(at2);
    if (type === 4) return u32(at2);
    if (type === 5) { const d = u32(at2 + 4); return d ? u32(at2) / d : null; }
    if (type === 10) { const d = dv.getInt32(at2 + 4, le); return d ? dv.getInt32(at2, le) / d : null; }
    if (type === 1 || type === 7) return t[at2];
    return null;
  };
  const walk = (ifd, exif) => {
    if (!ifd || ifd + 2 > t.length) return;
    const n = u16(ifd);
    for (let i = 0; i < n; i++) {
      const p = ifd + 2 + i * 12;
      if (p + 12 > t.length) return;
      const tag = u16(p), type = u16(p + 2), count = u32(p + 4), v = value(type, count, p + 8);
      if (v == null) continue;
      if (!exif) {
        if (tag === 0x010f) out.make = v; else if (tag === 0x0110) out.model = v; else if (tag === 0x0112) out.orientation = v;
        else if (tag === 0x0131) out.software = v; else if (tag === 0x0132) out.date ??= v;
        else if (tag === 0x8769) walk(v, true);
      } else if (tag === 0x829a) out.exposureTime = v; else if (tag === 0x829d) out.fNumber = v;
      else if (tag === 0x8827) out.iso = v; else if (tag === 0x9003) out.date = v; else if (tag === 0x9011) out.offset = v;
      else if (tag === 0x920a) out.focalLength = v; else if (tag === 0xa405) out.focalLength35 = v;
      else if (tag === 0x9209) out.flash = !!(v & 1); else if (tag === 0xa434) out.lens = v;
      else if (tag === 0xa002) out.width = v; else if (tag === 0xa003) out.height = v;
    }
  };
  walk(u32(4), false);
  return out;
}

const pad2 = (n) => String(n).padStart(2, '0');
/** "2026:05:01 14:03:22" and "+08:00" for a date in local time. */
export function exifDate(d) {
  const off = -d.getTimezoneOffset(), a = Math.abs(off);
  return {
    date: `${d.getFullYear()}:${pad2(d.getMonth() + 1)}:${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`,
    offset: `${off < 0 ? '-' : '+'}${pad2(Math.floor(a / 60))}:${pad2(a % 60)}`,
  };
}

const ascii = (s) => { const b = new Uint8Array(s.length + 1); for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); b[i] = c < 128 ? c : 63; } return b; };

/**
 * Build an EXIF block (the whole APP1 segment, ready for insertExif).
 * @param {{date?:string, offset?:string, make?:string, model?:string, lens?:string, software?:string,
 *   description?:string, width?:number, height?:number, exposureTime?:number, fNumber?:number, iso?:number,
 *   focalLength?:number, focalLength35?:number, flash?:boolean, comment?:string}} m
 *   date as exifDate gives it; comment may be any text (stored as UTF-16)
 * @returns {Uint8Array}
 */
export function buildExif(m = {}) {
  const ifd0 = [], exif = [];
  const add = (list, tag, type, count, data) => list.push({ tag, type, count, data });
  const str = (list, tag, s) => { if (s) { const b = ascii(String(s).slice(0, 200)); add(list, tag, 2, b.length, b); } };
  const short = (list, tag, v) => { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, v, true); add(list, tag, 3, 1, b); };
  const long = (list, tag, v) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v >>> 0, true); add(list, tag, 4, 1, b); };
  const rational = (list, tag, num, den) => { const b = new Uint8Array(8), dv = new DataView(b.buffer); dv.setUint32(0, Math.round(num) >>> 0, true); dv.setUint32(4, Math.round(den) >>> 0, true); add(list, tag, 5, 1, b); };

  str(ifd0, 0x010e, m.description); str(ifd0, 0x010f, m.make); str(ifd0, 0x0110, m.model);
  short(ifd0, 0x0112, 1);
  str(ifd0, 0x0131, m.software); str(ifd0, 0x0132, m.date);

  if (m.exposureTime > 0) { if (m.exposureTime < 1) rational(exif, 0x829a, 1, 1 / m.exposureTime); else rational(exif, 0x829a, m.exposureTime * 10, 10); }
  if (m.fNumber > 0) rational(exif, 0x829d, m.fNumber * 100, 100);
  if (m.iso > 0) short(exif, 0x8827, Math.min(65535, Math.round(m.iso)));
  add(exif, 0x9000, 7, 4, new Uint8Array([0x30, 0x32, 0x33, 0x32])); // "0232"
  str(exif, 0x9003, m.date); str(exif, 0x9004, m.date);
  str(exif, 0x9010, m.offset); str(exif, 0x9011, m.offset); str(exif, 0x9012, m.offset);
  if (m.flash != null) short(exif, 0x9209, m.flash ? 1 : 0);
  if (m.focalLength > 0) rational(exif, 0x920a, m.focalLength * 100, 100);
  if (m.comment) {
    const s = String(m.comment).slice(0, 400), b = new Uint8Array(8 + s.length * 2);
    b.set([0x55, 0x4e, 0x49, 0x43, 0x4f, 0x44, 0x45, 0]); // "UNICODE\0", then UTF-16 (little-endian like the block)
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); b[8 + i * 2] = c & 255; b[9 + i * 2] = c >> 8; }
    add(exif, 0x9286, 7, b.length, b);
  }
  short(exif, 0xa001, 1); // sRGB
  if (m.width > 0) long(exif, 0xa002, m.width);
  if (m.height > 0) long(exif, 0xa003, m.height);
  if (m.focalLength35 > 0) short(exif, 0xa405, Math.min(65535, Math.round(m.focalLength35)));
  str(exif, 0xa434, m.lens);
  add(ifd0, 0x8769, 4, 1, null); // pointer to the Exif IFD, filled in below

  const sort = (l) => l.sort((a, b) => a.tag - b.tag);
  sort(ifd0); sort(exif);
  const ifdSize = (l) => 2 + l.length * 12 + 4;
  const dataSize = (l) => l.reduce((n, e) => n + (e.data && e.data.length > 4 ? e.data.length + (e.data.length & 1) : 0), 0);
  const ifd0At = 8, ifd0Data = ifd0At + ifdSize(ifd0);
  const exifAt = ifd0Data + dataSize(ifd0), exifData = exifAt + ifdSize(exif);
  const tiffLen = exifData + dataSize(exif);
  const seg = new Uint8Array(4 + 6 + tiffLen), dv = new DataView(seg.buffer);
  seg[0] = 0xff; seg[1] = 0xe1; dv.setUint16(2, 2 + 6 + tiffLen, false);
  seg.set([0x45, 0x78, 0x69, 0x66, 0, 0], 4);
  const T = 10; // start of the TIFF block inside the segment
  seg[T] = 0x49; seg[T + 1] = 0x49; dv.setUint16(T + 2, 42, true); dv.setUint32(T + 4, 8, true);
  const write = (list, at, dataAt) => {
    dv.setUint16(T + at, list.length, true);
    let p = T + at + 2, d = dataAt;
    for (const e of list) {
      dv.setUint16(p, e.tag, true); dv.setUint16(p + 2, e.type, true); dv.setUint32(p + 4, e.count, true);
      if (e.tag === 0x8769) dv.setUint32(p + 8, exifAt, true);
      else if (e.data.length <= 4) seg.set(e.data, p + 8);
      else { dv.setUint32(p + 8, d, true); seg.set(e.data, T + d); d += e.data.length + (e.data.length & 1); }
      p += 12;
    }
    dv.setUint32(p, 0, true); // no next IFD
  };
  write(ifd0, ifd0At, ifd0Data);
  write(exif, exifAt, exifData);
  return seg;
}

/**
 * Put an EXIF block into a JPEG, replacing the one it has (if any).
 * @param {Uint8Array} jpeg
 * @param {Uint8Array} segment from buildExif
 * @returns {Uint8Array} the jpeg unchanged when it is not a JPEG or the block is too big
 */
export function insertExif(jpeg, segment) {
  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || segment.length > 65535 + 2) return jpeg;
  const old = findExif(jpeg);
  const head = jpeg.subarray(0, 2), rest = old ? [jpeg.subarray(2, old.start), jpeg.subarray(old.end)] : [jpeg.subarray(2)];
  const out = new Uint8Array(2 + segment.length + rest.reduce((n, r) => n + r.length, 0));
  out.set(head, 0); out.set(segment, 2);
  let p = 2 + segment.length;
  for (const r of rest) { out.set(r, p); p += r.length; }
  return out;
}

/** What is kept of a photo's EXIF on the album's item: no more than is known, and never where it was taken. */
const KEPT = ['date', 'offset', 'make', 'model', 'lens', 'exposureTime', 'fNumber', 'iso', 'focalLength', 'focalLength35', 'flash'];
export function keptExif(x) {
  const out = {};
  for (const k of KEPT) if (x?.[k] != null && x[k] !== '' && !(typeof x[k] === 'number' && !(x[k] > 0))) out[k] = x[k];
  return out;
}
/** The moment an EXIF date says ("2026:05:01 14:03:22", with or without "+08:00"), in ms; null when it says none. */
export function exifTime({ date, offset } = {}) {
  const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(date || '');
  if (!m || +m[1] < 1900 || !+m[2] || !+m[3]) return null;
  const [y, mo, d, h, mi, se] = m.slice(1).map(Number), o = /^([+-])(\d\d):(\d\d)$/.exec(offset || '');
  if (o) return Date.UTC(y, mo - 1, d, h, mi, se) - (o[1] === '-' ? -1 : 1) * (+o[2] * 60 + +o[3]) * 60000;
  return new Date(y, mo - 1, d, h, mi, se).getTime();
}
/** How a photo was exposed, in a line: "1/250 秒 · ISO 100 · f/1.8"; '' when nothing is known. */
export const exposureLine = (x) => [x?.exposureTime > 0 && `${shutterLabel(x.exposureTime).replace('″', '')} 秒`, x?.iso > 0 && `ISO ${Math.round(x.iso)}`, x?.fNumber > 0 && `f/${+x.fNumber.toFixed(1)}`].filter(Boolean).join(' · ');

/** Shutter time as people write it: 1/250, 0.5″, 2″. */
export function shutterLabel(seconds) {
  if (!(seconds > 0)) return '';
  if (seconds >= 0.4) return `${Math.round(seconds * 10) / 10}″`;
  return `1/${Math.round(1 / seconds)}`;
}

/**
 * Width and height of a picture from its file header, without decoding it (so a 50-megapixel
 * photo can be opened at a size the phone can handle). JPEG sizes are as shown: already
 * swapped when the EXIF orientation turns the picture on its side.
 * @param {Uint8Array} bytes
 * @returns {{w:number, h:number, type:'jpeg'|'png'|'webp'}|null}
 */
export function imageSize(bytes) {
  const b = bytes, n = b.length;
  if (n > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    return { w: dv.getUint32(16), h: dv.getUint32(20), type: 'png' };
  }
  if (n > 30 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    const kind = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (kind === 'VP8X') return { w: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), h: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)), type: 'webp' };
    if (kind === 'VP8 ') return { w: (b[26] | (b[27] << 8)) & 0x3fff, h: (b[28] | (b[29] << 8)) & 0x3fff, type: 'webp' };
    if (kind === 'VP8L') { const v = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24); return { w: (v & 0x3fff) + 1, h: ((v >>> 14) & 0x3fff) + 1, type: 'webp' }; }
    return null;
  }
  if (n < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let p = 2;
  while (p + 9 < n) {
    if (b[p] !== 0xff) return null;
    const m = b[p + 1];
    if (m === 0xff) { p++; continue; } // padding
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { p += 2; continue; }
    const len = (b[p + 2] << 8) | b[p + 3];
    // start of frame (all kinds except the tables that share the range)
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      let h = (b[p + 5] << 8) | b[p + 6], w = (b[p + 7] << 8) | b[p + 8];
      const o = readExif(bytes)?.orientation;
      if (o >= 5 && o <= 8) [w, h] = [h, w];
      return w && h ? { w, h, type: 'jpeg' } : null;
    }
    if (m === 0xda || len < 2) return null; // picture data starts: no frame header found
    p += 2 + len;
  }
  return null;
}

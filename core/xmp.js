// 拍到 core — reading and writing Lightroom / Camera Raw files.
//  · .xmp presets and profiles: an XMP packet whose crs: properties are the develop settings.
//  · A Lightroom *profile* carries its 3D LUT inside the XMP as crs:RGBTable (a fingerprint)
//    plus crs:Table_<fingerprint> (the table: a little-endian binary block, zlib-compressed,
//    then written as text in Adobe's base-85 alphabet). Older profiles use crs:LookTable (a
//    hue / saturation / brightness table) the same way. The layouts follow dng_big_table.cpp
//    (dng_rgb_table, dng_look_table) in the Adobe DNG SDK.
//  · .lrtemplate (the older preset format, a Lua table).
import { unzlib, zlibCompress, md5, bytesToText } from './bytes.js';
import { bakeLut3d, lutSampler } from './lut.js';

const bad = (msg) => { const e = new Error(msg); e.name = 'XmpError'; return e; };

// ---------------------------------------------------------------- a small XML reader

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function unescapeXml(s) {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return ENT[e] ?? m;
  });
}
const isSpace = (c) => c === 32 || c === 9 || c === 10 || c === 13;

/**
 * Parse XML into a tree of {name, attrs, children, text}. Tolerant: comments, processing
 * instructions and doctype are skipped, unclosed elements are closed at the end.
 * @param {string} text
 */
export function parseXml(text) {
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  const n = text.length;
  let i = 0;
  while (i < n) {
    const lt = text.indexOf('<', i);
    const top = stack[stack.length - 1];
    if (lt < 0) { top.text += unescapeXml(text.slice(i)); break; }
    if (lt > i) top.text += unescapeXml(text.slice(i, lt));
    if (text.startsWith('<!--', lt)) { const e = text.indexOf('-->', lt + 4); i = e < 0 ? n : e + 3; continue; }
    if (text.startsWith('<![CDATA[', lt)) { const e = text.indexOf(']]>', lt + 9); top.text += text.slice(lt + 9, e < 0 ? n : e); i = e < 0 ? n : e + 3; continue; }
    if (text.startsWith('<?', lt)) { const e = text.indexOf('?>', lt + 2); i = e < 0 ? n : e + 2; continue; }
    if (text.startsWith('<!', lt)) { const e = text.indexOf('>', lt + 2); i = e < 0 ? n : e + 1; continue; }
    if (text.charCodeAt(lt + 1) === 47) { // </name>
      const e = text.indexOf('>', lt + 2);
      const name = text.slice(lt + 2, e < 0 ? n : e).trim();
      for (let k = stack.length - 1; k > 0; k--) if (stack[k].name === name) { stack.length = k; break; }
      i = e < 0 ? n : e + 1;
      continue;
    }
    // <name attr="value" …> or <name …/>
    let p = lt + 1;
    while (p < n && !isSpace(text.charCodeAt(p)) && text[p] !== '>' && text[p] !== '/') p++;
    const el = { name: text.slice(lt + 1, p), attrs: {}, children: [], text: '' };
    let closed = false;
    for (;;) {
      while (p < n && isSpace(text.charCodeAt(p))) p++;
      if (p >= n) break;
      if (text[p] === '>') { p++; break; }
      if (text[p] === '/') { closed = true; p = text.indexOf('>', p); p = p < 0 ? n : p + 1; break; }
      let q = p;
      while (q < n && text[q] !== '=' && !isSpace(text.charCodeAt(q)) && text[q] !== '>' && text[q] !== '/') q++;
      const key = text.slice(p, q);
      while (q < n && isSpace(text.charCodeAt(q))) q++;
      if (text[q] !== '=') { p = q; if (key) el.attrs[key] = ''; continue; }
      q++;
      while (q < n && isSpace(text.charCodeAt(q))) q++;
      const quote = text[q];
      if (quote !== '"' && quote !== "'") { p = q; continue; }
      const e = text.indexOf(quote, q + 1);
      if (e < 0) { p = n; break; }
      el.attrs[key] = unescapeXml(text.slice(q + 1, e));
      p = e + 1;
    }
    top.children.push(el);
    if (!closed) stack.push(el);
    i = p;
  }
  return root;
}

const local = (name) => { const c = name.indexOf(':'); return c < 0 ? name : name.slice(c + 1); };
const skipAttr = (k) => k.startsWith('xmlns') || k === 'rdf:about' || k === 'rdf:parseType' || k === 'xml:lang' || k === 'rdf:resource';

/** The value of one XMP property element: text, an array (rdf:Seq/Bag/Alt) or a struct. */
function xmpValue(el) {
  const arr = el.children.find((c) => c.name === 'rdf:Seq' || c.name === 'rdf:Bag' || c.name === 'rdf:Alt');
  if (arr) return arr.children.filter((c) => c.name === 'rdf:li').map(xmpValue);
  const desc = el.children.find((c) => c.name === 'rdf:Description');
  if (desc) return xmpStruct(desc);
  const own = Object.keys(el.attrs).filter((k) => !skipAttr(k));
  if (el.attrs['rdf:parseType'] === 'Resource' || own.length || el.children.length) return xmpStruct(el);
  return el.text.trim();
}
function xmpStruct(el) {
  const out = {};
  for (const [k, v] of Object.entries(el.attrs)) if (!skipAttr(k)) out[local(k)] = v;
  for (const c of el.children) if (!c.name.startsWith('rdf:')) out[local(c.name)] = xmpValue(c);
  return out;
}
function findAll(node, name, out = []) {
  for (const c of node.children) { if (c.name === name) out.push(c); else findAll(c, name, out); }
  return out;
}
/** First text of an XMP language alternative (crs:Name …). */
export function altText(v) {
  if (Array.isArray(v)) return altText(v[0]);
  if (v && typeof v === 'object') return '';
  return typeof v === 'string' ? v : '';
}

/**
 * Read an XMP packet (the text of a .xmp file, or a packet cut out of a DNG / JPEG).
 * @param {string} text
 * @returns {{props:Object<string,any>, name:string, group:string}} props = every property of
 *   the top-level descriptions, keyed by its name without the namespace prefix
 */
export function parseXmp(text) {
  const xml = parseXml(text);
  const rdf = findAll(xml, 'rdf:RDF')[0];
  if (!rdf) throw bad('不是 XMP 文件');
  const props = {};
  for (const d of rdf.children) if (d.name === 'rdf:Description') Object.assign(props, xmpStruct(d));
  return { props, name: altText(props.Name).trim(), group: altText(props.Group).trim() };
}

/** Cut the XMP packet out of a binary file (DNG, JPEG, TIFF): null when there is none. */
export function extractXmpPacket(bytes) {
  const find = (needle, from) => {
    const a = needle.charCodeAt(0);
    outer: for (let i = from; i <= bytes.length - needle.length; i++) {
      if (bytes[i] !== a) continue;
      for (let k = 1; k < needle.length; k++) if (bytes[i + k] !== needle.charCodeAt(k)) continue outer;
      return i;
    }
    return -1;
  };
  // the develop settings are in the packet that mentions camera-raw-settings; a file can hold more than one
  let from = 0, first = null;
  for (;;) {
    const s = find('<x:xmpmeta', from);
    if (s < 0) break;
    const e = find('</x:xmpmeta>', s);
    if (e < 0) break;
    const packet = bytesToText(bytes.subarray(s, e + 12));
    if (packet.includes('camera-raw-settings')) return packet;
    first ??= packet;
    from = e + 12;
  }
  return first;
}

// ---------------------------------------------------------------- profile tables (crs:RGBTable)

const B85 = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?`'|()[]{}@%$#";
const B85_DECODE = new Int16Array(128).fill(-1);
for (let i = 0; i < 85; i++) B85_DECODE[B85.charCodeAt(i)] = i;

/** Adobe base-85 text → bytes (5 characters make 4 bytes, least significant first). */
export function decodeBase85(str) {
  const out = new Uint8Array(Math.floor(((str.length + 4) / 5)) * 4);
  let o = 0, phase = 0, value = 0;
  for (let j = 0; j < str.length; j++) {
    const e = str.charCodeAt(j);
    const d = e < 128 ? B85_DECODE[e] : -1;
    if (d < 0) continue;
    phase++;
    if (phase === 1) value = d;
    else if (phase === 2) value += d * 85;
    else if (phase === 3) value += d * 7225;
    else if (phase === 4) value += d * 614125;
    else {
      value += d * 52200625;
      out[o++] = value & 255; out[o++] = (value / 256) & 255; out[o++] = (value / 65536) & 255; out[o++] = (value / 16777216) & 255;
      phase = 0;
    }
  }
  const extra = phase > 1 ? phase - 1 : 0;
  for (let k = 0; k < extra; k++) out[o + k] = (value / 256 ** k) & 255;
  return out.subarray(0, o + extra);
}

/** Bytes → Adobe base-85 text. */
export function encodeBase85(bytes) {
  const n = bytes.length, parts = [];
  let s = '';
  for (let i = 0; i < n; i += 4) {
    const left = n - i;
    let x = bytes[i] + (left > 1 ? bytes[i + 1] * 256 : 0) + (left > 2 ? bytes[i + 2] * 65536 : 0) + (left > 3 ? bytes[i + 3] * 16777216 : 0);
    const chars = Math.min(left, 4) + 1;
    for (let k = 0; k < chars; k++) { const q = Math.floor(x / 85); s += B85[x - q * 85]; x = q; }
    if (s.length > 8000) { parts.push(s); s = ''; }
  }
  parts.push(s);
  return parts.join('');
}

/** The uncompressed binary block of a crs:Table_… value. */
export function decodeBigTable(str) {
  const packed = decodeBase85(str);
  if (packed.length < 5) throw bad('配置文件里的表格数据不完整');
  const size = (packed[0] | (packed[1] << 8) | (packed[2] << 16) | (packed[3] << 24)) >>> 0;
  if (size > 64 * 1024 * 1024) throw bad('配置文件里的表格太大');
  let data;
  try { data = unzlib(packed.subarray(4), { size, max: Math.max(size, 1024) }); } catch (e) { throw bad(`配置文件里的表格解压失败：${e.message}`); }
  if (data.length !== size) throw bad('配置文件里的表格长度不对');
  return data;
}

export const RGB_TABLE_PRIMARIES = ['sRGB', 'Adobe', 'ProPhoto', 'P3', 'Rec2020'];
export const RGB_TABLE_GAMMA = ['linear', 'sRGB', '1.8', '2.2', 'Rec709'];
const MAX_XMP_3D = 32; // kMaxDivisions3D: the largest 3D table Camera Raw reads from XMP

function nopValues(divisions) {
  const v = new Uint16Array(divisions);
  for (let i = 0; i < divisions; i++) v[i] = Math.floor((i * 0xffff + (divisions >> 1)) / (divisions - 1));
  return v;
}

/**
 * Parse the binary block of an RGB table.
 * @param {Uint8Array} bytes
 * @returns {{dimensions:1|3, divisions:number, samples:Uint16Array, primaries:number, gamma:number,
 *   gamut:number, minAmount:number, maxAmount:number}} samples: 3 per entry; a 3D table has red
 *   outermost and blue innermost (the file's order)
 */
export function parseRgbTable(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 16) throw bad('表格数据太短');
  if (dv.getUint32(0, true) !== 1) throw bad('不是 RGB 表格');
  if (dv.getUint32(4, true) !== 1) throw bad('不认识的 RGB 表格版本');
  const dimensions = dv.getUint32(8, true), divisions = dv.getUint32(12, true);
  if (dimensions !== 1 && dimensions !== 3) throw bad('RGB 表格维数不对');
  if (divisions < 2 || divisions > (dimensions === 3 ? 130 : 4096)) throw bad('RGB 表格尺寸不对');
  const entries = dimensions === 3 ? divisions ** 3 : divisions;
  if (bytes.length < 16 + entries * 6 + 28) throw bad('RGB 表格数据不完整');
  const nop = nopValues(divisions);
  const samples = new Uint16Array(entries * 3);
  let p = 16, o = 0;
  if (dimensions === 1) {
    for (let i = 0; i < divisions; i++) for (let c = 0; c < 3; c++, p += 2) samples[o++] = dv.getUint16(p, true) + nop[i];
  } else {
    for (let r = 0; r < divisions; r++) for (let g = 0; g < divisions; g++) for (let b = 0; b < divisions; b++) {
      samples[o++] = dv.getUint16(p, true) + nop[r];
      samples[o++] = dv.getUint16(p + 2, true) + nop[g];
      samples[o++] = dv.getUint16(p + 4, true) + nop[b];
      p += 6;
    }
  }
  const primaries = dv.getUint32(p, true), gamma = dv.getUint32(p + 4, true), gamut = dv.getUint32(p + 8, true);
  const minAmount = dv.getFloat64(p + 12, true), maxAmount = dv.getFloat64(p + 20, true);
  if (primaries >= RGB_TABLE_PRIMARIES.length || gamma >= RGB_TABLE_GAMMA.length || gamut > 1) throw bad('RGB 表格的色彩空间不认识');
  if (!(minAmount >= 0 && minAmount <= 1 && maxAmount >= 1)) throw bad('RGB 表格的强度范围不对');
  return { dimensions, divisions, samples, primaries, gamma, gamut, minAmount, maxAmount };
}

// colour spaces a table can be defined in (dng_rgb_table primaries_enum / gamma_enum)
const D65 = [0.3127, 0.329], D50 = [0.3457, 0.3585];
const SPACES = {
  sRGB: { xy: [[0.64, 0.33], [0.3, 0.6], [0.15, 0.06]], white: D65 },
  Adobe: { xy: [[0.64, 0.33], [0.21, 0.71], [0.15, 0.06]], white: D65 },
  ProPhoto: { xy: [[0.7347, 0.2653], [0.1596, 0.8404], [0.0366, 0.0001]], white: D50 },
  P3: { xy: [[0.68, 0.32], [0.265, 0.69], [0.15, 0.06]], white: D65 },
  Rec2020: { xy: [[0.708, 0.292], [0.17, 0.797], [0.131, 0.046]], white: D65 },
};
const mul = (a, b) => { const o = new Array(9); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]; return o; };
const apply = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
function inv(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
  return [A / det, (c * h - b * i) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, (c * d - a * f) / det, C / det, (b * g - a * h) / det, (a * e - b * d) / det];
}
const xyz = ([x, y]) => [x / y, 1, (1 - x - y) / y];
/** Linear RGB → XYZ for a set of primaries and white point. */
export function rgbToXyzMatrix({ xy, white }) {
  const [r, g, b] = xy.map(xyz), w = xyz(white);
  const m = [r[0], g[0], b[0], r[1], g[1], b[1], r[2], g[2], b[2]];
  const s = apply(inv(m), w);
  return [m[0] * s[0], m[1] * s[1], m[2] * s[2], m[3] * s[0], m[4] * s[1], m[5] * s[2], m[6] * s[0], m[7] * s[1], m[8] * s[2]];
}
const BRADFORD = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296];
function adapt(fromWhite, toWhite) {
  const s = apply(BRADFORD, xyz(fromWhite)), d = apply(BRADFORD, xyz(toWhite));
  return mul(inv(BRADFORD), mul([d[0] / s[0], 0, 0, 0, d[1] / s[1], 0, 0, 0, d[2] / s[2]], BRADFORD));
}
/** Linear RGB in one space → linear RGB in another (through XYZ D50, Bradford adapted). */
export function spaceMatrix(from, to) {
  const a = SPACES[from], b = SPACES[to];
  const toPcs = mul(adapt(a.white, D50), rgbToXyzMatrix(a));
  const fromPcs = inv(mul(adapt(b.white, D50), rgbToXyzMatrix(b)));
  return mul(fromPcs, toPcs);
}
export const srgbToLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export const linearToSrgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
/**
 * Camera Raw's "gamma 1.8" and "gamma 2.2" are power curves that leave the power law close
 * to black: from 0 (where a power curve would be infinitely steep) a short cubic with slope
 * 32 runs up to meet it. Only the darkest tones are affected, but that is where a matte
 * look lifts the blacks.
 */
function powerWithToe(gamma) {
  const g = 1 / gamma, s0 = 32, x1 = 2 * s0 ** (1 / (g - 1)), y1 = x1 ** g, s1 = g * x1 ** (g - 1);
  const toe = (x) => { const b = x / x1, c = 1 - b; return s0 * x1 * b * c * c + (y1 * (2 - b + c) - s1 * x1 * c) * b * b; };
  return {
    enc: (v) => (v <= 0 ? 0 : v <= x1 ? toe(v) : v ** g),
    dec: (y) => {
      if (y >= y1) return y ** gamma;
      if (y <= 0) return 0;
      let lo = 0, hi = x1;
      for (let i = 0; i < 48; i++) { const m = (lo + hi) / 2; if (toe(m) < y) lo = m; else hi = m; }
      return (lo + hi) / 2;
    },
  };
}
const REC709_A = 1.0992968268094429, REC709_B = 0.0180539685108078;
// in the order of the table's gamma field: linear, sRGB, 1.8, 2.2, Rec.2020 (the Rec.709 curve)
const GAMMA = [
  { enc: (v) => v, dec: (v) => v },
  { enc: linearToSrgb, dec: srgbToLinear },
  powerWithToe(1.8),
  powerWithToe(2.2),
  { enc: (v) => (v < REC709_B ? 4.5 * v : REC709_A * v ** 0.45 - (REC709_A - 1)), dec: (v) => (v < 4.5 * REC709_B ? v / 4.5 : ((v + (REC709_A - 1)) / REC709_A) ** (1 / 0.45)) },
];
/** The transfer curves a table can be encoded with ({enc, dec}); exported for tests. */
export const RGB_TABLE_CURVES = GAMMA;
const pin = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * A parsed RGB table as a LUT that takes and gives sRGB-encoded values (what the camera
 * frames are). Tables defined in another space (Adobe RGB, ProPhoto, P3, Rec.2020, other
 * gammas) are converted, so the result looks the way it does in Lightroom on an sRGB picture.
 * @param {ReturnType<typeof parseRgbTable>} t
 * @returns {import('./lut.js').Lut}
 */
export function rgbTableToLut(t) {
  const N = t.divisions, k = 1 / 65535;
  let raw;
  if (t.dimensions === 1) {
    const data = new Float32Array(N * 3);
    for (let i = 0; i < data.length; i++) data[i] = t.samples[i] * k;
    raw = { kind: '1d', size: N, data, min: [0, 0, 0], max: [1, 1, 1] };
  } else {
    const data = new Float32Array(N * N * N * 3);
    let i = 0;
    for (let r = 0; r < N; r++) for (let g = 0; g < N; g++) for (let b = 0; b < N; b++) {
      const o = ((b * N + g) * N + r) * 3;
      data[o] = t.samples[i++] * k; data[o + 1] = t.samples[i++] * k; data[o + 2] = t.samples[i++] * k;
    }
    raw = { kind: '3d', size: N, data, min: [0, 0, 0], max: [1, 1, 1] };
  }
  if (t.primaries === 0 && t.gamma === 1) return raw;
  const name = RGB_TABLE_PRIMARIES[t.primaries];
  const enc = name === 'sRGB' ? null : spaceMatrix('sRGB', name), dec = name === 'sRGB' ? null : spaceMatrix(name, 'sRGB');
  const g = GAMMA[t.gamma], s = lutSampler(raw), v = [0, 0, 0];
  return bakeLut3d(33, (r, gg, b, o) => {
    let c = [srgbToLinear(r), srgbToLinear(gg), srgbToLinear(b)];
    if (enc) c = apply(enc, c);
    s(g.enc(pin(c[0])), g.enc(pin(c[1])), g.enc(pin(c[2])), v);
    c = [g.dec(pin(v[0])), g.dec(pin(v[1])), g.dec(pin(v[2]))];
    if (dec) c = apply(dec, c);
    o[0] = linearToSrgb(pin(c[0])); o[1] = linearToSrgb(pin(c[1])); o[2] = linearToSrgb(pin(c[2]));
  });
}

/**
 * Parse the binary block of a look table: Camera Raw's older kind of profile table, which
 * shifts hue and scales saturation and brightness per (hue, saturation, brightness) cell.
 * @param {Uint8Array} bytes
 * @returns {{hues:number, sats:number, vals:number, deltas:Float32Array, srgbEncoded:boolean,
 *   minAmount:number, maxAmount:number}} deltas: [hue shift in degrees, saturation scale,
 *   brightness scale] per cell, brightness outermost, then hue, then saturation
 */
export function parseLookTable(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 20 || dv.getUint32(0, true) !== 0) throw bad('不是色相/饱和度查找表');
  const version = dv.getUint32(4, true);
  if (version !== 1 && version !== 2) throw bad('不认识的查找表版本');
  const hues = dv.getUint32(8, true), sats = dv.getUint32(12, true), vals = dv.getUint32(16, true);
  if (hues < 1 || hues > 360 || sats < 2 || sats > 256 || vals < 1 || vals > 256 || hues * sats * vals > 1 << 22) throw bad('查找表尺寸不对');
  const count = hues * sats * vals * 3;
  if (bytes.length < 20 + count * 4 + 4) throw bad('查找表数据不完整');
  const deltas = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const v = dv.getFloat32(20 + i * 4, true);
    if (!(Math.abs(v) < 1e6)) throw bad('查找表数据损坏'); // (also false for NaN and infinity)
    deltas[i] = v;
  }
  let p = 20 + count * 4;
  const encoding = dv.getUint32(p, true); p += 4;
  if (encoding > 1) throw bad('不认识的查找表编码');
  let minAmount = 1, maxAmount = 1;
  if (version !== 1 && p + 16 <= bytes.length) { minAmount = dv.getFloat64(p, true); maxAmount = dv.getFloat64(p + 8, true); }
  if (!(minAmount >= 0 && minAmount <= 1 && maxAmount >= 1)) throw bad('查找表的强度范围不对');
  return { hues, sats, vals, deltas, srgbEncoded: encoding === 1, minAmount, maxAmount };
}

/**
 * A look table as a LUT on sRGB-encoded values. Camera Raw applies it in linear ProPhoto RGB
 * (RefBaselineHueSatMap in the DNG SDK); the conversion to and from that space is baked in.
 * @param {ReturnType<typeof parseLookTable>} t
 * @returns {import('./lut.js').Lut}
 */
export function lookTableToLut(t) {
  const { hues, sats, vals, deltas } = t;
  const toPro = spaceMatrix('sRGB', 'ProPhoto'), fromPro = spaceMatrix('ProPhoto', 'sRGB');
  const hScale = hues < 2 ? 0 : hues / 6, sScale = sats - 1, vScale = vals - 1;
  const hueStep = sats * 3, valStep = hues * hueStep;
  const m = [0, 0, 0];
  const cell = (base, hf, sf) => { // blend over hue (base, base+dh) and saturation (+3)
    for (let k = 0; k < 3; k++) m[k] = 0;
    return (o, dh, w) => {
      for (let k = 0; k < 3; k++) {
        m[k] += w * ((1 - sf) * ((1 - hf) * deltas[o + k] + hf * deltas[o + dh + k]) + sf * ((1 - hf) * deltas[o + 3 + k] + hf * deltas[o + dh + 3 + k]));
      }
    };
  };
  return bakeLut3d(33, (r0, g0, b0, out) => {
    const c = apply(toPro, [srgbToLinear(r0), srgbToLinear(g0), srgbToLinear(b0)]);
    const r = Math.max(c[0], 0), g = Math.max(c[1], 0), b = Math.max(c[2], 0);
    const v = Math.max(r, g, b), gap = v - Math.min(r, g, b);
    let h = 0, sa = 0;
    if (gap > 0) {
      if (r === v) { h = (g - b) / gap; if (h < 0) h += 6; } else if (g === v) h = 2 + (b - r) / gap; else h = 4 + (r - g) / gap;
      sa = gap / v;
    }
    const hS = h * hScale, sS = sa * sScale;
    let hi = Math.floor(hS), dh = hueStep;
    const si = Math.min(Math.floor(sS), sats - 2);
    if (hi >= hues - 1) { hi = hues - 1; dh = -hi * hueStep; }
    const hf = hS - hi, sf = sS - si;
    let vEnc = v;
    if (vals < 2) cell(0, hf, sf)(hi * hueStep + si * 3, dh, 1);
    else {
      vEnc = t.srgbEncoded ? linearToSrgb(pin(v)) : v;
      const vS = vEnc * vScale, vi = Math.min(Math.floor(vS), vals - 2), vf = vS - vi;
      const add = cell(0, hf, sf), o = vi * valStep + hi * hueStep + si * 3;
      add(o, dh, 1 - vf); add(o + valStep, dh, vf);
    }
    let h2 = h + m[0] * (6 / 360);
    const s2 = Math.min(sa * m[1], 1);
    let v2 = pin(vEnc * m[2]);
    if (vals >= 2 && t.srgbEncoded) v2 = srgbToLinear(v2);
    let rr = v2, gg = v2, bb = v2;
    if (s2 > 0) {
      h2 = ((h2 % 6) + 6) % 6;
      const i = Math.floor(h2), f = h2 - i, p = v2 * (1 - s2), q = v2 * (1 - s2 * f), u = v2 * (1 - s2 * (1 - f));
      if (i === 0) { rr = v2; gg = u; bb = p; } else if (i === 1) { rr = q; gg = v2; bb = p; } else if (i === 2) { rr = p; gg = v2; bb = u; }
      else if (i === 3) { rr = p; gg = q; bb = v2; } else if (i === 4) { rr = u; gg = p; bb = v2; } else { rr = v2; gg = p; bb = q; }
    }
    const o = apply(fromPro, [rr, gg, bb]);
    out[0] = linearToSrgb(pin(o[0])); out[1] = linearToSrgb(pin(o[1])); out[2] = linearToSrgb(pin(o[2]));
  });
}

/** A LUT laid on at a strength: 0 = no change, 1 = as it is, 2 = twice as far from the untouched colour. */
function lutAt(lut, k) {
  if (k === 1) return lut;
  const s = lutSampler(lut);
  return bakeLut3d(33, (r, g, b, o) => {
    s(r, g, b, o);
    o[0] = pin(r + k * (o[0] - r)); o[1] = pin(g + k * (o[1] - g)); o[2] = pin(b + k * (o[2] - b));
  });
}

/**
 * The LUT of a Lightroom profile or of a preset that carries a profile ("Look"): what the profile does at 数量 100.
 * Its maker may have said that 100 means less or more of a table than the whole (RGBTableAmount, LookTableAmount:
 * 「Amount」 in Camera Raw's New Profile dialog); that is worked in. Null when the packet has no profile table.
 * @param {Object<string,any>} props parseXmp(...).props
 * @returns {{lut:import('./lut.js').Lut, mono:boolean}|null}
 */
export function findProfileLut(props) {
  const look = props.Look && typeof props.Look === 'object' && !Array.isArray(props.Look) ? props.Look : null;
  const lookParams = look?.Parameters && typeof look.Parameters === 'object' ? look.Parameters : null;
  const strength = (t, v) => { // within what the table allows, as Camera Raw does
    const k = v == null || v === '' || !Number.isFinite(+v) ? 1 : +v;
    return Math.min(Math.max(k, Math.min(Math.max(t.minAmount, 0), 1)), Math.max(t.maxAmount, 1));
  };
  for (const src of [props, lookParams]) {
    if (!src) continue;
    const hasRgb = typeof src.RGBTable === 'string' && src.RGBTable.trim(), hasLook = typeof src.LookTable === 'string' && src.LookTable.trim();
    if (!hasRgb && !hasLook) continue;
    const block = (fp) => {
      // Camera Raw names the property after the fingerprint in capitals, whatever case the
      // reference is written in; a file from another tool may differ, so letter case is ignored
      const want = `table_${fp.trim().toLowerCase()}`;
      let text = src[`Table_${fp.trim()}`] ?? props[`Table_${fp.trim()}`];
      for (const from of [src, props]) {
        if (typeof text === 'string' && text) break;
        const key = Object.keys(from).find((k) => k.toLowerCase() === want);
        if (key) text = from[key];
      }
      if (typeof text !== 'string' || !text) throw bad('配置文件引用了一张表格，但文件里没有表格数据');
      return decodeBigTable(text);
    };
    let lut = null;
    if (hasLook) { const t = parseLookTable(block(src.LookTable)); lut = lutAt(lookTableToLut(t), strength(t, src.LookTableAmount)); }
    if (hasRgb) {
      const t = parseRgbTable(block(src.RGBTable)), rgb = lutAt(rgbTableToLut(t), strength(t, src.RGBTableAmount));
      if (lut) { // the look table runs first, then the RGB table
        const a = lutSampler(lut), b = lutSampler(rgb), v = [0, 0, 0];
        lut = bakeLut3d(33, (r, g, bl, o) => { a(r, g, bl, v); b(v[0], v[1], v[2], o); });
      } else lut = rgb;
    }
    return { lut, mono: /^true$/i.test(String(src.ConvertToGrayscale ?? '')) };
  }
  return null;
}

/**
 * Encode a LUT as a Camera Raw RGB table (sRGB primaries, sRGB gamma, 32 divisions).
 * @param {import('./lut.js').Lut} lut
 * @param {{minAmount?:number, maxAmount?:number}} [o]
 * @returns {Promise<{fingerprint:string, text:string, bytes:Uint8Array}>}
 */
export async function encodeRgbTable(lut, o = {}) {
  const N = MAX_XMP_3D;
  let src = lut;
  if (src.kind !== '3d' || src.size !== N || src.min.some((v) => v !== 0) || src.max.some((v) => v !== 1)) {
    // onto a 0..1 grid of 32 points
    const s = lutSampler(lut);
    src = bakeLut3d(N, (r, g, b, out) => s(r, g, b, out));
  }
  const bytes = new Uint8Array(16 + N * N * N * 6 + 28), dv = new DataView(bytes.buffer);
  dv.setUint32(0, 1, true); dv.setUint32(4, 1, true); dv.setUint32(8, 3, true); dv.setUint32(12, N, true);
  const nop = nopValues(N), d = src.data;
  let p = 16;
  for (let r = 0; r < N; r++) for (let g = 0; g < N; g++) for (let b = 0; b < N; b++) {
    const i = ((b * N + g) * N + r) * 3;
    dv.setUint16(p, (Math.round(pin(d[i]) * 65535) - nop[r]) & 0xffff, true);
    dv.setUint16(p + 2, (Math.round(pin(d[i + 1]) * 65535) - nop[g]) & 0xffff, true);
    dv.setUint16(p + 4, (Math.round(pin(d[i + 2]) * 65535) - nop[b]) & 0xffff, true);
    p += 6;
  }
  dv.setUint32(p, 0, true); dv.setUint32(p + 4, 1, true); dv.setUint32(p + 8, 0, true);
  dv.setFloat64(p + 12, o.minAmount ?? 0, true); dv.setFloat64(p + 20, o.maxAmount ?? 2, true);
  const z = await zlibCompress(bytes);
  const packed = new Uint8Array(4 + z.length);
  new DataView(packed.buffer).setUint32(0, bytes.length, true);
  packed.set(z, 4);
  return { fingerprint: md5(bytes), text: encodeBase85(packed), bytes };
}

/** One id per table, name and group (the fingerprint stands for the whole table): a profile file and a preset that carries the same profile name it alike. */
const profileUuid = (fingerprint, name, group, more = '') => md5(new TextEncoder().encode(`${fingerprint}\n${name}\n${group}${more && `\n${more}`}`));

/**
 * A LUT for inside a preset (core/lredit.js toXmp), so that the preset looks the same where the LUT is not installed.
 * @param {{name:string, group?:string, lut:import('./lut.js').Lut}} o
 * @returns {Promise<{fingerprint:string, text:string, uuid:string, group:string}>}
 */
export async function carriedProfile({ name, group = '拍到', lut }) {
  const { fingerprint, text } = await encodeRgbTable(lut);
  return { fingerprint, text, uuid: profileUuid(fingerprint, name, group), group };
}

const escapeXml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * A Lightroom / Camera Raw profile (.xmp) that applies a LUT. Put the file in Lightroom's
 * profile folder (Lightroom Classic: 预设 → 显示 Lightroom Develop 预设 → Settings 文件夹,
 * or 文件 → 导入配置文件和预设).
 * @param {{name:string, group?:string, lut:import('./lut.js').Lut, mono?:boolean, settings?:Object<string,number>, amount?:number}} o
 *   settings: sliders the profile has beside its table; amount: how much of the table 数量 100 is
 * @returns {Promise<string>}
 */
export async function buildProfileXmp({ name, group = '拍到', lut, mono = false, settings = {}, amount = 1 }) {
  const { fingerprint, text } = await carriedProfile({ name, group, lut });
  const more = [...Object.entries(settings), ...(amount === 1 ? [] : [['RGBTableAmount', amount.toFixed(6)]])].map(([k, v]) => `   crs:${k}="${v}"\n`).join('');
  const alt = (tag, v) => `   <crs:${tag}>\n    <rdf:Alt>\n     <rdf:li xml:lang="x-default">${escapeXml(v)}</rdf:li>\n    </rdf:Alt>\n   </crs:${tag}>\n`;
  return `<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Paidao">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
   crs:PresetType="Look"
   crs:Cluster=""
   crs:UUID="${profileUuid(fingerprint, name, group, more)}"
   crs:SupportsAmount="True"
   crs:SupportsColor="True"
   crs:SupportsMonochrome="True"
   crs:SupportsHighDynamicRange="True"
   crs:SupportsNormalDynamicRange="True"
   crs:SupportsSceneReferred="True"
   crs:SupportsOutputReferred="True"
   crs:RequiresRGBTables="False"
   crs:CameraModelRestriction=""
   crs:Copyright=""
   crs:ContactInfo=""
   crs:Version="14.0"
   crs:ProcessVersion="11.0"
   crs:ConvertToGrayscale="${mono ? 'True' : 'False'}"
${more}   crs:RGBTable="${fingerprint}"
   crs:Table_${fingerprint}="${text}"
   crs:HasSettings="True">
${alt('Name', name)}${alt('ShortName', '')}${alt('SortName', '')}${alt('Group', group)}${alt('Description', '')}  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
`;
}

// ---------------------------------------------------------------- .lrtemplate (Lua table)

/**
 * Parse a Lightroom .lrtemplate preset.
 * @param {string} text
 * @returns {{name:string, settings:Object<string,any>}}
 */
export function parseLrtemplate(text) {
  let i = 0;
  const n = text.length;
  const ws = () => {
    for (;;) {
      while (i < n && isSpace(text.charCodeAt(i))) i++;
      if (text.startsWith('--', i)) { const e = text.indexOf('\n', i); i = e < 0 ? n : e + 1; } else break;
    }
  };
  const str = () => {
    const q = text[i++];
    let s = '';
    while (i < n && text[i] !== q) {
      if (text[i] === '\\' && i + 1 < n) { i++; s += { n: '\n', t: '\t', r: '\r' }[text[i]] ?? text[i]; i++; } else s += text[i++];
    }
    i++;
    return s;
  };
  const value = () => {
    ws();
    const c = text[i];
    if (c === '{') return table();
    if (c === '"' || c === "'") return str();
    const m = /^[^\s,}=]+/.exec(text.slice(i, i + 64));
    if (!m) throw bad('不是 .lrtemplate 预设');
    i += m[0].length;
    if (m[0] === 'true') return true;
    if (m[0] === 'false') return false;
    if (m[0] === 'nil') return null;
    const v = Number(m[0]);
    return Number.isFinite(v) ? v : m[0];
  };
  const table = () => {
    i++; // {
    const arr = [], obj = {};
    let keyed = false;
    for (;;) {
      ws();
      if (i >= n) throw bad('.lrtemplate 预设不完整');
      if (text[i] === '}') { i++; break; }
      if (text[i] === ',' || text[i] === ';') { i++; continue; }
      let key = null;
      const save = i;
      if (text[i] === '[') {
        i++; ws();
        key = text[i] === '"' || text[i] === "'" ? str() : String(value());
        ws(); if (text[i] === ']') i++;
        ws();
        if (text[i] === '=') i++; else { i = save; key = null; }
      } else {
        const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i, i + 80));
        if (m) {
          const after = i + m[0].length;
          let j = after;
          while (j < n && isSpace(text.charCodeAt(j))) j++;
          if (text[j] === '=') { key = m[0]; i = j + 1; }
        }
      }
      const v = value();
      if (key != null) { obj[key] = v; keyed = true; } else arr.push(v);
    }
    return keyed ? obj : arr;
  };
  ws();
  const eq = text.indexOf('{', i);
  if (eq < 0) throw bad('不是 .lrtemplate 预设');
  i = eq;
  const root = table();
  const settings = root?.value?.settings;
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw bad('这个 .lrtemplate 里没有修图设置');
  return { name: String(root.title || root.internalName || '').trim(), settings };
}

// 拍到 core — reading .zip packs of looks (LUT / preset collections are usually shipped zipped)
// and writing a plain (stored) .zip for exporting several looks at once.
import { inflateRaw, crc32 } from './bytes.js';

const bad = (msg) => { const e = new Error(msg); e.name = 'ZipError'; return e; };
const u16 = (b, p) => b[p] | (b[p + 1] << 8);
const u32 = (b, p) => (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0;

function decodeName(bytes, utf8) {
  if (!utf8) {
    // no UTF-8 flag: try UTF-8 anyway, then GBK (zips made on Chinese Windows), then Latin-1
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { /* not UTF-8 */ }
    try { return new TextDecoder('gbk', { fatal: true }).decode(bytes); } catch { /* not GBK, or no GBK table */ }
    let s = '';
    for (const c of bytes) s += String.fromCharCode(c);
    return s;
  }
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * List the files of a zip archive.
 * @param {Uint8Array} bytes
 * @returns {{name:string, size:number, offset:number, read:()=>Uint8Array}[] & {encrypted:number, unsupported:number}}
 *   folders and Mac resource forks (__MACOSX, ._name) are left out; so are files that cannot be
 *   read — the list says how many: `encrypted` (password-protected) and `unsupported` (packed
 *   with a method other than deflate). offset: where the file's data is in the archive (two
 *   names can point at the same data).
 */
export function zipEntries(bytes) {
  const n = bytes.length;
  let eocd = -1;
  for (let i = n - 22; i >= Math.max(0, n - 22 - 65535); i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 5 && bytes[i + 3] === 6) { eocd = i; break; }
  }
  if (eocd < 0) throw bad('不是 zip 压缩包');
  const count = u16(bytes, eocd + 10);
  let p = u32(bytes, eocd + 16);
  if (count === 0xffff || p === 0xffffffff) throw bad('这个 zip 太大（zip64），请解压后再导入');
  const out = Object.assign([], { encrypted: 0, unsupported: 0 });
  for (let k = 0; k < count; k++) {
    if (p + 46 > n || u32(bytes, p) !== 0x02014b50) throw bad('zip 目录损坏');
    const flags = u16(bytes, p + 8), method = u16(bytes, p + 10);
    const csize = u32(bytes, p + 20), size = u32(bytes, p + 24);
    const nameLen = u16(bytes, p + 28), extraLen = u16(bytes, p + 30), commentLen = u16(bytes, p + 32);
    const local = u32(bytes, p + 42);
    const name = decodeName(bytes.subarray(p + 46, p + 46 + nameLen), !!(flags & 0x800)).replace(/\\/g, '/');
    p += 46 + nameLen + extraLen + commentLen;
    const base = name.slice(name.lastIndexOf('/') + 1);
    if (!base || name.startsWith('__MACOSX/') || base.startsWith('._')) continue;
    if (flags & 1) { out.encrypted += 1; continue; }
    if (method !== 0 && method !== 8) { out.unsupported += 1; continue; }
    out.push({
      name, size, offset: local,
      read: () => {
        if (local + 30 > n || u32(bytes, local) !== 0x04034b50) throw bad('zip 文件损坏');
        const start = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
        if (start + csize > n) throw bad('zip 文件不完整');
        if (method === 0) return bytes.subarray(start, start + size);
        const { data } = inflateRaw(bytes.subarray(start, start + csize), { size, max: Math.max(size, 1024) });
        if (data.length !== size) throw bad('zip 里的文件解压后长度不对');
        return data;
      },
    });
  }
  return out;
}

/**
 * Pack files into a zip without compressing them (LUT text compresses poorly anyway, and
 * every unzip tool reads it).
 * @param {{name:string, data:Uint8Array}[]} files
 * @param {Date} [date]
 * @returns {Uint8Array}
 */
export function zipStore(files, date = new Date()) {
  const enc = new TextEncoder();
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((Math.max(date.getFullYear(), 1980) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const items = files.map((f) => ({ name: enc.encode(f.name), data: f.data, crc: crc32(f.data) }));
  let total = 22;
  for (const it of items) total += 30 + it.name.length + it.data.length + 46 + it.name.length;
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  let p = 0;
  const head = (it, central, offset) => {
    dv.setUint32(p, central ? 0x02014b50 : 0x04034b50, true); p += 4;
    if (central) { dv.setUint16(p, 20, true); p += 2; }
    dv.setUint16(p, 20, true); dv.setUint16(p + 2, 0x800, true); dv.setUint16(p + 4, 0, true);
    dv.setUint16(p + 6, time, true); dv.setUint16(p + 8, day, true);
    dv.setUint32(p + 10, it.crc, true); dv.setUint32(p + 14, it.data.length, true); dv.setUint32(p + 18, it.data.length, true);
    dv.setUint16(p + 22, it.name.length, true); dv.setUint16(p + 24, 0, true); p += 26;
    if (central) { p += 10; dv.setUint32(p, offset, true); p += 4; } // comment len, disk, attrs = 0
    out.set(it.name, p); p += it.name.length;
  };
  const offsets = [];
  for (const it of items) { offsets.push(p); head(it, false); out.set(it.data, p); p += it.data.length; }
  const dirStart = p;
  items.forEach((it, i) => head(it, true, offsets[i]));
  dv.setUint32(p, 0x06054b50, true);
  dv.setUint16(p + 8, items.length, true); dv.setUint16(p + 10, items.length, true);
  dv.setUint32(p + 12, p - dirStart, true); dv.setUint32(p + 16, dirStart, true);
  return out;
}

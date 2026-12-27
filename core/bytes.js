// 拍到 core — small binary helpers with no dependencies: inflate (zlib / zip), a stored-block
// zlib writer, Adler-32, CRC-32 and MD5. Used to read Lightroom profile tables (zlib inside
// XMP), LUT packs in .zip files, and to write Lightroom profiles.

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

const fail = (msg) => { const e = new Error(msg); e.name = 'InflateError'; return e; };

/** Canonical Huffman table from code lengths: counts per length and symbols in code order. */
function huffman(lengths, n) {
  const count = new Uint16Array(16), symbol = new Uint16Array(n), offs = new Uint16Array(16);
  for (let i = 0; i < n; i++) count[lengths[i]]++;
  count[0] = 0;
  let left = 1;
  for (let len = 1; len < 16; len++) { left = left * 2 - count[len]; if (left < 0) throw fail('压缩数据损坏'); }
  for (let len = 1; len < 15; len++) offs[len + 1] = offs[len] + count[len];
  for (let i = 0; i < n; i++) if (lengths[i]) symbol[offs[lengths[i]]++] = i;
  return { count, symbol };
}

let FIXED = null;
function fixedTables() {
  if (FIXED) return FIXED;
  const l = new Uint8Array(288);
  for (let i = 0; i < 144; i++) l[i] = 8;
  for (let i = 144; i < 256; i++) l[i] = 9;
  for (let i = 256; i < 280; i++) l[i] = 7;
  for (let i = 280; i < 288; i++) l[i] = 8;
  FIXED = { lit: huffman(l, 288), dist: huffman(new Uint8Array(30).fill(5), 30) };
  return FIXED;
}

/**
 * Inflate a raw deflate stream (RFC 1951).
 * @param {Uint8Array} src
 * @param {{start?:number, size?:number, max?:number}} [o] start offset, expected output size
 *   (a hint), and the largest output allowed (default 256 MB)
 * @returns {{data:Uint8Array, end:number}} the bytes, and the offset just past the stream
 */
export function inflateRaw(src, o = {}) {
  const max = o.max ?? 256 * 1024 * 1024;
  let out = new Uint8Array(Math.min(Math.max(o.size || src.length * 3, 1024), max));
  let op = 0, ip = o.start || 0, bitBuf = 0, bitCnt = 0;
  const n = src.length;
  const grow = (need) => {
    if (op + need <= out.length) return;
    if (op + need > max) throw fail('解压后太大');
    const b = new Uint8Array(Math.min(Math.max(out.length * 2, op + need), max));
    b.set(out.subarray(0, op)); out = b;
  };
  const bits = (need) => {
    while (bitCnt < need) {
      if (ip >= n) throw fail('压缩数据不完整');
      bitBuf |= src[ip++] << bitCnt; bitCnt += 8;
    }
    const v = bitBuf & ((1 << need) - 1);
    bitBuf >>>= need; bitCnt -= need;
    return v;
  };
  const decode = (h) => {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len < 16; len++) {
      if (!bitCnt) { if (ip >= n) throw fail('压缩数据不完整'); bitBuf = src[ip++]; bitCnt = 8; }
      code |= bitBuf & 1; bitBuf >>>= 1; bitCnt--;
      const c = h.count[len];
      if (code - c < first) return h.symbol[index + (code - first)];
      index += c; first += c; first <<= 1; code <<= 1;
    }
    throw fail('压缩数据损坏');
  };
  let last = 0;
  while (!last) {
    last = bits(1);
    const type = bits(2);
    if (type === 0) {
      bitBuf = 0; bitCnt = 0;
      if (ip + 4 > n) throw fail('压缩数据不完整');
      const len = src[ip] | (src[ip + 1] << 8), nlen = src[ip + 2] | (src[ip + 3] << 8);
      ip += 4;
      if ((len ^ 0xffff) !== nlen) throw fail('压缩数据损坏');
      if (ip + len > n) throw fail('压缩数据不完整');
      grow(len);
      out.set(src.subarray(ip, ip + len), op);
      op += len; ip += len;
      continue;
    }
    if (type === 3) throw fail('压缩数据损坏');
    let lit, dist;
    if (type === 1) ({ lit, dist } = fixedTables());
    else {
      const nlen = bits(5) + 257, ndist = bits(5) + 1, ncode = bits(4) + 4;
      if (nlen > 286 || ndist > 30) throw fail('压缩数据损坏');
      const lengths = new Uint8Array(320);
      for (let i = 0; i < ncode; i++) lengths[CL_ORDER[i]] = bits(3);
      const cl = huffman(lengths.subarray(0, 19), 19);
      lengths.fill(0);
      let i = 0;
      while (i < nlen + ndist) {
        const sym = decode(cl);
        if (sym < 16) lengths[i++] = sym;
        else {
          let prev = 0, rep;
          if (sym === 16) { if (!i) throw fail('压缩数据损坏'); prev = lengths[i - 1]; rep = 3 + bits(2); }
          else if (sym === 17) rep = 3 + bits(3);
          else rep = 11 + bits(7);
          if (i + rep > nlen + ndist) throw fail('压缩数据损坏');
          while (rep--) lengths[i++] = prev;
        }
      }
      if (!lengths[256]) throw fail('压缩数据损坏');
      lit = huffman(lengths.subarray(0, nlen), nlen);
      dist = huffman(lengths.subarray(nlen, nlen + ndist), ndist);
    }
    for (;;) {
      const sym = decode(lit);
      if (sym < 256) { if (op >= out.length) grow(1); out[op++] = sym; continue; }
      if (sym === 256) break;
      const li = sym - 257;
      if (li >= 29) throw fail('压缩数据损坏');
      const len = LEN_BASE[li] + bits(LEN_EXTRA[li]);
      const di = decode(dist);
      if (di >= 30) throw fail('压缩数据损坏');
      const d = DIST_BASE[di] + bits(DIST_EXTRA[di]);
      if (d > op) throw fail('压缩数据损坏');
      grow(len);
      for (let k = 0; k < len; k++, op++) out[op] = out[op - d];
    }
  }
  return { data: out.subarray(0, op), end: ip };
}

/** Adler-32 checksum (the one at the end of a zlib stream). */
export function adler32(bytes) {
  let a = 1, b = 0;
  for (let i = 0; i < bytes.length;) {
    const end = Math.min(i + 3800, bytes.length);
    for (; i < end; i++) { a += bytes[i]; b += a; }
    a %= 65521; b %= 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/**
 * Decompress a zlib stream (RFC 1950: 2-byte header, deflate data, Adler-32).
 * @param {Uint8Array} src
 * @param {{size?:number, max?:number}} [o]
 */
export function unzlib(src, o = {}) {
  if (src.length < 6 || (src[0] & 15) !== 8 || ((src[0] << 8) | src[1]) % 31) throw fail('不是 zlib 数据');
  if (src[1] & 32) throw fail('不支持带字典的 zlib 数据');
  const { data, end } = inflateRaw(src, { ...o, start: 2 });
  if (end + 4 <= src.length) {
    const want = ((src[end] << 24) | (src[end + 1] << 16) | (src[end + 2] << 8) | src[end + 3]) >>> 0;
    if (want !== adler32(data)) throw fail('zlib 校验不对，数据损坏');
  }
  return data;
}

/** A valid zlib stream that stores the bytes without compressing them. */
export function zlibStored(bytes) {
  const blocks = Math.max(1, Math.ceil(bytes.length / 65535));
  const out = new Uint8Array(2 + bytes.length + blocks * 5 + 4);
  out[0] = 0x78; out[1] = 0x01;
  let p = 2;
  for (let i = 0, b = 0; b < blocks; b++, i += 65535) {
    const len = Math.min(65535, bytes.length - i);
    out[p++] = b === blocks - 1 ? 1 : 0;
    out[p++] = len & 255; out[p++] = len >>> 8; out[p++] = ~len & 255; out[p++] = (~len >>> 8) & 255;
    out.set(bytes.subarray(i, i + len), p);
    p += len;
  }
  const a = adler32(bytes);
  out[p++] = a >>> 24; out[p++] = (a >>> 16) & 255; out[p++] = (a >>> 8) & 255; out[p++] = a & 255;
  return out;
}

/**
 * zlib-compress with the platform's CompressionStream when there is one (browsers, Node 18+),
 * else store uncompressed. Either way the result is a valid zlib stream.
 * @param {Uint8Array} bytes
 * @returns {Promise<Uint8Array>}
 */
export async function zlibCompress(bytes) {
  if (typeof CompressionStream === 'function') {
    try {
      const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    } catch { /* fall through */ }
  }
  return zlibStored(bytes);
}

let CRC = null;
/** CRC-32 (zip, png). */
export function crc32(bytes) {
  if (!CRC) {
    CRC = new Uint32Array(256);
    for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[i] = c >>> 0; }
  }
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const MD5_S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
const MD5_K = new Uint32Array(64);
for (let i = 0; i < 64; i++) MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0;

/**
 * MD5 of some bytes, as 32 upper-case hex digits (Adobe's fingerprint format for profile tables).
 * @param {Uint8Array} bytes
 */
export function md5(bytes) {
  const n = bytes.length, total = (((n + 8) >>> 6) + 1) << 6;
  const m = new Uint8Array(total);
  m.set(bytes); m[n] = 0x80;
  const dv = new DataView(m.buffer);
  dv.setUint32(total - 8, (n << 3) >>> 0, true);
  dv.setUint32(total - 4, Math.floor(n / 536870912), true);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const w = new Uint32Array(16);
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, true);
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      let f, g;
      if (i < 16) { f = (b & c) | (~b & d); g = i; }
      else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) & 15; }
      else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) & 15; }
      else { f = c ^ (b | ~d); g = (7 * i) & 15; }
      const x = (a + f + MD5_K[i] + w[g]) | 0, s = MD5_S[((i >> 4) << 2) | (i & 3)];
      a = d; d = c; c = b;
      b = (b + ((x << s) | (x >>> (32 - s)))) | 0;
    }
    a0 = (a0 + a) | 0; b0 = (b0 + b) | 0; c0 = (c0 + c) | 0; d0 = (d0 + d) | 0;
  }
  const out = new Uint8Array(16), ov = new DataView(out.buffer);
  ov.setUint32(0, a0, true); ov.setUint32(4, b0, true); ov.setUint32(8, c0, true); ov.setUint32(12, d0, true);
  let hex = '';
  for (const v of out) hex += (v < 16 ? '0' : '') + v.toString(16);
  return hex.toUpperCase();
}

const UTF8 = typeof TextDecoder === 'function' ? new TextDecoder('utf-8') : null;
/** Bytes as text: UTF-8 (with or without a byte-order mark), or UTF-16 when it has that mark. */
export function bytesToText(bytes) {
  if (bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))) {
    return new TextDecoder(bytes[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(bytes.subarray(2));
  }
  const s = UTF8.decode(bytes);
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}
export function textToBytes(text) { return new TextEncoder().encode(text); }

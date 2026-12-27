import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { inflateRaw, unzlib, zlibStored, zlibCompress, adler32, crc32, md5, bytesToText, textToBytes } from '../core/bytes.js';
import { zipEntries, zipStore } from '../core/zip.js';

const rnd = (n, seed = 1) => { const b = new Uint8Array(n); let s = seed; for (let i = 0; i < n; i++) { s = (s * 1103515245 + 12345) >>> 0; b[i] = (s >>> 16) & 255; } return b; };
const same = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
const SAMPLES = {
  random: rnd(100000), text: textToBytes('LUT_3D_SIZE 33\n0.000000 0.000000 0.000000\n'.repeat(4000)),
  empty: new Uint8Array(0), zeros: new Uint8Array(300000), one: new Uint8Array([7]),
};

test('inflate reads what zlib writes at every compression level (stored, fixed and dynamic blocks)', () => {
  for (const [name, data] of Object.entries(SAMPLES)) {
    for (const level of [0, 1, 6, 9]) assert.ok(same(unzlib(new Uint8Array(zlib.deflateSync(data, { level }))), data), `${name} level ${level}`);
    assert.ok(same(unzlib(new Uint8Array(zlib.deflateSync(data, { strategy: zlib.constants.Z_FIXED }))), data), `${name} fixed`);
    const raw = new Uint8Array(zlib.deflateRawSync(data));
    const r = inflateRaw(raw);
    assert.ok(same(r.data, data), `${name} raw`);
    assert.equal(r.end, raw.length);
  }
});

test('inflate refuses damaged or oversized data', () => {
  const z = new Uint8Array(zlib.deflateSync(SAMPLES.text));
  assert.throws(() => unzlib(z.subarray(0, z.length - 40)), /不完整|损坏/);
  const flipped = z.slice(); flipped[flipped.length - 1] ^= 1;
  assert.throws(() => unzlib(flipped), /校验/);
  assert.throws(() => unzlib(new Uint8Array([1, 2, 3, 4, 5, 6, 7])), /不是 zlib/);
  assert.throws(() => unzlib(z, { max: 1000 }), /太大/);
});

test('zlib writers give streams that zlib itself reads', async () => {
  for (const [name, data] of Object.entries(SAMPLES)) {
    assert.ok(same(zlib.inflateSync(zlibStored(data)), data), `${name} stored`);
    assert.ok(same(zlib.inflateSync(await zlibCompress(data)), data), `${name} compressed`);
  }
  assert.ok((await zlibCompress(SAMPLES.zeros)).length < 2000);
});

test('checksums match the reference ones', () => {
  for (const [name, data] of Object.entries(SAMPLES)) {
    assert.equal(md5(data), crypto.createHash('md5').update(data).digest('hex').toUpperCase(), name);
    assert.equal(crc32(data), zlib.crc32(data), name);
  }
  for (const n of [55, 56, 57, 63, 64, 65, 119, 120, 121]) assert.equal(md5(rnd(n, n)), crypto.createHash('md5').update(rnd(n, n)).digest('hex').toUpperCase(), `md5 of ${n} bytes`);
  assert.equal(md5(textToBytes('abc')), '900150983CD24FB0D6963F7D28E17F72');
  assert.equal(adler32(textToBytes('Wikipedia')), 0x11e60398);
});

test('text: UTF-8 with or without a mark, UTF-16 with a mark', () => {
  assert.equal(bytesToText(textToBytes('拍到 LUT')), '拍到 LUT');
  assert.equal(bytesToText(new Uint8Array([0xef, 0xbb, 0xbf, 0x41])), 'A');
  assert.equal(bytesToText(new Uint8Array([0xff, 0xfe, 0x41, 0, 0x4d, 0x62])), 'A才');
  assert.equal(bytesToText(new Uint8Array([0xfe, 0xff, 0, 0x41])), 'A');
});

test('zip: reads deflated and stored files, Chinese names, skips folders and Mac leftovers', () => {
  // build a zip by hand with deflated entries (what zip tools write)
  const files = [
    { name: 'looks/胶片 01.cube', data: SAMPLES.text },
    { name: 'looks/', data: new Uint8Array(0) },
    { name: '__MACOSX/looks/._胶片 01.cube', data: new Uint8Array([1, 2]) },
    { name: 'readme.txt', data: textToBytes('hi') },
    { name: 'locked.cube', data: textToBytes('secret'), flags: 0x801 }, // password-protected
    { name: 'odd.cube', data: textToBytes('bzip2'), method: 12 }, // a packing method this reader does not have
  ];
  const parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const stored = f.name.endsWith('.txt') || f.method || f.flags;
    const name = Buffer.from(f.name, 'utf8'), comp = stored ? f.data : zlib.deflateRawSync(f.data), method = f.method ?? (stored ? 0 : 8), flags = f.flags ?? 0x800;
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(flags, 6); h.writeUInt16LE(method, 8);
    h.writeUInt32LE(zlib.crc32(f.data), 14); h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(f.data.length, 22); h.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(flags, 8); c.writeUInt16LE(method, 10);
    c.writeUInt32LE(zlib.crc32(f.data), 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(f.data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42);
    parts.push(h, name, comp); central.push(c, name);
    offset += 30 + name.length + comp.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  const zip = new Uint8Array(Buffer.concat([...parts, dir, end]));
  const entries = zipEntries(zip);
  assert.deepEqual(entries.map((e) => e.name), ['looks/胶片 01.cube', 'readme.txt']);
  assert.ok(same(entries[0].read(), SAMPLES.text));
  assert.equal(bytesToText(entries[1].read()), 'hi');
  // files that cannot be read are counted, so the caller can say why nothing came out
  assert.deepEqual([entries.encrypted, entries.unsupported], [1, 1]);
  assert.equal(entries[0].offset, 0);
  assert.ok(entries[1].offset > entries[0].offset);
  assert.throws(() => zipEntries(new Uint8Array(100)), /不是 zip/);
});

test('zip: what zipStore writes, zipEntries reads back', () => {
  const zip = zipStore([{ name: '我的滤镜/暖金.cube', data: SAMPLES.text }, { name: 'a.xmp', data: textToBytes('<x/>') }], new Date(2026, 0, 2, 3, 4, 6));
  const entries = zipEntries(zip);
  assert.deepEqual(entries.map((e) => e.name), ['我的滤镜/暖金.cube', 'a.xmp']);
  assert.ok(same(entries[0].read(), SAMPLES.text));
  assert.equal(bytesToText(entries[1].read()), '<x/>');
});

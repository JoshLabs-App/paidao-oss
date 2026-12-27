// The data in a photo's file (core/exif.js): written, read back, carried over; never where it was taken.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildExif, readExif, insertExif, exifDate, exifTime, keptExif, exposureLine, shutterLabel, imageSize } from '../core/exif.js';

/** The smallest thing that passes for a JPEG: start, one segment of its own, a frame header (w × h), the picture, end. */
const jpeg = (w = 40, h = 30, ...before) => Uint8Array.from([0xff, 0xd8, ...before, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xda, 0, 3, 0, 9, 9, 9, 0xff, 0xd9]);
const FULL = { date: '2026:05:01 14:03:22', offset: '+08:00', make: 'Maker', model: 'Phone 9', lens: 'Main', exposureTime: 1 / 250, fNumber: 1.8, iso: 100, focalLength: 6.8, focalLength35: 24, flash: true };

test('what is written can be read back', () => {
  const file = insertExif(jpeg(), buildExif({ ...FULL, software: 'Paidao 0.4', comment: '滤镜：josh' })), x = readExif(file);
  for (const [k, v] of Object.entries(FULL)) { if (typeof v === 'number') assert.ok(Math.abs(x[k] - v) < v * 0.01, `${k}: ${x[k]}`); else assert.equal(x[k], v, k); }
  assert.equal(x.software, 'Paidao 0.4'); assert.equal(x.orientation, 1);
  assert.deepEqual(imageSize(file), { w: 40, h: 30, type: 'jpeg' });
  // the picture itself is byte for byte what it was
  const plain = jpeg(); assert.deepEqual(file.slice(file.length - (plain.length - 2)), plain.slice(2));
  const utf16 = [...'滤镜：josh'].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8]);
  assert.ok(Buffer.from(file).includes(Buffer.from(utf16)), 'the comment holds Chinese');
});
test('long exposures, and nothing but the date', () => {
  assert.ok(Math.abs(readExif(insertExif(jpeg(), buildExif({ exposureTime: 2.5 }))).exposureTime - 2.5) < 0.01);
  const bare = readExif(insertExif(jpeg(), buildExif({ date: FULL.date })));
  assert.equal(bare.date, FULL.date);
  for (const k of ['exposureTime', 'iso', 'fNumber', 'focalLength', 'focalLength35', 'model', 'flash']) assert.ok(!(k in bare), k);
});
test('a second block replaces the first; what is no JPEG stays what it is', () => {
  const once = insertExif(jpeg(), buildExif({ model: 'A' })), twice = insertExif(once, buildExif({ model: 'B' }));
  assert.equal(readExif(twice).model, 'B'); assert.equal(twice.length, once.length);
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  assert.equal(insertExif(png, buildExif({})), png);
  assert.equal(readExif(jpeg()), null); assert.equal(readExif(png), null); assert.equal(readExif(new Uint8Array(3)), null);
});
test('damaged blocks are survived', () => {
  const good = insertExif(jpeg(), buildExif(FULL));
  for (let cut = 0; cut < 200; cut += 7) assert.doesNotThrow(() => readExif(good.slice(0, cut)));
  for (let i = 0; i < 400; i++) { const bad = good.slice(); bad[12 + (i * 37) % 220] = (i * 91) & 255; assert.doesNotThrow(() => readExif(bad)); }
});

test('what is kept of a photo\'s data: only what is known, and never a place', () => {
  const kept = keptExif({ ...FULL, width: 4000, orientation: 6, gps: [1, 2], software: 'x', iso: 0, make: '', flash: false });
  assert.deepEqual(Object.keys(kept).sort(), ['date', 'exposureTime', 'fNumber', 'flash', 'focalLength', 'focalLength35', 'lens', 'model', 'offset'].sort());
  assert.equal(kept.flash, false);
  assert.deepEqual(keptExif(null), {}); assert.deepEqual(keptExif({ exposureTime: NaN, focalLength35: null }), {});
  // a block with a place in it (GPS directory, tag 0x8825): the reader does not hand it out
  const seg = buildExif(FULL); assert.ok(!Buffer.from(seg).includes(Buffer.from([0x25, 0x88])), 'none is written either');
});
test('times', () => {
  const d = new Date(2026, 4, 1, 14, 3, 22), e = exifDate(d);
  assert.equal(e.date, FULL.date); assert.match(e.offset, /^[+-]\d\d:\d\d$/);
  assert.equal(exifTime(e), d.getTime(), 'there and back');
  assert.equal(exifTime({ date: FULL.date }), d.getTime(), 'without a zone: the phone\'s own');
  assert.equal(exifTime({ date: FULL.date, offset: '+08:00' }), Date.UTC(2026, 4, 1, 6, 3, 22));
  assert.equal(exifTime({ date: FULL.date, offset: '-03:30' }), Date.UTC(2026, 4, 1, 17, 33, 22));
  for (const bad of ['', '0000:00:00 00:00:00', 'yesterday', '2026-05-01']) assert.equal(exifTime({ date: bad }), null, bad);
  assert.equal(exifTime(), null);
});
test('how a photo was exposed, in words', () => {
  assert.equal(exposureLine(FULL), '1/250 秒 · ISO 100 · f/1.8');
  assert.equal(exposureLine({ exposureTime: 2 }), '2 秒');
  assert.equal(exposureLine({ iso: 50 }), 'ISO 50'); assert.equal(exposureLine({}), ''); assert.equal(exposureLine(undefined), '');
  assert.equal(shutterLabel(1 / 8000), '1/8000'); assert.equal(shutterLabel(0.5), '0.5″');
});

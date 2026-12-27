// Recordings whose header does not say how long they are (core/mp4fix.js): what is put right, and what is left alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixTrackLengths, mp4WithLengths, pieceTracks, turnTracks } from '../core/mp4fix.js';

// ---- a very small MP4, box by box ----
const u32 = (v) => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const u64 = (v) => [...u32(Math.floor(v / 2 ** 32)), ...u32(v % 2 ** 32)];
const box = (type, ...parts) => { const body = parts.flat(); return [...u32(body.length + 8), ...[...type].map((c) => c.charCodeAt(0)), ...body]; };
const zeros = (n) => new Array(n).fill(0);
/** mvhd / mdhd: version, [created, modified], time scale, length. */
const clock = (type, wide, scale, len) => box(type, [wide ? 1 : 0, 0, 0, 0], zeros(wide ? 16 : 8), u32(scale), wide ? u64(len) : u32(len), zeros(8));
/** tkhd: version, [created, modified], track id, reserved, length. */
const tkhd = (wide, id, len) => box('tkhd', [wide ? 1 : 0, 0, 0, 3], zeros(wide ? 16 : 8), u32(id), zeros(4), wide ? u64(len) : u32(len), zeros(60));
const trak = (wide, id, len, scale, mediaLen) => box('trak', tkhd(wide, id, len), box('mdia', clock('mdhd', wide, scale, mediaLen), box('hdlr', zeros(24))));
const moov = (movieLen, ...traks) => box('moov', clock('mvhd', true, 1000, movieLen), ...traks, box('mvex', box('trex', zeros(24))));
/** A piece of the file: its part of one track. `lens`: each sample's length, or a number of samples that do not say theirs. */
const traf = (id, base, lens, { each = null, wide = true } = {}) => box('traf',
  box('tfhd', [0, 2, 0, each == null ? 0x20 : 0x28], u32(id), each == null ? [] : u32(each), u32(0x1010000)), // default-base-is-moof, default flags (and the samples' length)
  base == null ? [] : box('tfdt', [wide ? 1 : 0, 0, 0, 0], wide ? u64(base) : u32(base)),
  Array.isArray(lens) ? box('trun', [0, 0, 3, 5], u32(lens.length), u32(0), u32(0), lens.flatMap((d) => [...u32(d), ...u32(500)])) // data offset, first sample's flags; each sample: length, size
    : box('trun', [0, 0, 2, 1], u32(lens), u32(0), zeros(4 * lens)));
const moof = (...trafs) => box('moof', box('mfhd', zeros(8)), ...trafs);
/** The lengths the header says, in seconds: the movie, then each track as [its head, its media]. */
function said(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset), at = (name) => { const out = []; for (let p = 0; p + 8 < bytes.length; p++) if (String.fromCharCode(...bytes.slice(p + 4, p + 8)) === name) out.push(p + 8); return out; };
  const len = (p, wide, skip) => { const q = p + (wide ? 20 : 12) + skip; return wide ? Number(dv.getBigUint64(q)) : dv.getUint32(q); };
  const movie = len(at('mvhd')[0], bytes[at('mvhd')[0]] === 1, 4) / 1000;
  const heads = at('tkhd').map((p) => len(p, bytes[p] === 1, 8) / 1000);
  return [movie, ...mediaSeconds(bytes).map((m, i) => [heads[i], +m.toFixed(4)])];
}
/** The length a track's mdhd says, in seconds (the tracks in the order they stand in the file). */
function mediaSeconds(bytes) {
  const out = [];
  for (let p = 0; p + 8 < bytes.length; p++) {
    if (String.fromCharCode(...bytes.slice(p + 4, p + 8)) !== 'mdhd') continue;
    const dv = new DataView(bytes.buffer, bytes.byteOffset + p + 8), wide = dv.getUint8(0) === 1;
    out.push(wide ? Number(dv.getBigUint64(24)) / dv.getUint32(20) : dv.getUint32(16) / dv.getUint32(12));
  }
  return out;
}
// what Chrome writes for a clip of 3.217 s: the tracks' lengths in milliseconds, whatever the track's time scale is
const asChrome = () => Uint8Array.from(moov(3217, trak(true, 1, 3217, 30000, 3217), trak(true, 2, 3078, 48000, 3078)));

test('a recording\'s tracks say how long they are, in their own time scale', () => {
  const m = asChrome();
  assert.deepEqual(mediaSeconds(m).map((s) => +s.toFixed(3)), [0.107, 0.064]); // what a phone's gallery reads: 0.1 s
  assert.equal(fixTrackLengths(m), 2);
  assert.deepEqual(mediaSeconds(m).map((s) => +s.toFixed(3)), [3.217, 3.078]);
  assert.equal(fixTrackLengths(m), 0); // right now: nothing more to do
});

test('the older layout of the boxes (32-bit times) is put right too', () => {
  const m = Uint8Array.from(moov(5000, trak(false, 1, 5000, 90000, 5000)));
  assert.equal(fixTrackLengths(m), 1);
  assert.deepEqual(mediaSeconds(m), [5]);
});

test('a file that is right, or says nothing, is left alone', () => {
  const right = Uint8Array.from(moov(3217, trak(true, 1, 3217, 30000, 96510), trak(true, 2, 3078, 1000, 3078)));
  const before = [...right];
  assert.equal(fixTrackLengths(right), 0);
  assert.deepEqual([...right], before);
  // a little off is not a mistake (the sound of a recording starts a moment late)
  assert.equal(fixTrackLengths(Uint8Array.from(moov(3217, trak(true, 1, 3217, 48000, 48000 * 3.19)))), 0);
  // no length written yet (a file that is still being recorded), and "not known"
  assert.equal(fixTrackLengths(Uint8Array.from(moov(0, trak(true, 1, 0, 30000, 0)))), 0);
  assert.equal(fixTrackLengths(Uint8Array.from(moov(0, trak(false, 1, 0xffffffff, 30000, 0)))), 0);
  // not an MP4 at all, or cut off in the middle
  assert.equal(fixTrackLengths(new Uint8Array(64)), 0);
  assert.equal(fixTrackLengths(asChrome().slice(0, 150)), 0);
});

test('a whole file: only the two numbers change, wherever the moov box stands', async () => {
  const ftyp = box('ftyp', [...'isom'].map((c) => c.charCodeAt(0)), zeros(8)), piece = [...box('moof', zeros(40)), ...box('mdat', zeros(300))];
  for (const order of ['moov first', 'moov last']) {
    const parts = order === 'moov first' ? [ftyp, [...asChrome()], piece] : [ftyp, box('mdat', zeros(300)), [...asChrome()]];
    const file = new Blob([Uint8Array.from(parts.flat())], { type: 'video/mp4' });
    const out = await mp4WithLengths(file), a = new Uint8Array(await file.arrayBuffer()), b = new Uint8Array(await out.arrayBuffer());
    assert.notEqual(out, file, order);
    assert.equal(out.type, 'video/mp4');
    assert.equal(b.length, a.length);
    assert.deepEqual(mediaSeconds(b).map((s) => +s.toFixed(3)), [3.217, 3.078], order);
    const changed = []; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) changed.push(i);
    assert.ok(changed.length > 0 && changed.length <= 16, `${order}: ${changed.length} bytes changed`);
    assert.equal(await mp4WithLengths(out), out); // nothing to do the second time: the same blob comes back
  }
});

test('anything else comes back as it is', async () => {
  for (const bytes of [[], zeros(7), zeros(200), box('ftyp', zeros(8)), [...box('ftyp', zeros(8)), ...moof(traf(1, 0, [1000, 1000]))], [...box('ftyp', zeros(8)), ...[...asChrome()].slice(0, 200)]]) {
    const file = new Blob([Uint8Array.from(bytes)], { type: 'video/mp4' });
    assert.equal(await mp4WithLengths(file), file);
  }
});

// ---- a recording in pieces: the header knows the first piece only ----
test('what a piece holds of each track', () => {
  const piece = Uint8Array.from(moof(traf(1, 101799, [1001, 1001, 998]), traf(2, 5000, 4, { each: 960, wide: false }), traf(3, null, 7)));
  assert.deepEqual(pieceTracks(piece), [
    { id: 1, base: 101799, ticks: 3000, bare: 0 }, // each sample says how long it is
    { id: 2, base: 5000, ticks: 3840, bare: 0 }, // the piece says it once for all of them
    { id: 3, base: null, ticks: 0, bare: 7 }, // left to the header; and the piece does not say where it begins
  ]);
  assert.deepEqual(pieceTracks(new Uint8Array(40)), []);
  assert.deepEqual(pieceTracks(piece.slice(0, 60)), []); // cut off
});

test('a recording in pieces is as long as all of them together', async () => {
  // as the phone wrote it (Pixel XL, 6 s, no sound): two pieces, the header says 3.393 s (and the movie: nothing)
  const first = new Array(101).fill(1008), second = new Array(77).fill(1002); // 101 808 ticks, then 77 154
  const head = moov(0, trak(true, 1, 3393, 30000, 3393)), mdat = box('mdat', zeros(200));
  const file = new Blob([Uint8Array.from([...box('ftyp', zeros(8)), ...head, ...moof(traf(1, 0, first)), ...mdat, ...moof(traf(1, 101808, second)), ...mdat])], { type: 'video/mp4' });
  const out = await mp4WithLengths(file), a = new Uint8Array(await file.arrayBuffer()), b = new Uint8Array(await out.arrayBuffer());
  assert.deepEqual(said(a), [0, [3.393, 0.1131]]); // what the phone's gallery showed: 0.1 s
  assert.deepEqual(said(b), [5.965, [5.965, 5.9654]]); // (101 808 + 77 154) / 30 000
  assert.equal(b.length, a.length);
  let changed = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) changed++;
  assert.ok(changed <= 24, `${changed} bytes changed`);
  assert.equal(await mp4WithLengths(out), out); // right now: the same blob comes back
});

test('picture and sound each get their own length; samples without one take the header\'s', async () => {
  const withUsual = (bytes) => { // the header's trex for track 2 says: 960 ticks a sample
    const b = Uint8Array.from(bytes), dv = new DataView(b.buffer);
    for (let p = 0; p + 8 < b.length; p++) if (String.fromCharCode(...b.slice(p + 4, p + 8)) === 'trex') { dv.setUint32(p + 12, 2); dv.setUint32(p + 20, 960); }
    return [...b];
  };
  const head = withUsual(moov(1000, trak(true, 1, 1000, 30000, 1000), trak(false, 2, 1000, 48000, 1000)));
  const file = new Blob([Uint8Array.from([...box('ftyp', zeros(8)), ...head,
    ...moof(traf(1, 0, [30000]), traf(2, 0, 50)), // 1 s of picture; 50 samples of sound = 1 s
    ...moof(traf(1, 30000, [15000]), traf(2, null, 20))])], { type: 'video/mp4' }); // 0.5 s more; 0.4 s more, right after the last
  const b = new Uint8Array(await (await mp4WithLengths(file)).arrayBuffer());
  assert.deepEqual(said(b), [1.5, [1.5, 1.5], [1.4, 1.4]]);
});

// ---- a video taken sideways ----
/** A track head as it is in a file: layer, volume and such, the matrix (as it is, nothing turned), width, height. */
const wholeHead = (wide, id, w, h) => box('tkhd', [wide ? 1 : 0, 0, 0, 3], zeros(wide ? 16 : 8), u32(id), zeros(4), wide ? u64(3000) : u32(3000), zeros(16),
  [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].flatMap(u32), u32(w * 65536), u32(h * 65536));
const wholeTrak = (wide, id, w, h) => box('trak', wholeHead(wide, id, w, h), box('mdia', clock('mdhd', wide, 1000, 3000), box('hdlr', zeros(24))));
/** Where the header puts the corners of a track's picture: [left, top, right, bottom] of the first corner and the opposite one. */
function shown(bytes, nth = 0) {
  const heads = []; for (let p = 0; p + 8 < bytes.length; p++) if (String.fromCharCode(...bytes.slice(p + 4, p + 8)) === 'tkhd') heads.push(p + 8);
  const dv = new DataView(bytes.buffer), at = heads[nth] + (bytes[heads[nth]] === 1 ? 52 : 40), n = (i) => dv.getInt32(at + i * 4) / 65536, w = dv.getUint32(at + 36) / 65536, h = dv.getUint32(at + 40) / 65536;
  const to = (x, y) => [n(0) * x + n(3) * y + n(6), n(1) * x + n(4) * y + n(7)].map((v) => v + 0);
  return { first: to(0, 0), across: to(w, 0), last: to(w, h) };
}
test('a video taken sideways says how it is to be turned, in both layouts of the boxes; sound tracks are left alone', () => {
  for (const wide of [true, false]) {
    const m = Uint8Array.from(moov(3000, wholeTrak(wide, 1, 720, 1280), wholeTrak(wide, 2, 0, 0))), sound = shown(m, 1);
    assert.ok(turnTracks(m, 90));
    // clockwise: the upper left corner is shown at the upper right of a picture 1280 wide and 720 high
    assert.deepEqual(shown(m), { first: [1280, 0], across: [1280, 720], last: [0, 720] });
    assert.deepEqual(shown(m, 1), sound);
    assert.ok(turnTracks(m, 270));
    assert.deepEqual(shown(m), { first: [0, 720], across: [0, 0], last: [1280, 0] });
  }
  const none = Uint8Array.from(moov(3000, wholeTrak(true, 1, 0, 0)));
  assert.ok(!turnTracks(none, 90), 'only sound: nothing to turn');
  const m = Uint8Array.from(moov(3000, wholeTrak(true, 1, 720, 1280))), was = m.slice();
  assert.ok(!turnTracks(m, 0) && !turnTracks(m, 180)); assert.deepEqual(m, was);
});
test('the turn goes into the file of a recording whose lengths are right already', async () => {
  const head = Uint8Array.from([...box('ftyp', zeros(8)), ...moov(3000, wholeTrak(true, 1, 720, 1280))]), file = new Blob([head, new Uint8Array(500)], { type: 'video/mp4' });
  assert.equal(await mp4WithLengths(file), file, 'held upright: the file as it is');
  const turned = await mp4WithLengths(file, 90);
  assert.equal(turned.size, file.size); assert.equal(turned.type, 'video/mp4');
  assert.deepEqual(shown(new Uint8Array(await turned.arrayBuffer())).first, [1280, 0]);
});

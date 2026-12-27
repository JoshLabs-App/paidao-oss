// A recording made by the browser (MediaRecorder writing MP4) does not say how long it is. The file
// comes in pieces (moof boxes), and the header (moov) is written with the first of them: it knows
// only how long that first piece is, about three seconds, and Chrome writes even that in the wrong
// unit (milliseconds, where the track's own time scale is wanted). Browsers and ffmpeg add the
// pieces up and never notice; a phone's gallery reads the header: Android listed such videos as
// 0.1 s long. This adds the pieces up and writes the lengths into the header, in place. Nothing
// else in the file changes, and a file that is right already is left alone. A video taken with the
// phone on its side also gets its turn written there.

const u32 = (b, p) => ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
const u64 = (b, p) => u32(b, p) * 2 ** 32 + u32(b, p + 4);
const put32 = (b, p, v) => { b[p] = v >>> 24; b[p + 1] = (v >>> 16) & 255; b[p + 2] = (v >>> 8) & 255; b[p + 3] = v & 255; };
const put64 = (b, p, v) => { put32(b, p, Math.floor(v / 2 ** 32)); put32(b, p + 4, v % 2 ** 32); };
const nameAt = (b, p) => String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
const BIG = 1 << 20; // a header or a piece's index larger than this is not one of ours: leave the file alone
const MOST = 20000; // boxes looked at (a recording of hours)

/** The boxes in b[from, to): {type, at: where its content begins, end}. Stops at one that does not fit. */
function* boxes(b, from, to) {
  for (let p = from; p + 8 <= to;) {
    let size = u32(b, p), head = 8;
    if (size === 1) { if (p + 16 > to) return; size = u64(b, p + 8); head = 16; } else if (size === 0) size = to - p;
    if (size < head || p + size > to) return;
    yield { type: nameAt(b, p), at: p + head, end: p + size };
    p += size;
  }
}
const find = (b, box, name) => { for (const x of boxes(b, box.at, box.end)) if (x.type === name) return x; return null; };
/** A length field, 32 or 64 bits wide. */
const field = (b, at, wide) => ({ at, wide, value: wide ? u64(b, at) : u32(b, at) });
/** Write a length. → true when it changed (false too when it does not fit the field) */
function put(b, f, v) {
  if (!(v >= 0) || v === f.value || (!f.wide && v > 0xffffffff)) return false;
  if (f.wide) put64(b, f.at, v); else put32(b, f.at, v);
  f.value = v;
  return true;
}
/** The time scale and the length in a mvhd or mdhd box (version 0 or 1). */
function clock(b, box) {
  const wide = b[box.at] === 1, at = box.at + (wide ? 20 : 12);
  return { scale: u32(b, at), len: field(b, at + 4, wide) };
}
/** The track's number and its length (in the movie's time scale) in a tkhd box. */
function trackHead(b, box) {
  const wide = b[box.at] === 1;
  return { id: u32(b, box.at + (wide ? 20 : 12)), len: field(b, box.at + (wide ? 28 : 20), wide) };
}

/**
 * What one piece of the file (a moof box, with its header) holds of each track.
 * @returns {{id:number, base:number|null, ticks:number, bare:number}[]} base = where it begins, ticks = how
 *   long its samples are (both in the track's time scale), bare = samples that leave their length to the header
 */
export function pieceTracks(moof) {
  const out = [], top = find(moof, { at: 0, end: moof.length }, 'moof');
  if (!top) return out;
  for (const traf of boxes(moof, top.at, top.end)) {
    if (traf.type !== 'traf') continue;
    const tfhd = find(moof, traf, 'tfhd'), tfdt = find(moof, traf, 'tfdt');
    if (!tfhd || tfhd.end - tfhd.at < 8) continue;
    const flags = u32(moof, tfhd.at) & 0xffffff;
    let p = tfhd.at + 8;
    if (flags & 1) p += 8; // where its data begins
    if (flags & 2) p += 4; // which description
    const each = flags & 8 && p + 4 <= tfhd.end ? u32(moof, p) : null; // every sample's length, when they are all the same
    const t = { id: u32(moof, tfhd.at + 4), base: tfdt ? (moof[tfdt.at] === 1 ? u64(moof, tfdt.at + 4) : u32(moof, tfdt.at + 4)) : null, ticks: 0, bare: 0 };
    for (const trun of boxes(moof, traf.at, traf.end)) {
      if (trun.type !== 'trun' || trun.end - trun.at < 8) continue;
      const f = u32(moof, trun.at) & 0xffffff, n = u32(moof, trun.at + 4);
      let q = trun.at + 8 + (f & 1 ? 4 : 0) + (f & 4 ? 4 : 0);
      const step = (f & 0x100 ? 4 : 0) + (f & 0x200 ? 4 : 0) + (f & 0x400 ? 4 : 0) + (f & 0x800 ? 4 : 0);
      if (f & 0x100) { for (let i = 0; i < n && q + 4 <= trun.end; i++, q += step) t.ticks += u32(moof, q); } else if (each != null) t.ticks += each * n; else t.bare += n;
    }
    out.push(t);
  }
  return out;
}

/**
 * Write each track's length into the header.
 * @param {Uint8Array} moov the moov box with its header; changed in place
 * @param {Map<number, {id:number, base:number|null, ticks:number, bare:number}[]>} [pieces] by track: what the
 *   pieces of the file hold of it (pieceTracks). Without them only the wrong unit is put right.
 * @returns {number} how many numbers were changed
 */
export function fixTrackLengths(moov, pieces = new Map()) {
  const top = find(moov, { at: 0, end: moov.length }, 'moov'), mvhd = top && find(moov, top, 'mvhd');
  if (!mvhd) return 0;
  const movie = clock(moov, mvhd);
  if (!movie.scale) return 0;
  const usual = new Map(); // by track: the length of a sample that does not say its own
  const mvex = find(moov, top, 'mvex');
  if (mvex) for (const x of boxes(moov, mvex.at, mvex.end)) if (x.type === 'trex' && x.end - x.at >= 16) usual.set(u32(moov, x.at + 4), u32(moov, x.at + 12));
  let fixed = 0, longest = 0;
  for (const trak of boxes(moov, top.at, top.end)) {
    if (trak.type !== 'trak') continue;
    const tkhd = find(moov, trak, 'tkhd'), mdia = find(moov, trak, 'mdia'), mdhd = mdia && find(moov, mdia, 'mdhd');
    if (!tkhd || !mdhd) continue;
    const head = trackHead(moov, tkhd), media = clock(moov, mdhd), parts = pieces.get(head.id);
    if (!media.scale) continue;
    if (parts?.length) { // the pieces say how long the track is: where the last one ends
      let end = 0, at = 0;
      for (const p of parts) { at = (p.base ?? at) + p.ticks + p.bare * (usual.get(head.id) || 0); end = Math.max(end, at); }
      if (!(end > 0) || end / media.scale > 86400 * 7) continue;
      if (put(moov, media.len, end)) fixed++;
      if (put(moov, head.len, Math.round(end / media.scale * movie.scale))) fixed++;
      longest = Math.max(longest, head.len.value);
      continue;
    }
    // no pieces: the length in the track's head is the one to go by; the other only has the wrong unit
    const secs = head.len.value / movie.scale, has = media.len.value / media.scale;
    if (!(secs > 0) || secs > 86400 * 7) continue; // no length written, or "not known"
    const wrong = Math.abs(has - secs) > Math.max(0.05, secs * 0.02) && ((media.len.value === head.len.value && media.scale !== movie.scale) || has < secs / 2);
    if (wrong && put(moov, media.len, Math.round(secs * media.scale))) fixed++;
  }
  if (longest > movie.len.value && put(moov, movie.len, longest)) fixed++; // the whole movie: as long as its longest track
  return fixed;
}

/**
 * Say in the header that the video is to be shown turned, the way phones mark a video taken sideways
 * (the pictures themselves stay as they are). Every track that has a picture gets it.
 * @param {Uint8Array} moov the moov box with its header; changed in place
 * @param {number} turn 90 or 270 degrees clockwise
 * @returns {boolean} whether there was a picture to turn
 */
export function turnTracks(moov, turn) {
  const top = find(moov, { at: 0, end: moov.length }, 'moov');
  let done = false;
  if (top && (turn === 90 || turn === 270)) for (const trak of boxes(moov, top.at, top.end)) {
    const tkhd = trak.type === 'trak' && find(moov, trak, 'tkhd');
    if (!tkhd) continue;
    const at = tkhd.at + (moov[tkhd.at] === 1 ? 52 : 40); // the matrix; the track's width and height follow it
    if (at + 44 > tkhd.end) continue;
    const w = u32(moov, at + 36), h = u32(moov, at + 40);
    if (!w || !h) continue; // sound
    const one = 0x10000, m = turn === 90 ? [0, one, 0, -one, 0, 0, h, 0, 0x40000000] : [0, -one, 0, one, 0, 0, 0, w, 0x40000000];
    m.forEach((v, i) => put32(moov, at + i * 4, v >>> 0));
    done = true;
  }
  return done;
}

/**
 * A recorded MP4 whose header says how long it is, and which way up.
 * @param {Blob} blob @param {number} [turn] degrees clockwise it is to be shown turned: 0, 90 or 270
 * @returns {Promise<Blob>} the blob itself when there is nothing to put right
 */
export async function mp4WithLengths(blob, turn = 0) {
  let moov = null;
  const pieces = new Map();
  for (let p = 0, i = 0; i < MOST && p + 8 <= blob.size; i++) { // the boxes at the top: ftyp, moov, then moof + mdat for each piece
    const h = new Uint8Array(await blob.slice(p, p + 16).arrayBuffer());
    let size = u32(h, 0);
    if (size === 1) size = h.length < 16 ? 0 : u64(h, 8); else if (size === 0) size = blob.size - p;
    const type = nameAt(h, 0);
    if (size < 8 || p + size > blob.size) break;
    if (type === 'moov' && !moov) { if (size > BIG) return blob; moov = { at: p, size }; }
    else if (type === 'moof' && size <= BIG) for (const t of pieceTracks(new Uint8Array(await blob.slice(p, p + size).arrayBuffer()))) { if (!pieces.has(t.id)) pieces.set(t.id, []); pieces.get(t.id).push(t); }
    p += size;
  }
  if (!moov) return blob;
  const bytes = new Uint8Array(await blob.slice(moov.at, moov.at + moov.size).arrayBuffer());
  if (!((fixTrackLengths(bytes, pieces) ? 1 : 0) + (turnTracks(bytes, turn) ? 1 : 0))) return blob;
  return new Blob([blob.slice(0, moov.at), bytes, blob.slice(moov.at + moov.size)], { type: blob.type });
}

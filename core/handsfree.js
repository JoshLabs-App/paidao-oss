// Taking a photo without touching the phone (快门): the three deciders, without any camera
// or microphone access. web/handsfree.js feeds them and does the countdown.
//   SoundTrigger  a clap or a shout: a short jump well above the noise of the place
//   GestureHold   an open palm or a V sign, held for a moment
//   FaceAuto      everyone looks at the camera, eyes open and still (自动), or everyone smiles (笑容)

/** Loudness of one block of samples (-1..1) in dB below full scale. */
export function loudness(samples) {
  let s = 0;
  for (const v of samples) s += v * v;
  return 10 * Math.log10(s / (samples.length || 1) + 1e-10);
}

export class SoundTrigger {
  /** @param {{jump?:number, least?:number, settleMs?:number, quietMs?:number}} o jump: dB above the room; least: never below this level */
  constructor(o = {}) {
    this.o = { jump: 20, least: -34, settleMs: 900, quietMs: 250, ...o };
    this.reset();
  }

  reset() { this.floor = null; this.since = null; this.last = null; this.quiet = null; }

  /**
   * @param {number} db loudness now
   * @param {number} t ms
   * @param {boolean} deaf the phone itself is making a sound: do not listen and do not learn
   */
  update(db, t, deaf = false) {
    if (deaf) { this.quiet = null; this.last = t; return false; }
    if (this.floor == null) { this.floor = db; this.since = t; this.last = t; this.quiet = t; return false; }
    const dt = Math.min(t - this.last, 200);
    this.last = t;
    const loud = db > this.floor + this.o.jump && db > this.o.least;
    // talk or music that goes on is the room, not a signal: it must have been quiet just before
    const ready = this.quiet != null && t - this.quiet >= this.o.quietMs && t - this.since >= this.o.settleMs;
    // the room: down quickly, up slowly
    this.floor += (db - this.floor) * (1 - Math.exp(-dt / (db < this.floor ? 250 : 2500)));
    if (loud && ready) { this.quiet = null; return true; }
    if (db > this.floor + this.o.jump * 0.6) this.quiet = null;
    else this.quiet ??= t;
    return false;
  }
}

export const GESTURES = ['Open_Palm', 'Victory'];

export class GestureHold {
  constructor(o = {}) { this.o = { holdMs: 500, gapMs: 350, ...o }; this.reset(); }

  reset() { this.since = null; this.seen = null; this.done = false; }

  /** @param {boolean} on one of GESTURES is in the picture @param {number} t ms @returns {boolean} true once per raised hand */
  update(on, t) {
    if (!on) {
      if (this.seen == null || t - this.seen > this.o.gapMs) this.reset();
      return false;
    }
    this.seen = t;
    this.since ??= t;
    if (this.done || t - this.since < this.o.holdMs) return false;
    this.done = true;
    return true;
  }
}

/**
 * One face from MediaPipe's 478 points and blend shapes, positions 0..1 of the picture.
 * @returns {{x:number, y:number, w:number, front:boolean, open:boolean, smile:boolean, inside:boolean}}
 */
export function readFace(points, shapes = [], aspect = 1) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const p of points) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  const get = (n) => shapes.find((c) => c.categoryName === n)?.score ?? 0;
  // nose tip between the two cheeks: 0.5 = straight at the camera
  const a = points[234], b = points[454], n = points[1];
  const turn = (n.x - a.x) / ((b.x - a.x) || 1e-6);
  const smile = (get('mouthSmileLeft') + get('mouthSmileRight')) / 2 > 0.45;
  return {
    x: (x0 + x1) / 2, y: (y0 + y1) / 2 / aspect, w: x1 - x0,
    front: turn > 0.3 && turn < 0.7,
    open: Math.max(get('eyeBlinkLeft'), get('eyeBlinkRight')) < (smile ? 0.6 : 0.45), // laughing eyes are narrow
    smile,
    inside: x0 > 0 && y0 > 0 && x1 < 1 && y1 < 1,
  };
}

export class FaceAuto {
  constructor(o = {}) { this.o = { holdMs: 1000, smileMs: 400, coolMs: 3000, lostMs: 700, minW: 0.03, still: 0.2, change: 0.5, ...o }; this.reset(); }

  reset() { this.since = null; this.at = null; this.shot = null; this.shotAt = -Infinity; this.bad = null; }

  /** A photo was taken, by this or any other way: wait for something new. */
  taken(faces, t) { this.shot = faces; this.shotAt = t; this.since = null; }

  /**
   * @param {ReturnType<typeof readFace>[]} faces everyone in the picture
   * @param {number} t ms
   * @param {boolean} smileOnly 笑容拍照 without 自动拍照: only when everyone smiles
   * @returns {boolean} take it now
   */
  update(faces, t, smileOnly = false) {
    const list = faces.filter((f) => f.w >= this.o.minW).sort((a, b) => a.x - b.x);
    const smiles = list.every((f) => f.smile);
    const good = list.length > 0 && list.every((f) => f.front && f.open && f.inside) && (smiles || !smileOnly);
    if (!good) {
      this.since = null;
      this.bad ??= t;
      if (t - this.bad >= this.o.lostMs) this.shot = null; // really gone, not one missed look
      return false;
    }
    this.bad = null;
    // after a shot: someone has to move, turn away, start smiling or come and go
    if (this.shot && (moved(this.shot, list, this.o.change) || list.some((f, i) => f.smile && !this.shot[i].smile))) this.shot = null;
    if (this.since == null || moved(this.at, list, this.o.still)) { this.since = t; this.at = list; }
    if (this.shot || t - this.shotAt < this.o.coolMs || t - this.since < (smiles ? this.o.smileMs : this.o.holdMs)) return false;
    this.taken(list, t);
    return true;
  }
}

/**
 * Where to look for faces: the model only sees faces that fill a good part of its picture, so when
 * the whole picture shows none (somebody standing further away), closer looks take turns.
 */
export const FACE_ZONES = [
  { x: 0, y: 0, w: 1, h: 1 },
  { x: 0.25, y: 0, w: 0.5, h: 0.5 }, { x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0.5, y: 0, w: 0.5, h: 0.5 }, { x: 0.25, y: 0.3, w: 0.5, h: 0.5 },
];
/**
 * A closer look (not the whole picture) that cuts a face off, or is nearly filled by one, reads it
 * wrong ("turned away") and would go on doing so: somebody came nearer, look at the whole picture.
 * @param {{x:number, y:number}[]} points of one face, 0..1 of the closer look
 */
export function tooClose(points) {
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  return x0 < 0.02 || y0 < 0.02 || x1 > 0.98 || y1 > 0.98 || x1 - x0 > 0.6;
}

/** Did anyone move by more than `k` of the width of their face, or come or go? */
function moved(a, b, k) {
  return a.length !== b.length || a.some((f, i) => Math.hypot(b[i].x - f.x, b[i].y - f.y) > k * f.w || Math.abs(b[i].w - f.w) > k * f.w);
}

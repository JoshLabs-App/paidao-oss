// 拍到 core — shot-by-shot guidance for 「拍什么」. Pure and dependency-free: feed it the
// time and the phone's tilt once per frame; it says which shot is up, how far the take
// is, the one line to show, and when the take has run its seconds.
//
// It only judges what a phone can measure offline: its own angle (pitchDown), whether it
// is held straight (roll) and the seconds of a take. Light and composition stay advice.

import { ANGLES, MOVES, LENSES } from './templates/guides.js';

export const SHOT_DEFAULTS = {
  introMs: 2000, // a shot that just came up shows its own line this long before any correction
  stableTipMs: 400, // a correction must stay the top one this long before it is shown
  margin: 4, // degrees of slack once the angle has been right (no flicker at the edge)
  rollMax: 6, // the phone may lean this many degrees sideways
  rollSlack: 2, // extra lean allowed once it has been straight
  minTake: 0.5, // a take stopped by hand counts once this share of its seconds is shot
  minOpen: 1, // an untimed take counts once it ran this many seconds
  rotateMs: 5000, // photo guidance: how long each line stays up
  noteMs: 2500, // how long "too short" stays up
  speakGapMs: 2200, // minimum time between two spoken lines
  repeatMs: 6000, // repeat an unresolved correction after this long
};

/** Lines the runner says itself (checked by scripts/check-guides.mjs like the rest). */
export const SHOT_SAY = {
  level: '手机拿正，别歪着',
  short: '这一镜太短，再拍一次',
  finished: '都拍完了，去相册看看',
};

/**
 * What the camera follows for a template: a film (one entry per shot), or the photo
 * templates of a subject (stills without seconds; each shows its own line, then the
 * subject's light, composition and grip take turns).
 * free = shot in any order and ticked off (photo templates; films with order 'free').
 * @param {object} guide an entry of GUIDES or CLASSICS
 * @param {'film'|'photo'} kind
 */
export function planFor(guide, kind) {
  const base = { id: guide.id, subject: guide.subject, preset: guide.preset };
  if (kind === 'film' && guide.film) {
    const f = guide.film;
    return { ...base, kind: 'film', name: f.name, ratio: f.ratio, secs: f.secs, free: f.order === 'free',
      shots: f.shots.map((x) => ({ ...x, secs: x.open ? 0 : x.secs, lines: [x.tip] })) };
  }
  const more = [guide.light, guide.compose, guide.hold].filter(Boolean);
  const list = guide.photos || [{ name: guide.name, angle: guide.angle, lens: guide.lens, tip: guide.stand }];
  return { ...base, kind: 'photo', name: guide.name, ratio: guide.ratio, secs: 0, free: true,
    shots: list.map((x) => ({ ...x, move: 'still', secs: 0, lines: [x.tip, ...more] })) };
}

/** "正俯拍 · 下降 · 3 秒" / "端平 · 不动 · 不限时": a shot in words (a photo has no move and no seconds). */
export function shotSpec(shot) {
  const take = shot.secs > 0 || shot.open;
  return [ANGLES[shot.angle]?.name, take ? MOVES[shot.move]?.name : null, shot.open ? '不限时' : shot.secs ? `${shot.secs} 秒` : null]
    .filter(Boolean).join(' · ');
}

/**
 * The quick zoom button for a shot's lens: the first one this phone has, else 1×.
 * @param {{id:string}[]} stops core/lens.js zoomStops()
 * @param {string} lens key of LENSES
 */
export function stopForLens(stops, lens) {
  for (const id of LENSES[lens]?.stops || []) {
    const s = stops.find((x) => x.id === id);
    if (s) return s;
  }
  return stops.find((x) => x.id === 'z1') || stops[0] || null;
}

export class ShotRunner {
  /**
   * @param {ReturnType<typeof planFor>} plan
   * @param {object} [opt] overrides for SHOT_DEFAULTS
   * @param {number[]} [taken] shots already ticked off (a wedding day outlives the page)
   */
  constructor(plan, opt = {}, taken = []) {
    this.plan = plan;
    this.o = { ...SHOT_DEFAULTS, ...opt };
    this.done = plan.shots.map((_, i) => taken.includes(i));
    this.lastSpoken = null; this.lastSpokenAt = -1e9;
    this.index = 0;
    this._enter(0);
  }

  get total() { return this.plan.shots.length; }
  get shot() { return this.plan.shots[this.index]; }
  get film() { return this.plan.kind === 'film'; }
  /** Indexes of the shots that have been taken. */
  get taken() { return this.done.flatMap((d, i) => (d ? [i] : [])); }

  _enter(i) {
    this.index = Math.min(Math.max(i, 0), this.total - 1);
    this.phase = 'ready';
    this.startedAt = null;
    this.since = null; // when this shot came up (set on the first update)
    this.cand = null; this.candSince = 0; this.warn = null;
    this.angleWasOk = false; this.levelWasOk = false;
    this.said = new Set();
    this.note = null;
  }

  /** Jump to a shot by hand (to redo one, or skip ahead). Not during a take. */
  goto(i) {
    if (this.phase === 'rolling') return false;
    this._enter(i);
    return true;
  }

  /** A photo of the current template was taken: tick it off (the template stays up). */
  shoot() {
    if (this.film) return false;
    this.done[this.index] = true;
    return true;
  }

  /** The take begins (the shutter was pressed). False for photo templates: nothing to time. */
  start(t) {
    if (this.phase === 'rolling' || !this.film) return false;
    // everything was shot: a fixed sequence starts over, a free list redoes the shot that is up
    if (this.phase === 'finished') { if (!this.plan.free) this.done.fill(false); this._enter(this.plan.free ? this.index : 0); }
    this.phase = 'rolling';
    this.startedAt = t;
    this.note = null;
    return true;
  }

  /**
   * The take was stopped by hand. It counts when enough of it was shot; then the next
   * shot comes up.
   * @returns {{index:number, kept:boolean, finished:boolean}|null}
   */
  stop(t) {
    if (this.phase !== 'rolling') return null;
    const index = this.index;
    const ran = (t - this.startedAt) / 1000;
    const kept = this.shot.secs > 0 ? ran >= this.shot.secs * this.o.minTake : ran >= this.o.minOpen;
    this._finish(kept, t);
    return { index, kept, finished: this.phase === 'finished' };
  }

  _finish(kept, t) {
    const i = this.index;
    if (!kept) {
      this._enter(i);
      this.note = { id: 'short', text: SHOT_SAY.short, until: t + this.o.noteMs };
      return;
    }
    this.done[i] = true;
    if (this.total === 1) { this._enter(i); return; } // a single move: ready for another take
    // next shot without a take, looking forward first
    let next = -1;
    for (let k = 1; k <= this.total && next < 0; k++) if (!this.done[(i + k) % this.total]) next = (i + k) % this.total;
    if (next < 0) { this._enter(i); this.phase = 'finished'; } else this._enter(next);
  }

  _angle(shot, device, rolling) {
    const a = ANGLES[shot.angle];
    const p = device?.pitchDown;
    // a tilt changes the angle on purpose, so it is only checked before the take
    if (p == null || !a || (rolling && shot.move === 'tilt')) return { ok: null, tip: null };
    const [lo, hi] = a.range;
    const m = this.angleWasOk ? a.margin ?? this.o.margin : 0;
    if (p < lo - m && a.under) return { ok: false, tip: { id: `angle:${shot.angle}:under`, text: a.under } };
    if (p > hi + m && a.over) return { ok: false, tip: { id: `angle:${shot.angle}:over`, text: a.over } };
    return { ok: true, tip: null };
  }

  _level(shot, device) {
    const r = device?.roll;
    // lying flat for a top-down shot, sideways lean means nothing
    if (r == null || shot.angle === 'top') return { ok: null, tip: null };
    // rooms and interviews (angle 'level') ask for straighter verticals than the default
    const strict = ANGLES[shot.angle]?.roll;
    const max = strict ?? this.o.rollMax, slack = strict != null ? strict / 3 : this.o.rollSlack;
    const ok = Math.abs(r) <= max + (this.levelWasOk ? slack : 0);
    return { ok, tip: ok ? null : { id: 'level', text: SHOT_SAY.level } };
  }

  /**
   * @param {{t:number, device?:{pitchDown:number|null, roll:number|null}}} frame t in ms
   */
  update(frame) {
    const { t, device } = frame;
    if (this.since == null) this.since = t;
    const res = { t, stop: false, taken: null, buzz: false, speak: null, elapsed: 0, remain: 0, progress: 0 };

    res.open = this.film && !(this.shot.secs > 0); // runs until the shutter is pressed again
    if (this.phase === 'rolling' && res.open) res.elapsed = (t - this.startedAt) / 1000;
    else if (this.phase === 'rolling') {
      const secs = this.shot.secs;
      res.elapsed = Math.min((t - this.startedAt) / 1000, secs);
      res.remain = secs - res.elapsed;
      res.progress = res.elapsed / secs;
      if (res.elapsed >= secs) {
        // time is up: this take is done, the next shot comes up
        res.stop = true; res.taken = this.index;
        this._finish(true, t);
        this.since = t;
      }
    }

    const shot = this.shot;
    const rolling = this.phase === 'rolling';
    let candidate = null;
    res.angleOk = null; res.levelOk = null;
    if (this.phase !== 'finished') {
      const a = this._angle(shot, device, rolling), l = this._level(shot, device);
      res.angleOk = a.ok; res.levelOk = l.ok;
      if (a.ok != null) this.angleWasOk = a.ok;
      if (l.ok != null) this.levelWasOk = l.ok;
      // between takes a new shot is read first; during a take corrections come at once
      if (rolling || t - this.since >= this.o.introMs) candidate = a.tip || l.tip;
    }
    // a correction has to last a moment before it shows, and before it goes away
    if ((candidate?.id ?? null) !== (this.cand?.id ?? null)) { this.cand = candidate; this.candSince = t; }
    const before = this.warn?.id ?? null;
    if (t - this.candSince >= this.o.stableTipMs) this.warn = this.cand;
    if (rolling && this.warn && this.warn.id !== before) res.buzz = true;

    if (this.note && t >= this.note.until) this.note = null;
    let tip;
    if (this.phase === 'finished') tip = { id: 'finished', text: SHOT_SAY.finished, warn: false };
    else if (this.note) tip = { id: this.note.id, text: this.note.text, warn: true };
    else if (this.warn) tip = { ...this.warn, warn: true };
    else {
      const k = shot.lines.length > 1 ? Math.floor((t - this.since) / this.o.rotateMs) % shot.lines.length : 0;
      tip = { id: `line:${this.index}:${k}`, text: shot.lines[k], warn: false };
    }
    res.tip = tip;

    // spoken only between takes: the microphone would record it (the frame that ends a
    // take is still being recorded)
    if (!rolling && !res.stop && t - this.lastSpokenAt >= this.o.speakGapMs) {
      const again = tip.id === this.lastSpoken;
      const due = again ? tip.warn && t - this.lastSpokenAt >= this.o.repeatMs : tip.warn || !this.said.has(tip.id);
      if (due) { res.speak = tip.text; this.lastSpoken = tip.id; this.lastSpokenAt = t; this.said.add(tip.id); }
    }

    res.index = this.index; res.total = this.total; res.shot = shot; res.phase = this.phase;
    res.done = this.done.slice();
    return res;
  }
}

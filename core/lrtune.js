// 拍到 core — 调色 on the camera page (web/tune.js): a filter is taken as an edit (core/lredit.js),
// changed with the sliders of the photo editor, seen in the viewfinder and saved with the photo.
// Here: what a filter sets, its 数量 under changes made by hand, and the live colour table.
//
// The live table. Every few pixels a finger moves on a slider make a new edit, and each
// edit needs a table of its own: 20 to 70 ms of work on a computer, more on a phone, far too much
// for one frame of a viewfinder. So:
//   1. while the finger moves, a draft: a table with 17 points per axis instead of 33, an eighth of
//      the work, spread over two or three frames. The table before it stays on screen until it is ready.
//   2. once the finger rests, the full table, a few milliseconds per frame: the same one the saved
//      photo gets.
//   3. sliders that bend to the picture (core/lrlook.js) get the spread of the picture in view, read
//      and eased as core/lrfollow.js does it. The reading belongs to the picture, not to the edit, so
//      it goes on from one edit to the next and nothing jumps while a slider moves.
// No timers: step() is called once per drawn frame.

import { PRESETS } from './color.js';
import { newEdit, applyPreset, valueOf, sameEdit, CURVE_KEYS } from './lredit.js';
import { profilesVersion } from './lutprofile.js';
import { LR_DEFAULTS } from './lrpreset.js';
import { compileLookSteps, lookPoint } from './lrlook.js';
import { lrAdaptive } from './lrmodel.js';
import { lookStats } from './lrstats.js';
import { FOLLOW, driftOf, easeSpread } from './lrfollow.js';

/** Of the 编辑 tabs, those that can be drawn for every frame of the camera; 配置文件 (拍到's own filters and the LUTs) comes first. */
export const LIVE_TABS = ['profile', 'light', 'color', 'effects'];

// ---------- a filter as an edit ----------
/** What a filter of the strip sets, in the form applyPreset (core/lredit.js) takes. */
export const presetOp = (id) => (PRESETS[id]?.lr ? { id, settings: PRESETS[id].lr.settings, curves: PRESETS[id].lr.curves, look: PRESETS[id].lr.look } : { id, profile: PRESETS[id] ? id : 'natural' });
/** The filter as it came: the edit 复位 goes back to. */
export const filterEdit = (id) => applyPreset(newEdit(), presetOp(id));

/** Which slider is the strength of this filter: 'preset' (all it sets), 'look' (a LUT), 'profile' (one of 拍到's own), or null (原色, or the LUT / profile was changed for another). */
export function amountKind(edit, id) {
  const p = PRESETS[id];
  if (!p || id === 'natural') return null;
  if (!p.lr) return edit.profile === id ? 'profile' : null;
  if (p.lut) return edit.look?.name === p.lr.look?.name ? 'look' : null;
  return 'preset';
}
/** 数量 of the Lightroom preset an edit began as (0..200). */
export const amountOn = (edit, id) => (edit.pre?.id === id ? edit.pre.amount : 100);
/**
 * Another 数量 for the preset an edit began as. What the preset sets moves with it; a slider, a curve
 * or a LUT that was changed by hand stays where it was put.
 */
export function withAmount(edit, id, amount) {
  const op = presetOp(id), was = applyPreset(newEdit(), op, amountOn(edit, id)), to = applyPreset(newEdit(), op, amount);
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null), s = { ...edit.s }, curves = { ...edit.curves };
  for (const k of new Set([...Object.keys(was.s), ...Object.keys(to.s)])) if (valueOf(edit, k) === valueOf(was, k)) { if (k in to.s) s[k] = to.s[k]; else delete s[k]; }
  for (const k of CURVE_KEYS) if (same(edit.curves[k], was.curves[k])) { if (to.curves[k]) curves[k] = to.curves[k]; else delete curves[k]; }
  return newEdit({ ...edit, s, curves, look: same(edit.look, was.look) ? to.look : edit.look, pre: amount === 100 ? null : { id, amount } });
}
/** Has the filter been changed at all? */
export const isTuned = (edit, id) => !!edit && !sameEdit(edit, filterEdit(id));

// ---------- the live table ----------
/** draft = points per axis while a slider moves; rest = ms without a change before the full table is made; budget = ms per frame a draft may take. */
export const LIVE = { draft: 17, rest: 120, budget: 8 };

const parsedOf = new WeakMap();
/** An edit (core/lredit.js) the way the look engine wants it. The same edit gives the same object. */
export function editParsed(edit) {
  let p = parsedOf.get(edit);
  if (!p) parsedOf.set(edit, p = { settings: { ...LR_DEFAULTS, ...edit.s }, curves: edit.curves || {}, look: edit.look || null });
  return p;
}

export class LiveEdit {
  /** @param {{clock?:()=>number}} [o] clock = milliseconds, read for the budget (the tests pass their own) */
  constructor({ clock = () => performance.now() } = {}) { this.clock = clock; this.reset(); }

  /** Forget the picture and the edit (the camera was opened again). */
  reset() {
    this.q = null;         // the eased spread of the picture in view
    this.next = 0;         // when to read the picture again
    this.want = null;      // the newest edit, as editParsed gives it
    this.wantAt = 0;       // since when
    this.job = null;       // a table being made: { steps, parsed, fine, stats, point }
    this.made = null;      // the table on screen: { look, parsed, fine, stats, point }
    this.key = null;       // the filter the edit belongs to
    this.seen = -Infinity; // time of the last frame
  }

  start(fine) {
    const parsed = this.want, stats = this.q ? { q: this.q.slice() } : undefined;
    this.job = { steps: compileLookSteps(parsed, stats, fine ? undefined : LIVE.draft), parsed, fine, stats, point: null };
  }
  /** Work on the table for at most `ms`; Infinity = until it is done. */
  work(ms) {
    const job = this.job, end = this.clock() + ms;
    let s;
    do s = job.steps.next(); while (!s.done && this.clock() < end);
    if (!s.done) return;
    // (the table was made for this very picture: applyLook and LookFollower must leave it alone)
    this.made = { ...job, look: { ...s.value, adaptive: false, parsed: null } };
    this.job = null;
  }

  /**
   * Call once per drawn frame.
   * @param {object} edit the edit as it is now (a changed edit is another object)
   * @param {number} now time of this frame, ms
   * @param {()=>({data:ArrayLike<number>, width:number, height:number}|null)} read see LookFollower.step
   * @param {string} [key] the filter this edit belongs to: with another one the table on screen is no use any more
   * @param {Float32Array|null} [seed] the spread of the picture in view, when somebody (LookFollower) has read it already
   * @returns {object} the look to draw for this frame
   */
  step(edit, now, read, key = '', seed = null) {
    if (now - this.seen > FOLLOW.gap) { this.q = null; this.next = 0; } // the camera was off meanwhile: another picture
    if (!this.q && seed) this.q = seed.slice();
    this.seen = now;
    const parsed = editParsed(edit), tables = profilesVersion();
    if (key !== this.key || (tables !== this.tables && parsed.look)) this.made = this.job = null; // another filter, or a LUT that has only just loaded
    this.key = key; this.tables = tables;
    if (parsed !== this.want) { this.want = parsed; this.wantAt = now; }
    const px = now >= this.next ? read() : null;
    if (px) {
      this.next = now + FOLLOW.every;
      this.q = easeSpread(this.q, lookStats(px.data, px.width, px.height).q);
    }
    const bends = lrAdaptive(parsed.settings), rested = now - this.wantAt >= LIVE.rest;
    if (this.job?.fine && this.job.parsed !== parsed) this.job = null; // a full table for an edit that is gone; a draft is finished, or a steady drag would never show anything
    if (!this.made) { this.start(false); this.work(Infinity); return this.made.look; } // the first one: there is nothing else to show
    if (!this.job) {
      const m = this.made;
      if (m.parsed !== parsed) this.start(rested);
      else if (!m.fine) { if (rested) this.start(true); }
      else if (px && bends) { // the picture has changed: does the look draw it differently by now?
        m.point ||= lookPoint(parsed, m.stats);
        const stats = { q: this.q.slice() }, point = lookPoint(parsed, stats);
        if (!m.stats || driftOf(m.point, point, stats.q) > FOLLOW.drift) this.start(true);
      }
    }
    if (this.job && !px) this.work(this.job.fine ? FOLLOW.budget : LIVE.budget); // (a frame that read the picture has done its share)
    return this.made.look;
  }
}

// 拍到 core — keeps a live view's colour table in step with the picture in front of the camera.
// Some Lightroom sliders bend to the picture (core/lrlook.js), and the saved photo gets a table baked
// for its own brightness spread. The live view has to show that table before the photo exists, so:
//   1. about twice a second it reads the spread of the frame (lookStats of a small copy);
//   2. the readings are eased over time, so the picture does not pump (a reading far from the last
//      ones is a new scene and is taken as it is);
//   3. when the look would draw the picture as it is now more than about a level differently from
//      the table on screen, a new table is baked, a few milliseconds per frame, and swapped in.
// "Differently" is measured on the look itself (lookDrift), not on the spread: the same small change
// of the spread moves one preset by a tenth of a level and another by five.
// No timers: step() is called once per drawn frame, so nothing runs while the camera is off.

import { compileLookSteps, lookPoint } from './lrlook.js';
import { lookStats, STAT_NQ, STAT_EPS } from './lrstats.js';
import { linToSrgb } from './lrspace.js';

/**
 * every  ms between two readings of the picture
 * ease   how far the eased spread moves towards each new reading (0..1)
 * jump   stops (mean over the 129 levels) between a reading and the eased spread from which the scene counts as new
 * drift  levels (of 255, mean over the picture's greys) the table on screen may be off before it is baked again
 * budget ms of baking per frame
 * gap    ms without a frame after which the camera counts as having been off
 * Tried on made-up camera work over photos with the nine built-in presets: a shaking hand moves the table a
 * photo would get by about a level from one reading to the next, so a smaller `drift` only bakes more often
 * (twice as often at 0.5) without getting closer, and no easing (ease 1) is both further off and busier.
 */
export const FOLLOW = { every: 500, ease: 0.3, jump: 0.12, drift: 1, budget: 4, gap: 1500 };

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Mean difference, in levels, between two per-colour functions over 33 greys spread like the picture (q). */
export function driftOf(pa, pb, q) {
  const a = [0, 0, 0], b = [0, 0, 0];
  let sum = 0, n = 0;
  for (let i = 0; i < STAT_NQ; i += 4) {
    const g = linToSrgb(Math.max(0, Math.pow(2, q[i]) - STAT_EPS));
    pa(g, g, g, a); pb(g, g, g, b);
    for (let c = 0; c < 3; c++, n++) sum += Math.abs(clamp01(a[c]) - clamp01(b[c]));
  }
  return sum / n * 255;
}

/**
 * How far off a table baked for one picture is on another: the mean difference in levels (0..255)
 * between the look made for `was` and the look made for `now`, over the greys the picture `now` is
 * made of. Measured on photos, it is within a third of the real mean difference of the two renderings.
 * @param {object} parsed from parseLrPreset
 * @param {{q:Float32Array}} was lookStats the table was baked with
 * @param {{q:Float32Array}} now lookStats of the picture as it is
 */
export function lookDrift(parsed, was, now) {
  return driftOf(lookPoint(parsed, was), lookPoint(parsed, now), now.q);
}

/** Move the eased spread `q` towards a new reading; a reading far from it (or the first one) is a new scene and is taken as it is. */
export function easeSpread(q, seen) {
  if (!q) return seen;
  let moved = 0;
  for (let i = 0; i < seen.length; i++) moved += Math.abs(seen[i] - q[i]) / seen.length;
  if (moved > FOLLOW.jump) return seen;
  for (let i = 0; i < seen.length; i++) q[i] += FOLLOW.ease * (seen[i] - q[i]);
  return q;
}

export class LookFollower {
  /** @param {{clock?:()=>number}} [o] clock = milliseconds, read for the baking budget (the tests pass their own) */
  constructor({ clock = () => performance.now() } = {}) {
    this.clock = clock;
    this.made = new WeakMap(); // adaptive look -> { look, stats, point }: the table last baked for it
    this.reset();
  }

  /** Forget the picture (the camera was opened again). Tables baked before stay as a first guess. */
  reset() {
    this.base = null;      // the adaptive look being followed
    this.q = null;         // the eased spread
    this.next = 0;         // when to read the picture again
    this.job = null;       // a table being baked: { steps, stats, point }
    this.seen = -Infinity; // time of the last frame
  }

  /**
   * Call once per drawn frame.
   * @param {object} base the preset's look from compileLook(parsed), adaptive or not
   * @param {number} now time of this frame, ms
   * @param {()=>({data:ArrayLike<number>, width:number, height:number}|null)} read the part of the frame
   *   that will be saved, as a small RGBA picture (lookStats averages it down to STAT_SIDE cells; a few
   *   times that size reads truer than a copy scaled down by the browser); only called when it is time
   *   to look; null = nothing to read yet
   * @returns {object} the look to draw for this frame
   */
  step(base, now, read) {
    if (!base.adaptive || !base.parsed) return base; // this look is the same on every picture
    if (base !== this.base || now - this.seen > FOLLOW.gap) { this.reset(); this.base = base; }
    this.seen = now;
    let made = this.made.get(base);
    const px = now >= this.next ? read() : null; // null: it is not time yet, or there is no frame to read (then again next frame)
    if (px) {
      this.next = now + FOLLOW.every;
      this.q = easeSpread(this.q, lookStats(px.data, px.width, px.height).q);
      if (!this.job) {
        const stats = { q: this.q.slice() }, point = lookPoint(base.parsed, stats);
        if (!made || driftOf(made.point, point, stats.q) > FOLLOW.drift) this.job = { steps: compileLookSteps(base.parsed, stats), stats, point };
      }
    } else if (this.job) { // a frame that read the picture has done its share already
      const job = this.job, end = this.clock() + FOLLOW.budget;
      let s;
      do s = job.steps.next(); while (!s.done && this.clock() < end);
      if (s.done) {
        made = { look: s.value, stats: job.stats, point: job.point };
        this.made.set(base, made);
        this.job = null;
      }
    }
    return made ? made.look : base;
  }
}

// 拍到 core — the live coach. Feed it one detection result per camera frame; it
// smooths the skeletons, scores them, decides which single tip to show and speak,
// and fires the auto-shutter when the pose has been right and still for a moment.

import { extractFeatures } from './features.js';
import { compare, compareBest, PASS_SCORE } from './score.js';
import { poseTip } from './tips.js';
import { checkFraming } from './framing.js';
import { orderPeople, pairGap, gapScore, gapTip } from './pair.js';
import { JOINTS } from './joints.js';

export const DEFAULTS = {
  threshold: PASS_SCORE,
  holdMs: 500, // pose must stay right this long before the shutter fires
  stableTipMs: 350, // a tip must stay the top tip this long before it is shown
  speakGapMs: 2200, // minimum time between two spoken tips
  repeatMs: 6000, // repeat an unresolved tip after this long
  cooldownMs: 2500, // after a capture
  maxSpeed: 0.6, // body must move slower than this (torso lengths per second)
  smoothing: 0.5, // keypoint smoothing (0 = none, 1 = frozen)
  holdOverS: 0.25, // keep a joint the detector lost for up to this long
  graceMs: 120, // a not-ready flicker this short doesn't restart the hold timer
};

const SAY = {
  hold: '很好，保持住',
  captured: '拍到了',
  occluded: { selfie: '身体被挡住了，让手机看清楚全身', helper: '对方被挡住了，换个角度拍' },
  needTwo: { selfie: '这是双人姿势，两个人都要进画面', helper: '这是双人姿势，两个人都要拍进来' },
  eyes: '别眨眼，看镜头',
  still: '别动，稳住',
};

export class Coach {
  /**
   * @param {object} template compiled template (templates/index.js)
   * @param {{mode?:'selfie'|'helper', width:number, height:number, mirroredPreview?:boolean,
   *   mirroredOutput?:boolean}} ctx
   * @param {object} [opt] overrides for DEFAULTS
   */
  constructor(template, ctx, opt = {}) {
    this.t = template;
    this.ctx = { mode: 'selfie', ...ctx };
    this.o = { ...DEFAULTS, ...opt };
    this.reset();
  }

  reset() {
    this.smooth = [];
    this.prevT = null;
    this.candidate = null; this.candidateSince = 0;
    this.shown = null;
    this.lastSpoken = null; this.lastSpokenAt = -1e9;
    this.passSince = null; this.notReadySince = null; this.lastCapture = -1e9; this.heldSaid = false;
    this.mirrored = undefined;
    this.scoreEma = null;
  }

  _smoothPeople(people, t) {
    const a = this.o.smoothing;
    const ordered = orderPeople(people);
    const dt = this.prevT == null ? 0 : (t - this.prevT) / 1000;
    let speed = 0;
    const out = ordered.map((kp, i) => {
      const prev = this.smooth[i];
      if (!prev) return kp;
      const s = {};
      let moved = 0, n = 0;
      for (const j of JOINTS) {
        const p = kp[j], q = prev[j];
        if (!p) continue;
        if (q && p.v >= 0.5 && q.v >= 0.5) {
          s[j] = { x: a * q.x + (1 - a) * p.x, y: a * q.y + (1 - a) * p.y, v: p.v };
          if (p.z != null) s[j].z = q.z != null ? a * q.z + (1 - a) * p.z : p.z;
          moved += Math.hypot(s[j].x - q.x, s[j].y - q.y); n++;
        } else if (q && q.v >= 0.5 && p.v < 0.5 && (q.held || 0) + dt <= this.o.holdOverS) {
          // Detector dropped a joint for a moment: keep the last good position briefly.
          s[j] = { ...q, held: (q.held || 0) + dt };
        } else s[j] = { ...p };
      }
      if (n && dt > 0) speed = Math.max(speed, moved / n / dt);
      return s;
    });
    this.smooth = out;
    this.prevT = t;
    return { people: out, speedPx: speed };
  }

  /**
   * @param {{people: object[], t: number, device?: object, eyesOpen?: boolean|null}} frame
   */
  update(frame) {
    const { t } = frame;
    const n = this.t.people;
    const mode = this.ctx.mode === 'helper' ? 'helper' : 'selfie';
    const res = { t, score: null, pass: false, framingOk: false, tip: null, speak: null, capture: false, mirrored: false, phase: 'search' };

    let people = (frame.people || []).filter((kp) => kp?.lShoulder?.v >= 0.5 && kp?.rShoulder?.v >= 0.5);
    if (people.length > n) {
      // keep the n biggest people (closest to the camera)
      const size = (kp) => Math.abs(kp.lShoulder.x - kp.rShoulder.x) + Math.abs(kp.lShoulder.y - (kp.lHip?.y ?? kp.lShoulder.y));
      people = people.sort((a, b) => size(b) - size(a)).slice(0, n);
    }
    const { people: sm, speedPx } = this._smoothPeople(people, t);
    const feats = sm.map(extractFeatures);
    let candidate = null;

    if (sm.length === 0) {
      candidate = checkFraming(null, null, this.ctx, this.t.framing, { mode }).tip;
    } else if (sm.length < n) {
      candidate = { id: 'pair:needTwo', text: SAY.needTwo[mode] };
      res.phase = 'framing';
    } else {
      // Framing: every person must be well framed.
      let fr = { ok: true, tip: null };
      for (let i = 0; i < sm.length && fr.ok; i++) {
        fr = checkFraming(sm[i], feats[i], { w: this.ctx.width, h: this.ctx.height },
          n === 2 ? { ...this.t.framing, x: undefined } : this.t.framing,
          { mode, device: frame.device, mirroredOutput: this.ctx.mirroredOutput });
        if (n === 2 && fr.tip && fr.tip.id.startsWith('frame:move')) fr = { ok: true, tip: null };
      }
      if (fr.ok && n === 2) fr = this._pairCentre(sm, feats, mode, frame.device);
      res.framingOk = fr.ok;

      const pose = n === 1 ? this._scoreOne(feats[0]) : this._scorePair(feats);
      res.score = pose.score;
      res.mirrored = pose.mirrored;
      res.pass = pose.pass;
      res.result = pose;
      if (!fr.ok) { candidate = fr.tip; res.phase = 'framing'; }
      else if (pose.score == null) { candidate = { id: 'pose:occluded', text: SAY.occluded[mode] }; res.phase = 'framing'; }
      else if (!pose.pass) { candidate = pose.tip; res.phase = 'pose'; }
      else res.phase = 'hold';
    }

    const T = feats.find((f) => f.ok)?.T || 1;
    const speed = speedPx / T;
    const still = speed <= this.o.maxSpeed;
    const eyesOk = frame.eyesOpen !== false;
    if (res.phase === 'hold') {
      if (!still) candidate = { id: 'hold:still', text: SAY.still };
      else if (!eyesOk) candidate = { id: 'hold:eyes', text: SAY.eyes };
    }
    if (res.score != null) this.scoreEma = this.scoreEma == null ? res.score : 0.6 * this.scoreEma + 0.4 * res.score;
    res.displayScore = this.scoreEma == null ? null : Math.round(this.scoreEma);

    // Auto-shutter
    const ready = res.phase === 'hold' && still && eyesOk && res.framingOk;
    if (ready) {
      this.notReadySince = null;
      if (this.passSince == null) this.passSince = t;
      if (t - this.passSince >= this.o.holdMs && t - this.lastCapture >= this.o.cooldownMs) {
        res.capture = true;
        this.lastCapture = t;
        this.passSince = null;
        this.heldSaid = false;
        res.phase = 'captured';
        res.speak = SAY.captured;
        this.lastSpoken = 'captured'; this.lastSpokenAt = t;
      }
    } else {
      if (this.notReadySince == null) this.notReadySince = t;
      if (t - this.notReadySince > this.o.graceMs || res.phase === 'search') {
        this.passSince = null;
        if (res.phase !== 'hold') this.heldSaid = false;
      }
    }

    // Tip stabilisation and speaking
    if (!res.capture) {
      const cid = candidate?.id ?? null;
      if (cid !== (this.candidate?.id ?? null)) { this.candidate = candidate; this.candidateSince = t; }
      if (t - this.candidateSince >= this.o.stableTipMs || !this.shown) this.shown = this.candidate;
      res.tip = this.shown;
      if (ready && !this.heldSaid && t - this.lastSpokenAt >= 800) {
        res.speak = SAY.hold; this.heldSaid = true; this.lastSpoken = 'hold'; this.lastSpokenAt = t;
      } else if (this.shown && t - this.candidateSince >= this.o.stableTipMs) {
        const gapOk = t - this.lastSpokenAt >= this.o.speakGapMs;
        const fresh = this.shown.id !== this.lastSpoken || t - this.lastSpokenAt >= this.o.repeatMs;
        if (gapOk && fresh) { res.speak = this.shown.text; this.lastSpoken = this.shown.id; this.lastSpokenAt = t; }
      }
    }
    res.people = sm;
    res.features = feats;
    return res;
  }

  _scoreOne(f) {
    if (!f.ok) return { score: null, pass: false };
    const r = compareBest(f, this.t.compiled, { threshold: this.o.threshold, prevMirrored: this.mirrored });
    this.mirrored = r.mirrored;
    const side = r.mirrored ? this.t.compiled.mirrored : this.t.compiled.normal;
    const tip = poseTip(r, { view: this.t.view, facing: side.facing, who: this.ctx.mode === 'helper' ? '让对方' : '' });
    return { ...r, tip };
  }

  _scorePair(feats) {
    const opts = [this.t.compiled.normal, this.t.compiled.mirrored].filter(Boolean);
    const results = opts.map((c, k) => {
      const rs = c.people.map((p, i) => compare(feats[i], p, { threshold: this.o.threshold }));
      const gap = pairGap(feats[0], feats[1]);
      const gs = gapScore(gap, c.gap);
      const scores = rs.map((r) => r.score);
      if (scores.some((s) => s == null)) return { k, score: null, rs, gap, c };
      const score = Math.round(Math.min(...scores) * 0.7 + (scores[0] + scores[1]) / 2 * 0.2 + (gs ?? 0) * 10);
      return { k, score, rs, gap, gs, c };
    });
    let best = results[0];
    if (results[1]) {
      const a = results[0].score ?? -1, b = results[1].score ?? -1;
      const useB = this.mirrored === true ? !(a > b + 8) : this.mirrored === false ? b > a + 8 : b > a;
      if (useB) best = results[1];
    }
    this.mirrored = best.k === 1;
    if (best.score == null) return { score: null, pass: false, mirrored: this.mirrored };
    const pass = best.score >= this.o.threshold && best.rs.every((r) => r.pass) && (best.gs ?? 0) >= 0.6;
    let tip = null;
    const gt = gapTip(best.gap, best.c.gap);
    // the person with the lower score gets the tip; spacing first if it is far off
    const order = best.rs[0].score <= best.rs[1].score ? [0, 1] : [1, 0];
    if (gt && (best.gs ?? 0) < 0.5) tip = gt;
    for (const i of order) {
      if (tip) break;
      const name = this._personName(i);
      tip = poseTip(best.rs[i], { view: this.t.view, facing: best.c.people[i].facing, who: `${name}：` });
    }
    if (!tip && gt) tip = gt;
    return { score: best.score, pass, mirrored: this.mirrored, tip, people: best.rs, gap: best.gap };
  }

  _personName(i) {
    // People are ordered by raw camera x. A mirrored preview shows them swapped.
    const leftOnScreen = this.ctx.mirroredPreview ? i === 1 : i === 0;
    return leftOnScreen ? '左边的人' : '右边的人';
  }

  _pairCentre(sm, feats, mode, device) {
    const xs = feats.map((f) => (f.mode === 'full' ? (f.hip.x + f.shoulder.x) / 2 : f.shoulder.x));
    const cx = (xs[0] + xs[1]) / 2 / this.ctx.width;
    let tx = this.t.framing.x ?? 0.5;
    if (this.ctx.mirroredOutput) tx = 1 - tx;
    if (cx > tx + 0.13) return { ok: false, tip: { id: 'frame:pairRight', text: mode === 'helper' ? '手机往右移一点' : '两个人往你们的右边挪一点' } };
    if (cx < tx - 0.13) return { ok: false, tip: { id: 'frame:pairLeft', text: mode === 'helper' ? '手机往左移一点' : '两个人往你们的左边挪一点' } };
    if (device?.roll != null && Math.abs(device.roll) > 5) return { ok: false, tip: { id: 'frame:level', text: '手机拿正，别歪着' } };
    return { ok: true, tip: null };
  }
}

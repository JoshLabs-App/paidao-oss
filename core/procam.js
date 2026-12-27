// 相机「专业」模式，对齐 Lightroom 手机版相机：曝光补偿、快门、感光度、白平衡、对焦距离，每一项都能回自动。
// Pure JS. What a camera can do is what it reports itself (MediaStreamTrack.getCapabilities()):
// an item is only offered when the camera gives a real range for it and can be put back on automatic.
// Units as the browser gives them: exposureTime in 100 µs, colorTemperature in kelvin,
// focusDistance in metres (phones) or a bare scale (USB cameras).

export const PRO_KEYS = ['ev', 'shutter', 'iso', 'wb', 'focus'];
// 「快门速度」 and not 「快门」: the camera's top bar already has a 快门 button (the shutter panel)
export const PRO_NAMES = { ev: '曝光', shutter: '快门速度', iso: '感光度', wb: '白平衡', focus: '对焦' };

// third stops, as written on cameras
const SHUTTER = [32000, 25000, 20000, 16000, 12800, 10000, 8000, 6400, 5000, 4000, 3200, 2500, 2000, 1600, 1250, 1000, 800, 640, 500, 400, 320,
  250, 200, 160, 125, 100, 80, 60, 50, 40, 30, 25, 20, 15, 13, 10, 8, 6, 5, 4].map((d) => 1 / d).concat([0.3, 0.4, 0.5, 0.6, 0.8, 1]);
const ISO = [25, 32, 40, 50, 64, 80, 100, 125, 160, 200, 250, 320, 400, 500, 640, 800, 1000, 1250, 1600, 2000, 2500, 3200, 4000, 5000, 6400,
  8000, 10000, 12800, 16000, 20000, 25600, 51200, 102400];
/** The photo is a frame of the viewfinder, so a longer exposure than this would freeze the picture. */
export const SLOWEST = 1;
/** Metres: from here on the lens is at infinity. */
export const PRO_FAR = 50;
const FAR = PRO_FAR;
const UNIT = 1e4; // exposureTime units in one second

const num = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const tidy = (v) => +v.toFixed(6);
const span = (r) => (r && num(r.min) && num(r.max) && r.max > r.min ? { min: r.min, max: r.max, step: num(r.step) && r.step > 0 ? r.step : 0 } : null);
/** The automatic mode to go back to, or null when the camera cannot do both by hand and by itself. */
const autoMode = (list) => (Array.isArray(list) && list.includes('manual') ? ['continuous', 'single-shot'].find((m) => list.includes(m)) || null : null);
/** The value the camera can really take: on its own grid, inside its range. */
const quant = (v, r) => tidy(clamp(r.step ? r.min + Math.round((v - r.min) / r.step) * r.step : v, r.min, r.max));
const nearest = (list, v) => list.reduce((a, b) => (Math.abs(Math.log(b / v)) < Math.abs(Math.log(a / v)) ? b : a));
const index = (controls) => Object.fromEntries(controls.map((c) => [c.key, c]));

/** The standard stops the camera can do; its own ends are added when no stop is near them. */
function stopsIn(all, r, per = 1) {
  const lo = r.min / per, hi = r.max / per;
  const s = all.filter((v) => v >= lo * 0.97 && v <= hi * 1.03);
  if (!s.length || s[0] > lo * 1.15) s.unshift(lo);
  if (s[s.length - 1] < hi / 1.15) s.push(hi);
  return [...new Set(s.map((v) => quant(v * per, r)))].map((v) => v / per);
}

/**
 * The items this camera can be set by hand, in Lightroom's order. Empty: no 专业 mode on this camera.
 * @param {object} caps MediaStreamTrack.getCapabilities(); a camera whose white balance only has fixed
 *   settings lists them as whiteBalancePresets [{value: kelvin, name}] (the Android app's camera, core/nativepro.js)
 */
export function proControls(caps) {
  const c = caps || {}, out = [];
  const ev = span(c.exposureCompensation);
  if (ev) out.push({ key: 'ev', min: ev.min, max: ev.max, step: ev.step || (ev.max - ev.min >= 2 ? 1 / 3 : (ev.max - ev.min) / 12) });
  const exp = autoMode(c.exposureMode);
  let time = exp && span(c.exposureTime);
  if (time) {
    // a camera that says "from 0" means its shortest step; nothing slower than SLOWEST
    time = { ...time, min: time.min > 0 ? time.min : time.step || 1, max: Math.min(time.max, SLOWEST * UNIT) };
    if (time.max > time.min) out.push({ key: 'shutter', auto: exp, stops: stopsIn(SHUTTER, time, UNIT), dev: time });
  }
  const iso = exp && span(c.iso);
  if (iso && iso.min > 0) out.push({ key: 'iso', auto: exp, stops: stopsIn(ISO, iso), dev: iso });
  const wbAuto = autoMode(c.whiteBalanceMode), k = wbAuto && span(c.colorTemperature);
  const fixed = wbAuto && Array.isArray(c.whiteBalancePresets) ? c.whiteBalancePresets.filter((x) => x && num(x.value) && x.value > 0 && x.name).sort((a, b) => a.value - b.value) : [];
  if (fixed.length > 1) out.push({ key: 'wb', auto: wbAuto, stops: [...new Set(fixed.map((x) => x.value))], names: Object.fromEntries(fixed.map((x) => [x.value, x.name])) });
  else if (k) out.push({ key: 'wb', auto: wbAuto, min: k.min, max: k.max, step: k.step ? k.step * Math.max(1, Math.round(100 / k.step)) : 100 });
  const fAuto = autoMode(c.focusMode), f = fAuto && span(c.focusDistance);
  if (f) out.push({ key: 'focus', auto: fAuto, min: f.min, max: f.max, step: f.step, metres: f.min > 0 && f.min <= 2 });
  return out.filter((x) => !x.stops || x.stops.length > 1);
}

// a lens is turned in dioptres (1 / metres): half of the way is twice the nearest distance
const dNear = (c) => 1 / c.min, dFar = (c) => (c.max >= FAR ? 0 : 1 / c.max);

/** The nearest value this item can be set to. */
export function proSnap(c, value) {
  if (c.stops) return nearest(c.stops, Math.max(value, 1e-9));
  if (c.key === 'focus' && c.metres) return clamp(value, c.min, c.max);
  return quant(value, c);
}

/** How many steps the item's slider has. */
export function proSteps(c) {
  if (c.stops) return c.stops.length - 1;
  if ((c.key === 'focus' && c.metres) || !c.step) return 200;
  return Math.max(1, Math.min(1000, Math.round((c.max - c.min) / c.step)));
}

/** Slider position 0…1 → value. */
export function proAt(c, t) {
  t = clamp(t, 0, 1);
  if (c.stops) return c.stops[Math.round(t * (c.stops.length - 1))];
  if (c.key === 'focus' && c.metres) { const d = dNear(c) + (dFar(c) - dNear(c)) * t; return d > 1e-9 ? Math.min(1 / d, c.max) : c.max; }
  return quant(c.min + (c.max - c.min) * t, c);
}

/** Value → slider position 0…1. */
export function proPos(c, value) {
  if (c.stops) return c.stops.indexOf(nearest(c.stops, Math.max(value, 1e-9))) / (c.stops.length - 1);
  if (c.key === 'focus' && c.metres) { const d = value >= FAR && c.max >= FAR ? 0 : 1 / clamp(value, c.min, c.max); return clamp((dNear(c) - d) / (dNear(c) - dFar(c)), 0, 1); }
  return clamp((value - c.min) / (c.max - c.min), 0, 1);
}

function shutterLabel(s) {
  const std = nearest(SHUTTER, s), v = Math.abs(std / s - 1) < 0.04 ? std : s; // the name on the dial, unless the camera is far off it
  if (v >= 0.28) return `${+v.toFixed(1)} 秒`;
  const d = 1 / v;
  return `1/${d >= 100 ? Number(d.toPrecision(v === std ? 5 : 2)) : Math.round(d)}`;
}

/** What the item shows: 「1/250」「ISO 400」「5500K」 (or the setting's name: 「日光」)「+0.7」「35 厘米」; null (not set by hand) is 「自动」, or 「0」 for 曝光. */
export function proLabel(c, value) {
  if (value == null) return c.key === 'ev' ? '0' : '自动';
  if (c.key === 'ev') { const r = Math.round(value * 10) / 10; return r > 0 ? `+${r.toFixed(1)}` : r < 0 ? r.toFixed(1) : '0'; }
  if (c.key === 'shutter') return shutterLabel(value);
  if (c.key === 'iso') return `ISO ${Math.round(value)}`;
  if (c.key === 'wb') return c.names?.[proSnap(c, value)] || `${Math.round(value)}K`;
  if (!c.metres) return String(Math.round(proPos(c, value) * 100));
  if (value >= FAR) return '无限远';
  if (value < 0.995) return `${Math.round(value * 100)} 厘米`;
  return `${value < 10 ? +value.toFixed(1) : Math.round(value)} 米`;
}

/** Everything automatic. */
export const proAuto = () => ({ ev: null, shutter: null, iso: null, wb: null, focus: null });

/** Where an item starts when it is taken off automatic: what the camera is using now, else a middling value. */
export function proStart(c, settings = {}) {
  const s = settings || {};
  const now = { ev: 0, shutter: s.exposureTime > 0 ? s.exposureTime / UNIT : 1 / 60, iso: s.iso > 0 ? s.iso : 200, wb: s.colorTemperature > 0 ? s.colorTemperature : 5500,
    focus: num(s.focusDistance) && s.focusDistance >= c.min ? s.focusDistance : c.metres ? 1 : (c.min + c.max) / 2 }[c.key];
  return proSnap(c, now);
}

/**
 * Set one item by hand. A camera has one switch for the exposure (exposureMode), so 快门 and 感光度
 * leave automatic together: the other one is pinned at what the camera is using now.
 */
export function proSet(controls, state, key, value, settings) {
  const by = index(controls), c = by[key];
  if (!c || !num(value)) return state;
  const next = { ...state, [key]: proSnap(c, value) };
  if (key === 'ev' && Math.abs(next.ev) < 1e-6) next.ev = null;
  const other = { shutter: 'iso', iso: 'shutter' }[key];
  if (other && by[other] && next[other] == null) next[other] = proStart(by[other], settings);
  return next;
}

/** One item back to automatic (快门 and 感光度 go back together). */
export function proClear(state, key) {
  return key === 'shutter' || key === 'iso' ? { ...state, shutter: null, iso: null } : { ...state, [key]: null };
}

/** 曝光补偿 does nothing while the exposure is set by hand. */
export const proIdle = (state, key) => key === 'ev' && (state.shutter != null || state.iso != null);

/** The state for another camera: what it cannot do is dropped, the rest moved into its range. */
export function proCarry(controls, state, settings) {
  const by = index(controls), next = proAuto();
  for (const k of PRO_KEYS) if (by[k] && state[k] != null) next[k] = proSnap(by[k], state[k]);
  if (next.ev != null && Math.abs(next.ev) < 1e-6) next.ev = null;
  for (const [a, b] of [['shutter', 'iso'], ['iso', 'shutter']]) if (next[a] != null && by[b] && next[b] == null) next[b] = proStart(by[b], settings);
  return next;
}

/**
 * What to hand to track.applyConstraints({ advanced }): one set per switch of the camera, so that
 * one it cannot take does not hold back the others.
 */
export function proConstraints(controls, state) {
  const by = index(controls), sets = [];
  const exp = by.shutter || by.iso;
  if (exp) {
    /** @type {{exposureMode:string, exposureTime?:number, iso?:number}} */
    const set = { exposureMode: state.shutter != null || state.iso != null ? 'manual' : exp.auto };
    if (by.shutter && state.shutter != null) set.exposureTime = quant(state.shutter * UNIT, by.shutter.dev);
    if (by.iso && state.iso != null) set.iso = quant(state.iso, by.iso.dev);
    sets.push(set);
  }
  if (by.ev) sets.push({ exposureCompensation: quant(state.ev ?? 0, by.ev) });
  if (by.wb) sets.push(state.wb != null ? { whiteBalanceMode: 'manual', colorTemperature: by.wb.stops ? proSnap(by.wb, state.wb) : quant(state.wb, by.wb) } : { whiteBalanceMode: by.wb.auto });
  if (by.focus) sets.push(state.focus != null ? { focusMode: 'manual', focusDistance: proSnap(by.focus, state.focus) } : { focusMode: by.focus.auto });
  return sets;
}

const MODE = { shutter: 'exposureMode', iso: 'exposureMode', wb: 'whiteBalanceMode', focus: 'focusMode' };
// what a camera calls "by itself". Set by hand is 'manual', but Chrome on Android reports a hand-set exposure as 'none'
const onAuto = (mode) => mode === 'continuous' || mode === 'single-shot';

/** Items asked to be manual that the camera says it left on automatic (track.getSettings() after applying). */
export function proRefused(controls, state, settings = {}) {
  const by = index(controls), s = settings || {};
  return PRO_KEYS.filter((k) => MODE[k] && by[k] && state[k] != null && onAuto(s[MODE[k]]));
}

/**
 * Items that were set by hand on this camera (`held`), are wanted on automatic again, and that the
 * camera still reports as set by hand after being told. Chrome on Android never lets go of a colour
 * temperature once it was given one: only opening the camera anew brings its own white balance back.
 */
export function proStuck(controls, state, settings = {}, held = []) {
  const by = index(controls), s = settings || {};
  return [...held].filter((k) => MODE[k] && by[k] && state[k] == null && typeof s[MODE[k]] === 'string' && !onAuto(s[MODE[k]]));
}

/**
 * What the camera made of it. A camera with only a few white balances of its own takes the nearest
 * one and reports that (Chrome on Android: asked for 5500K, it says 5000K): show what it chose.
 * Nothing else is taken from the report: an exposure time read back right after it was set can be an old one.
 */
export function proTook(controls, state, settings = {}) {
  const c = index(controls).wb, t = settings?.colorTemperature;
  if (!c || state.wb == null || !num(t) || t <= 0 || onAuto(settings?.whiteBalanceMode)) return state;
  const wb = c.stops ? proSnap(c, t) : t; // a named setting, or the kelvins as the camera says them
  return Math.abs(wb - t) > 1 || wb < (c.stops ? 0 : c.min) || wb > (c.stops ? Infinity : c.max) || Math.abs(wb - state.wb) < 1 ? state : { ...state, wb };
}

/**
 * One camera's manual settings. `track` is a MediaStreamTrack, or anything with getCapabilities /
 * getSettings / applyConstraints. Changes go to the camera one at a time; while one is on its way
 * only the latest state waits. Nothing is ever sent to a camera whose settings were never touched.
 */
export class ProCamera {
  /** @param {{onChange?:(why?:{refused?:string[], failed?:boolean})=>void}} [o] called whenever controls or state changed */
  constructor({ onChange } = {}) {
    this.track = null; this.controls = []; this.state = proAuto();
    this.onChange = onChange || (() => {});
    this.sending = null; this.dirty = false;
    this.held = new Set(); // what was set by hand on this camera
  }
  get supported() { return this.controls.length > 0; }
  /** Is anything set by hand? */
  get manual() { return PRO_KEYS.some((k) => this.state[k] != null); }
  control(key) { return this.controls.find((c) => c.key === key) || null; }
  settings() { try { return this.track?.getSettings?.() || {}; } catch { return {}; } }

  /** A camera was opened (or closed: null). What was set by hand carries over where this camera can do it. */
  attach(track) {
    this.track = track || null;
    this.held = new Set();
    let caps = {};
    try { caps = this.track?.getCapabilities?.() || {}; } catch { /* a camera that does not say: no controls */ }
    this.controls = this.track && typeof this.track.applyConstraints === 'function' ? proControls(caps) : [];
    this.state = proCarry(this.controls, this.state, this.settings());
    this.onChange();
    return this.manual ? this.flush() : Promise.resolve(true);
  }
  set(key, value) { return this.change(proSet(this.controls, this.state, key, value, this.settings())); }
  /** One item back to automatic. */
  auto(key) { return this.change(proClear(this.state, key)); }
  /** Everything back to automatic. */
  reset() { return this.change(proAuto()); }
  /** The camera would not let go of these (proStuck) and cannot be opened anew just now: show what it holds. Nothing is sent. */
  keep(keys) {
    const s = this.settings(), was = { shutter: s.exposureTime / UNIT, iso: s.iso, wb: s.colorTemperature, focus: s.focusDistance };
    for (const k of keys) { const c = this.control(k); if (c && was[k] > 0) this.state = { ...this.state, [k]: proSnap(c, was[k]) }; }
    this.onChange();
  }
  change(next) {
    if (PRO_KEYS.every((k) => next[k] === this.state[k])) return Promise.resolve(true);
    this.state = next;
    this.onChange();
    return this.flush();
  }
  flush() {
    this.dirty = true;
    if (!this.sending) this.sending = this.pump();
    return this.sending;
  }
  async pump() {
    let ok = true;
    await null; // `sending` is set before the first pass
    try {
      while (this.dirty && this.track) {
        this.dirty = false;
        const track = this.track, want = this.state, sets = proConstraints(this.controls, want);
        if (!sets.length) break;
        try { await track.applyConstraints({ advanced: sets }); } catch (e) {
          ok = false;
          if (track !== this.track) continue;
          if (!PRO_KEYS.some((k) => want[k] != null)) break; // even automatic was refused: leave the camera alone
          this.state = proAuto(); this.dirty = true; // do not leave it half set
          this.onChange({ failed: true });
          continue;
        }
        if (track !== this.track || this.dirty) continue;
        // a camera may skip a set it cannot take without saying so: believe what it reports
        const now = this.settings();
        for (const k of PRO_KEYS) if (want[k] != null) this.held.add(k);
        const refused = proRefused(this.controls, want, now);
        if (refused.length) {
          ok = false;
          for (const k of refused) this.state = proClear(this.state, k);
          this.dirty = true; // and ask for what now shows: nothing may stay set by hand behind an 「自动」
          this.onChange({ refused });
          continue;
        }
        const stuck = proStuck(this.controls, want, now, this.held);
        for (const k of [...this.held]) if (want[k] == null && !stuck.includes(k)) this.held.delete(k);
        if (stuck.length) { ok = false; this.onChange({ stuck }); continue; } // the page opens the camera anew, or calls keep()
        const took = proTook(this.controls, want, now);
        if (took !== want) { this.state = took; this.onChange(); }
      }
    } finally { this.sending = null; }
    return ok;
  }
}

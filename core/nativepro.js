// 安卓 App 自己的相机（NativeCamera.kt）的「专业」：壳只报手机相机的原始数字、只收原始数字，换算都在这里，
// 这样专业模式（core/procam.js）不用知道画面是浏览器的相机还是壳的相机。
// Pure JS. The app reports what its camera can do in the phone's own units ("opened".pro):
//   { manual, ae: [modes], af: [modes], awb: [modes], ev: {min, max, step}, time: {min, max} (ns),
//     iso: {min, max}, near (dioptres), calibration (0 = the focus scale is not in dioptres) }
// and takes {time (ns), iso, ev (steps), awb (mode), focus (dioptres, -1 = automatic)}. Here that is
// turned into what a browser's camera says and takes (getCapabilities / applyConstraints / getSettings).
import { PRO_FAR } from './procam.js';

const NS = 1e5; // nanoseconds in one exposureTime unit (100 µs)
const OFF = 0, AWB_AUTO = 1, AF_CONTINUOUS = 4;
const MODES = ['continuous', 'manual'];
/**
 * The phone's fixed white balance settings (android.control.awbMode), by the light they are made for.
 * The phone's maker tuned them; a temperature of our own would need this sensor's colour tables.
 * The kelvin are Lightroom's for the settings of the same names. They are not shown (the name is):
 * they put the settings in order and say which one a temperature set on another camera becomes.
 */
export const NATIVE_WB = [
  { mode: 2, value: 2850, name: '白炽灯' },
  { mode: 3, value: 3800, name: '荧光灯' },
  { mode: 5, value: 5500, name: '日光' },
  { mode: 6, value: 6500, name: '阴天' },
  { mode: 8, value: 7500, name: '阴影' },
];
const SCALE = 100; // a focus scale that is not in dioptres is shown as 0…100, nearest first

const num = (v) => typeof v === 'number' && Number.isFinite(v);
const has = (list, v) => Array.isArray(list) && list.includes(v);
const range = (r) => (r && num(r.min) && num(r.max) && r.max > r.min ? r : null);
const exposure = (p) => (p?.manual && has(p.ae, OFF) && range(p.time) && p.time.min > 0 && range(p.iso) && p.iso.min > 0 ? p : null);
const presets = (p) => (has(p?.awb, AWB_AUTO) ? NATIVE_WB.filter((x) => p.awb.includes(x.mode)) : []);
const focus = (p) => (p?.manual && has(p.af, OFF) && has(p.af, AF_CONTINUOUS) && num(p.near) && p.near > 0 ? p : null);
const metres = (p) => p.calibration > 0;

/** What the app's camera can do, in the words of MediaStreamTrack.getCapabilities(). */
export function nativeProCaps(p) {
  const caps = {};
  if (!p || typeof p !== 'object') return caps;
  const ev = range(p.ev);
  if (ev && ev.step > 0) caps.exposureCompensation = { min: ev.min * ev.step, max: ev.max * ev.step, step: ev.step };
  if (exposure(p)) {
    caps.exposureMode = MODES;
    caps.exposureTime = { min: p.time.min / NS, max: p.time.max / NS, step: 0 };
    caps.iso = { min: p.iso.min, max: p.iso.max, step: 1 };
  }
  const wb = presets(p);
  if (wb.length > 1) {
    caps.whiteBalanceMode = MODES;
    caps.whiteBalancePresets = wb.map(({ value, name }) => ({ value, name }));
  }
  if (focus(p)) {
    caps.focusMode = MODES;
    caps.focusDistance = metres(p) ? { min: 1 / p.near, max: PRO_FAR * 20, step: 0 } : { min: 0, max: SCALE, step: 1 };
  }
  return caps;
}

/**
 * The message for the app from what applyConstraints was handed ({advanced: sets}). Always the
 * whole state: what is not asked to be manual goes back to automatic.
 * @param {object} p "opened".pro
 * @param {object[]} sets
 * @param {{time?:number, iso?:number}} [now] what the camera is using, for the half of the exposure that was not given
 */
export function nativeProCommand(p, sets, now = {}) {
  const want = Object.assign({}, ...(Array.isArray(sets) ? sets : []));
  const out = { time: 0, iso: 0, ev: 0, awb: AWB_AUTO, focus: -1 };
  if (!p) return out;
  if (want.exposureMode === 'manual' && exposure(p)) {
    const time = num(want.exposureTime) ? want.exposureTime * NS : now?.time, iso = num(want.iso) ? want.iso : now?.iso;
    if (time > 0 && iso > 0) {
      out.time = Math.round(Math.min(Math.max(time, p.time.min), p.time.max));
      out.iso = Math.round(Math.min(Math.max(iso, p.iso.min), p.iso.max));
    }
  }
  const ev = range(p.ev);
  if (ev && ev.step > 0 && num(want.exposureCompensation)) out.ev = Math.min(Math.max(Math.round(want.exposureCompensation / ev.step), ev.min), ev.max);
  const wb = presets(p);
  if (want.whiteBalanceMode === 'manual' && num(want.colorTemperature) && wb.length) {
    out.awb = wb.reduce((a, b) => (Math.abs(b.value - want.colorTemperature) < Math.abs(a.value - want.colorTemperature) ? b : a)).mode;
  }
  if (want.focusMode === 'manual' && num(want.focusDistance) && focus(p)) {
    const d = metres(p) ? (want.focusDistance >= PRO_FAR ? 0 : 1 / Math.max(want.focusDistance, 1e-3)) : p.near * (1 - want.focusDistance / SCALE);
    out.focus = +Math.min(Math.max(d, 0), p.near).toFixed(4);
  }
  return out;
}

/**
 * What the camera is doing, in the words of MediaStreamTrack.getSettings().
 * @param {object} p "opened".pro
 * @param {{time?:number, iso?:number, focus?:number, f?:number, mm?:number}} [now] the app's latest report (ns, ISO, dioptres; aperture and focal length of the lens in use)
 * @param {{exp?:boolean, awb?:number, focus?:boolean}} [applied] the app's answer to the last command
 */
export function nativeProSettings(p, now = {}, applied = {}) {
  const s = {}, n = now || {}, a = applied || {};
  if (!p) return s;
  if (n.f > 0) s.aperture = n.f; // (these two only the app says)
  if (n.mm > 0) s.focalLength = n.mm;
  if (exposure(p)) {
    s.exposureMode = a.exp ? 'manual' : 'continuous';
    if (n.time > 0) s.exposureTime = n.time / NS;
    if (n.iso > 0) s.iso = n.iso;
  }
  if (presets(p).length > 1) {
    const set = NATIVE_WB.find((x) => x.mode === a.awb);
    s.whiteBalanceMode = set ? 'manual' : 'continuous';
    if (set) s.colorTemperature = set.value;
  }
  if (focus(p)) {
    s.focusMode = a.focus ? 'manual' : 'continuous';
    if (num(n.focus) && n.focus >= 0) s.focusDistance = metres(p) ? (n.focus > 1 / (PRO_FAR * 20) ? 1 / n.focus : PRO_FAR * 20) : Math.min(Math.max(SCALE * (1 - n.focus / p.near), 0), SCALE);
  }
  return s;
}

/**
 * Where a place in the upright picture lies on the sensor, the way the app takes it (both 0..1 from the left and the
 * top): the sensor's picture is turned clockwise by `rotation` degrees to stand upright.
 */
export function sensorPoint({ x, y }, rotation) {
  const turn = (((rotation || 0) % 360) + 360) % 360;
  return turn === 90 ? { x: y, y: 1 - x } : turn === 180 ? { x: 1 - x, y: 1 - y } : turn === 270 ? { x: 1 - y, y: x } : { x, y };
}

/**
 * The app's camera as something ProCamera can hold in place of a MediaStreamTrack.
 * @param {object} p "opened".pro (missing in apps before the one with 专业: nothing is offered)
 * @param {(m:object)=>void} post sends a message to the app
 * @param {number} [wait] ms the app has to answer a command
 */
export function nativeProTrack(p, post, wait = 3000) {
  let seq = 0, now = {}, applied = {}, closed = false;
  const waiting = new Map();
  return {
    getCapabilities: () => nativeProCaps(p),
    getSettings: () => (closed ? {} : nativeProSettings(p, now, applied)),
    applyConstraints({ advanced } = {}) {
      return new Promise((ok, no) => {
        if (closed) { ok(); return; }
        const n = ++seq, timer = setTimeout(() => { waiting.delete(n); no(new Error('the app did not answer')); }, wait);
        waiting.set(n, (m) => { clearTimeout(timer); if (m.ok) { applied = m; ok(); } else no(new Error(m.msg || 'refused')); });
        post({ cmd: 'pro', seq: n, ...nativeProCommand(p, advanced, now) });
      });
    },
    /** A message from the app: {t:'now', time, iso, focus, f, mm} or the answer to a command {t:'pro', seq, ok, exp, awb, focus}. */
    told(m) {
      if (m?.t === 'now') now = m;
      else if (m?.t === 'pro') { const f = waiting.get(m.seq); waiting.delete(m.seq); f?.(m); }
    },
    /** The camera is being closed: nothing more is sent, and what was on its way counts as done (the next camera gets the settings). */
    close() {
      closed = true;
      for (const f of waiting.values()) f({ ok: true });
      waiting.clear();
    },
  };
}

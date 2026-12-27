// 拍到 core — colour presets that go with pose templates.
// applyColor works on raw RGBA pixels (for the saved photo). The viewfinder runs the same
// maths in a WebGL shader (colorParams); cssFilter is the fallback when WebGL is missing.
// Lightroom presets (addLook) sit in the same list: they are drawn by core/lrlook.js instead,
// from the preset's own Lightroom settings. So do the LUTs the user imported: a LUT is a preset
// that sets nothing but its profile (core/lutprofile.js).
import { compileLook, compileLookSteps, applyLook } from './lrlook.js';
import { profilesVersion } from './lutprofile.js';

export const PRESETS = {
  natural: { name: '原色' },
  clear: { name: '清透', exposure: 0.08, contrast: 0.06, saturation: 0.06, warmth: -0.05 },
  cream: { name: '奶油', exposure: 0.1, contrast: -0.08, saturation: -0.1, warmth: 0.1, fade: 0.06 },
  film: { name: '胶片', contrast: -0.04, saturation: -0.15, warmth: 0.08, fade: 0.1, vignette: 0.25 },
  japan: { name: '日系', exposure: 0.14, contrast: -0.14, saturation: -0.2, warmth: -0.06, tint: 0.03, fade: 0.12 },
  warm: { name: '暖阳', contrast: 0.06, saturation: 0.1, warmth: 0.2, vignette: 0.2 },
  hk: { name: '港风', contrast: 0.15, saturation: 0.12, warmth: 0.1, tint: -0.04, vignette: 0.3 },
  // Black and white family. mix = how much each colour channel counts toward grey
  // (like a lens filter on B&W film), tone = colour tint on the midtones, grain = film noise.
  mono: { name: '黑白', mono: true, contrast: 0.12 },
  monoHigh: { name: '高反差黑白', mono: true, contrast: 0.38, exposure: 0.02, vignette: 0.18 },
  monoSoft: { name: '柔和黑白', mono: true, contrast: -0.12, exposure: 0.06, fade: 0.1 },
  monoFilm: { name: '胶片黑白', mono: true, contrast: 0.16, fade: 0.08, grain: 0.22, vignette: 0.28 },
  monoRed: { name: '红滤镜黑白', mono: true, mix: [0.62, 0.32, 0.06], contrast: 0.22 },
  monoMatte: { name: '哑光黑白', mono: true, contrast: 0.04, fade: 0.22 },
  monoSepia: { name: '棕调黑白', mono: true, contrast: 0.08, tone: [26, 10, -18], fade: 0.06 },
  monoCool: { name: '冷调黑白', mono: true, contrast: 0.14, tone: [-10, 0, 16] },
};

/** Ids of the black-and-white presets, in menu order. */
export const MONO_PRESETS = Object.keys(PRESETS).filter((id) => PRESETS[id].mono);

const LUMA = [0.2126, 0.7152, 0.0722];
const COLOUR_PRESETS = Object.keys(PRESETS).filter((id) => id !== 'natural' && !PRESETS[id].mono);
/** 原色, the Lightroom presets (built-in first, then imported), the LUTs, the black-and-white family, the colour looks. */
const baseOrder = () => {
  const lr = Object.keys(PRESETS).filter((id) => PRESETS[id].lr), kind = (id) => (PRESETS[id].lut ? 2 : PRESETS[id].imported ? 1 : 0);
  return ['natural', ...[0, 1, 2].flatMap((k) => lr.filter((id) => kind(id) === k)), ...MONO_PRESETS, ...COLOUR_PRESETS];
};

// ---------- Lightroom presets ----------
const compiled = new Map(); // preset id -> look, made the first time it is drawn
let tablesAt = 0;
/** What was compiled so far. A preset that names a profile is worked out again when the tables on this phone change. */
function made() {
  if (tablesAt !== profilesVersion()) {
    tablesAt = profilesVersion();
    for (const id of [...compiled.keys()]) if (PRESETS[id]?.lr?.look) compiled.delete(id);
  }
  return compiled;
}

/**
 * Put a Lightroom preset into the filter list.
 * @param {string} id letters, digits and dashes (it ends up in file names)
 * @param {{name?:string, settings:object, curves?:object, look?:object|null}} parsed from parseLrPreset
 * @param {{imported?:boolean, lut?:boolean}} [o] imported = added by the user on this phone (can be removed);
 *   lut = it is a LUT: nothing but its colour table (parsed.look names it, core/lutprofile.js)
 */
export function addLook(id, parsed, { imported = false, lut = false } = {}) {
  PRESETS[id] = {
    name: String(parsed.name || '').trim() || '未命名预设',
    lr: { settings: parsed.settings || {}, curves: parsed.curves || {}, look: parsed.look || null },
    imported, lut,
  };
  compiled.delete(id);
  return id;
}

/** Take a Lightroom preset out of the list again. The built-in looks cannot be removed. */
export function removeLook(id) {
  if (!PRESETS[id]?.lr) return false;
  delete PRESETS[id];
  compiled.delete(id);
  return true;
}

/** The compiled look of a Lightroom preset (see core/lrlook.js), or null for every other preset. */
export function lookOf(preset) {
  const id = typeof preset === 'string' ? preset : null;
  const p = id ? PRESETS[id] : preset;
  if (!p?.lr) return null;
  if (id && made().has(id)) return compiled.get(id);
  const look = compileLook(p.lr);
  if (id) compiled.set(id, look);
  return look;
}

/**
 * Compiles the Lightroom presets that have not been used yet, a slice at a time (a generator: every step is well under
 * a millisecond), so that the first tap on one does not have to wait for its colour table.
 */
export function* warmLooks() {
  for (const id of Object.keys(PRESETS)) {
    const p = PRESETS[id], at = profilesVersion();
    if (!p?.lr || p.lut || made().has(id)) continue; // a LUT is quickly made, and there may be hundreds of them
    const look = yield* compileLookSteps(p.lr);
    if (PRESETS[id] === p && !compiled.has(id) && (at === profilesVersion() || !p.lr.look)) compiled.set(id, look); // not removed or replaced in the meantime, nor its table
  }
}

const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

/**
 * The numbers applyColor uses for a preset. The live viewfinder shader (web/viewfinder.js)
 * uses the same numbers, so what you see before shooting is what gets saved.
 */
export function colorParams(preset) {
  const p = typeof preset === 'string' ? PRESETS[preset] || {} : preset || {};
  return {
    ex: 1 + (p.exposure || 0) * 2.2,
    c: 1 + (p.contrast || 0) * 1.6,
    s: 1 + (p.saturation || 0),
    wr: (p.warmth || 0) * 40,
    ti: (p.tint || 0) * 40,
    fade: (p.fade || 0) * 90,
    vig: p.vignette || 0,
    mono: p.mono ? 1 : 0,
    mix: p.mix || LUMA,
    tone: p.tone || null,
    grain: p.grain || 0,
  };
}

/**
 * Film grain: a fixed noise value per pixel (-0.5..0.5), so the same photo always looks the
 * same. The viewfinder tiles a 256×256 texture of these values over the screen.
 */
export function grainNoise(x, y) {
  let n = Math.imul(x, 73856093) ^ Math.imul(y, 19349663);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n >>> 8) & 255) / 255 - 0.5;
}
/** Long side from which on the grain is drawn in larger dots: a photo of 12 million pixels then shows the grain the viewfinder and the editor (at most this large) show, not a dust too fine to be seen. */
const GRAIN_LONG = 2048;
/** The grain for a picture of this size. */
export function grainFor(w, h) {
  const k = GRAIN_LONG / Math.max(w, h);
  return k >= 1 ? grainNoise : (x, y) => grainNoise(Math.floor(x * k), Math.floor(y * k));
}

/**
 * Apply a preset in place.
 * @param {Uint8ClampedArray|number[]} px RGBA
 * @param {number} w
 * @param {number} h
 * @param {object|string} preset
 */
export function applyColor(px, w, h, preset) {
  const look = lookOf(preset);
  if (look) return applyLook(px, w, h, look, grainFor(w, h));
  const { ex, c, s, wr, ti, fade, vig, mono, mix, tone, grain } = colorParams(preset);
  const cx = w / 2, cy = h / 2, rmax = Math.hypot(cx, cy) || 1, noise = grainFor(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let r = px[i] * ex, g = px[i + 1] * ex, b = px[i + 2] * ex;
      if (mono) { const m = mix[0] * r + mix[1] * g + mix[2] * b; r = g = b = m; }
      r = (r - 128) * c + 128; g = (g - 128) * c + 128; b = (b - 128) * c + 128;
      if (!mono) {
        const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        r = l + (r - l) * s; g = l + (g - l) * s; b = l + (b - l) * s;
      }
      r += wr; b -= wr; g += ti; r -= ti * 0.3; b -= ti * 0.3;
      if (fade) { // lift the shadows
        r += fade * (1 - clamp255(r) / 255) * 0.5;
        g += fade * (1 - clamp255(g) / 255) * 0.5;
        b += fade * (1 - clamp255(b) / 255) * 0.5;
      }
      if (vig) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / rmax;
        const k = 1 - vig * Math.max(0, d - 0.45) * 1.6;
        r *= k; g *= k; b *= k;
      }
      if (tone) { // strongest in the midtones
        const m = clamp255(r) / 255, k = 4 * m * (1 - m);
        r += tone[0] * k; g += tone[1] * k; b += tone[2] * k;
      }
      if (grain) { const d = noise(x, y) * grain * 70; r += d; g += d; b += d; }
      px[i] = clamp255(r); px[i + 1] = clamp255(g); px[i + 2] = clamp255(b);
    }
  }
  return px;
}

/**
 * Filter order for the camera's filter strip. The user sorts it by long-pressing: each
 * long-press moves that filter to the very front ("置前"), so long-pressing C, then B,
 * then A gives A B C …. After those: the template's recommended one, then the rest
 * (原色, the Lightroom presets, the black-and-white family, then the colour looks).
 * @param {string[]} pinned ids, most recent first
 * @param {string} [recommended]
 * @returns {string[]}
 */
export function presetOrder(pinned = [], recommended) {
  const ids = baseOrder();
  const out = [];
  for (const id of [...pinned, recommended, ...ids]) if (id && PRESETS[id] && !out.includes(id)) out.push(id);
  return out;
}

/** Move a filter to the very front. Returns the new list (front first). */
export function pinPreset(pinned = [], id) {
  if (!PRESETS[id]) return pinned.slice();
  return [id, ...pinned.filter((p) => p !== id)];
}

/** CSS filter string approximating the preset for the live viewfinder. */
export function cssFilter(preset) {
  let p = typeof preset === 'string' ? PRESETS[preset] || {} : preset || {};
  if (p.lr) { // only the broad strokes: brightness, contrast, colour strength
    const v = (k) => Number(p.lr.settings[k]) || 0;
    p = { exposure: v('Exposure2012') / 4, contrast: v('Contrast2012') / 400, saturation: (v('Saturation') + v('Vibrance') / 2) / 100 };
  }
  const parts = [];
  if (p.exposure) parts.push(`brightness(${(1 + p.exposure * 1.6).toFixed(2)})`);
  if (p.contrast) parts.push(`contrast(${(1 + p.contrast * 1.6).toFixed(2)})`);
  if (p.mono) parts.push('grayscale(1)');
  else if (p.saturation) parts.push(`saturate(${Math.max(0, 1 + p.saturation).toFixed(2)})`);
  if (p.tone) {
    const [tr, , tb] = p.tone;
    if (tr > tb) parts.push(`sepia(${Math.min(1, (tr - tb) / 60).toFixed(2)})`);
    else parts.push(`sepia(0.2) hue-rotate(${Math.round(160 + (tb - tr))}deg) saturate(0.6)`);
  }
  if (p.warmth > 0) parts.push(`sepia(${(p.warmth * 1.2).toFixed(2)})`);
  if (p.warmth < 0) parts.push(`hue-rotate(${(p.warmth * 40).toFixed(0)}deg)`);
  if (p.fade) parts.push(`contrast(${(1 - p.fade).toFixed(2)})`);
  return parts.join(' ') || 'none';
}

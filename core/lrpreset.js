// 拍到 core — reads a Lightroom preset file into plain numbers.
// Accepts the text of an .xmp preset, the text of an old .lrtemplate preset, or the raw
// bytes of a file that carries an XMP packet inside it (.dng presets, edited photos).
// The result is what core/lrlook.js turns into a look; nothing here draws anything.

/** Every setting the look engine understands, with the value that means "no change". */
export const LR_DEFAULTS = {
  Exposure2012: 0, Contrast2012: 0, Highlights2012: 0, Shadows2012: 0, Whites2012: 0, Blacks2012: 0,
  Texture: 0, Clarity2012: 0, Dehaze: 0, Vibrance: 0, Saturation: 0,
  IncrementalTemperature: 0, IncrementalTint: 0,
  ParametricShadows: 0, ParametricDarks: 0, ParametricLights: 0, ParametricHighlights: 0,
  ParametricShadowSplit: 25, ParametricMidtoneSplit: 50, ParametricHighlightSplit: 75,
  SplitToningShadowHue: 0, SplitToningShadowSaturation: 0, SplitToningHighlightHue: 0, SplitToningHighlightSaturation: 0,
  SplitToningBalance: 0, ColorGradeMidtoneHue: 0, ColorGradeMidtoneSat: 0, ColorGradeGlobalHue: 0, ColorGradeGlobalSat: 0,
  ColorGradeShadowLum: 0, ColorGradeMidtoneLum: 0, ColorGradeHighlightLum: 0, ColorGradeGlobalLum: 0, ColorGradeBlending: 50,
  GrainAmount: 0, GrainSize: 25, GrainFrequency: 50,
  PostCropVignetteAmount: 0, PostCropVignetteMidpoint: 50, PostCropVignetteFeather: 50, PostCropVignetteRoundness: 0,
  PostCropVignetteStyle: 1, PostCropVignetteHighlightContrast: 0,
};
export const HSL_BANDS = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'];
for (const kind of ['Hue', 'Saturation', 'Luminance']) for (const b of HSL_BANDS) LR_DEFAULTS[`${kind}Adjustment${b}`] = 0;

const CURVES = ['ToneCurvePV2012', 'ToneCurvePV2012Red', 'ToneCurvePV2012Green', 'ToneCurvePV2012Blue'];
// Settings that change the picture but that this engine does not draw. Listed to the user on import.
/** Sharpening and noise reduction: kept when reading a preset (the edit page draws them, see lrextra.js). */
export const LR_DETAIL_DEFAULTS = {
  Sharpness: 0, SharpenRadius: 1, SharpenDetail: 25, SharpenEdgeMasking: 0,
  LuminanceSmoothing: 0, LuminanceNoiseReductionDetail: 50, LuminanceNoiseReductionContrast: 0, ColorNoiseReduction: 0,
};
const NOT_DRAWN = {
  PerspectiveVertical: '几何校正', PerspectiveHorizontal: '几何校正', LensProfileEnable: '镜头校正',
  ConvertToGrayscale: '黑白混合', RedHue: '相机校准', GreenHue: '相机校准', BlueHue: '相机校准',
  RedSaturation: '相机校准', GreenSaturation: '相机校准', BlueSaturation: '相机校准', ShadowTint: '相机校准',
};

const decodeXml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');

/** Pull the XMP packet out of a binary file (DNG, JPEG). Returns '' when there is none. */
export function xmpFromBytes(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const find = (needle, from) => {
    outer: for (let i = from; i <= u8.length - needle.length; i++) {
      for (let j = 0; j < needle.length; j++) if (u8[i + j] !== needle.charCodeAt(j)) continue outer;
      return i;
    }
    return -1;
  };
  let best = '';
  for (let at = 0; ;) {
    const a = find('<x:xmpmeta', at);
    if (a < 0) break;
    const b = find('</x:xmpmeta>', a);
    if (b < 0) break;
    const text = new TextDecoder('utf-8').decode(u8.subarray(a, b + 12));
    if (/crs:/.test(text) && text.length > best.length) best = text;
    at = b + 12;
  }
  return best;
}

function curvePoints(list) {
  const pts = [];
  for (const item of list) {
    const m = String(item).match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
    if (m) pts.push([+m[1], +m[2]]);
  }
  pts.sort((p, q) => p[0] - q[0]);
  return pts;
}
const isIdentityCurve = (pts) => !pts || pts.length < 2 || pts.every(([x, y]) => x === y);

function fromXmp(full) {
  // the built-in profile ("Look") is its own block with its own crs:Name / crs:Amount
  let look = null;
  const lk = full.match(/<crs:Look>([\s\S]*?)<\/crs:Look>/);
  if (lk) {
    const n = lk[1].match(/crs:Name\s*=\s*"([^"]*)"/), a = lk[1].match(/crs:Amount\s*=\s*"([^"]*)"/);
    if (n && n[1]) look = { name: decodeXml(n[1]), amount: a ? +a[1] : 1 };
  }
  const text = full.replace(/<crs:Look>[\s\S]*?<\/crs:Look>/g, '');
  const raw = {};
  // settings written as attributes: crs:Exposure2012="+0.50"
  for (const m of text.matchAll(/\bcrs:([A-Za-z0-9_]+)\s*=\s*"([^"]*)"/g)) if (!(m[1] in raw)) raw[m[1]] = decodeXml(m[2]);
  // settings written as elements: <crs:Exposure2012>+0.50</crs:Exposure2012>
  for (const m of text.matchAll(/<crs:([A-Za-z0-9_]+)>([^<]*)<\/crs:\1>/g)) if (!(m[1] in raw)) raw[m[1]] = decodeXml(m[2].trim());
  const curves = {};
  for (const k of CURVES) {
    const m = text.match(new RegExp(`<crs:${k}>([\\s\\S]*?)</crs:${k}>`));
    if (m) curves[k] = curvePoints([...m[1].matchAll(/<rdf:li[^>]*>([^<]*)<\/rdf:li>/g)].map((x) => x[1]));
  }
  const nm = text.match(/<crs:Name>[\s\S]*?<rdf:li[^>]*>([^<]*)<\/rdf:li>/);
  return { raw, curves, name: nm ? decodeXml(nm[1].trim()) : '', look };
}

function fromLrtemplate(text) {
  const raw = {}, curves = {};
  for (const m of text.matchAll(/\b([A-Za-z][A-Za-z0-9_]*)\s*=\s*(-?\d+(?:\.\d+)?|"[^"]*"|true|false)\s*,/g)) {
    if (!(m[1] in raw)) raw[m[1]] = m[2].replace(/^"|"$/g, '');
  }
  for (const k of CURVES) {
    const m = text.match(new RegExp(`\\b${k}\\s*=\\s*\\{([^}]*)\\}`));
    if (m) {
      const n = m[1].split(',').map((v) => parseFloat(v)).filter((v) => !Number.isNaN(v));
      const pts = [];
      for (let i = 0; i + 1 < n.length; i += 2) pts.push([n[i], n[i + 1]]);
      curves[k] = pts;
    }
  }
  // title is the name people see; internalName is often just an id
  const nm = text.match(/\btitle\s*=\s*"([^"]*)"/) || text.match(/internalName\s*=\s*"([^"]*)"/);
  return { raw, curves, name: nm ? nm[1] : '', look: null };
}

/**
 * @param {string|ArrayBuffer|Uint8Array} input preset file contents
 * @param {string} [fileName] used for the name when the file has none
 * @returns {{ok:true, name:string, settings:object, curves:object, look:{name:string,amount:number}|null, notes:string[]} | {ok:false, error:string}}
 */
export function parseLrPreset(input, fileName = '') {
  let text = '';
  if (typeof input === 'string') text = input;
  else {
    const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
    const head = new TextDecoder('utf-8').decode(u8.subarray(0, 4096));
    text = /<x:xmpmeta|<\?xpacket|^\s*s\s*=\s*\{/.test(head) ? new TextDecoder('utf-8').decode(u8) : xmpFromBytes(u8);
  }
  if (!text) return { ok: false, error: '这个文件里没有 Lightroom 的调色设置' };
  const isXmp = /<x:xmpmeta|<rdf:RDF/.test(text);
  if (!isXmp && !/^\s*s\s*=\s*\{/.test(text)) return { ok: false, error: '认不出这个文件，请选 Lightroom 导出的 .xmp / .dng / .lrtemplate 预设' };
  const { raw, curves, name, look } = isXmp ? fromXmp(text) : fromLrtemplate(text);

  const settings = {};
  let touched = 0;
  for (const table of [LR_DEFAULTS, LR_DETAIL_DEFAULTS]) for (const k of Object.keys(table)) {
    if (!(k in raw)) continue;
    const v = parseFloat(raw[k]);
    if (Number.isNaN(v)) continue;
    settings[k] = v;
    if (v !== table[k]) touched++;
  }
  // older process versions use other names for the same sliders
  const alias = { Exposure: 'Exposure2012', Contrast: 'Contrast2012', Clarity: 'Clarity2012' };
  for (const [from, to] of Object.entries(alias)) {
    if (!(to in settings) && from in raw && !Number.isNaN(parseFloat(raw[from]))) { settings[to] = parseFloat(raw[from]); if (settings[to]) touched++; }
  }
  const outCurves = {};
  for (const k of CURVES) if (!isIdentityCurve(curves[k])) { outCurves[k] = curves[k]; touched++; }
  const mono = /^(true|1)$/i.test(raw.ConvertToGrayscale || '') || /monochrome/i.test(raw.Treatment || '');
  if (mono) { settings.Mono = 1; touched++; }
  if (look) touched++;
  if (!touched) return { ok: false, error: '这个预设没有改动任何调色项' };

  const notes = [];
  const skipped = new Set();
  for (const [k, label] of Object.entries(NOT_DRAWN)) {
    if (k in raw && parseFloat(raw[k]) && k !== 'ConvertToGrayscale') skipped.add(label);
  }
  if (/MaskGroupBasedCorrections|GradientBasedCorrections|CircularGradientBasedCorrections|PaintBasedCorrections/.test(text)) skipped.add('局部调整（蒙版）');
  if (skipped.size) notes.push(`未套用：${[...skipped].join('、')}`);

  const clean = (name || fileName.replace(/\.[^.]+$/, '') || '导入的预设').replace(/\s+/g, ' ').trim().slice(0, 40);
  return { ok: true, name: clean, settings, curves: outCurves, look, notes, pv: raw.ProcessVersion || '' };
}

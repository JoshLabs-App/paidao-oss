// 拍到 core — telling what a picked "look" file is, and reading the kinds that carry a colour
// table: .cube, .3dl, and Lightroom / Camera Raw profiles (.xmp, or a .dng / photo with the
// packet inside). HaldCLUT pictures and .zip packs need the browser to open them, so the web
// layer (web/lutstore.js) does those; presets without a table are core/lrpreset.js.

import { parseCube, parse3dl } from './lut.js';
import { parseXmp, findProfileLut, altText, extractXmpPacket } from './xmp.js';
import { bytesToText } from './bytes.js';
import { LR_DEFAULTS, LR_DETAIL_DEFAULTS } from './lrpreset.js';
import { lookPoint } from './lrlook.js';
import { filterOf, detailPlan } from './lrextra.js';
import { applyColor, PRESETS } from './color.js';
import { profileTable, sampleProfile, lutOf } from './lutprofile.js';

/** "Folder/My Look.cube" → "My Look". */
export const baseName = (name) => String(name || '').replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').trim();
const extOf = (name) => String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || '';

/**
 * What a file is. The first bytes decide (a phone's file picker can hand over "document:1234"
 * or drop the extension); the name only settles text files that could be either.
 * @param {string} name
 * @param {Uint8Array} bytes
 * @returns {'zip'|'png'|'jpeg'|'tiff'|'xmp'|'lrtemplate'|'cube'|'3dl'|null}
 */
export function fileKind(name, bytes) {
  const b = bytes;
  if (!b || b.length < 4) return null;
  if (b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5)) return 'zip';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 0x2a)) return 'tiff'; // .dng, .tif
  const head = bytesToText(b.subarray(0, 4096));
  if (/<x:xmpmeta|<\?xpacket|<rdf:RDF/.test(head)) return 'xmp';
  if (/^\s*s\s*=\s*\{/.test(head)) return 'lrtemplate';
  const ext = extOf(name);
  if (ext === 'cube' || ext === '3dl') return ext;
  if (/^\s*(LUT_3D_SIZE|LUT_1D_SIZE|TITLE|DOMAIN_MIN)\b/m.test(head)) return 'cube';
  // .3dl: rows of whole numbers (a grid line, then triples), with or without keyword lines
  const rows = head.split(/\r\n|\n|\r/).map((l) => l.trim()).filter((l) => l && l[0] !== '#' && /^[\d\s]+$/.test(l));
  if (rows.length > 8 && rows.slice(1, 8).every((l) => /^\d+\s+\d+\s+\d+$/.test(l))) return '3dl';
  return null;
}

const CURVES = ['ToneCurvePV2012', 'ToneCurvePV2012Red', 'ToneCurvePV2012Green', 'ToneCurvePV2012Blue'];
/**
 * Sliders whose effect depends on a pixel's place or its neighbours, how far each goes, and the numbers that shape it.
 * No colour table can hold them: a profile that has them hands them over beside its table.
 */
const BESIDE = {
  Texture: [100], Clarity2012: [100],
  Sharpness: [150, 'SharpenRadius', 'SharpenDetail', 'SharpenEdgeMasking'],
  LuminanceSmoothing: [100, 'LuminanceNoiseReductionDetail', 'LuminanceNoiseReductionContrast'], ColorNoiseReduction: [100],
  PostCropVignetteAmount: [100, 'PostCropVignetteMidpoint', 'PostCropVignetteFeather', 'PostCropVignetteRoundness', 'PostCropVignetteStyle', 'PostCropVignetteHighlightContrast'],
  GrainAmount: [100, 'GrainSize', 'GrainFrequency'],
};
const PLAIN = { ...LR_DEFAULTS, ...LR_DETAIL_DEFAULTS }, LOCAL = ['MaskGroupBasedCorrections', 'GradientBasedCorrections', 'CircularGradientBasedCorrections', 'PaintBasedCorrections'];
/** The sliders and curves a profile carries besides its table: s and curves work on a colour alone, beside does not. */
function ownSettings(params) {
  const s = {}, curves = {}, beside = {};
  for (const k of Object.keys(PLAIN)) {
    const v = typeof params[k] === 'string' ? parseFloat(params[k]) : NaN;
    if (Number.isFinite(v) && v !== PLAIN[k]) s[k] = v;
  }
  for (const [k, [, ...shape]] of Object.entries(BESIDE)) for (const x of [k, ...shape]) {
    if (s[k] && x in s && x !== k) beside[x] = s[x];
    if (x !== k) delete s[x];
  }
  for (const k of Object.keys(BESIDE)) if (s[k]) { beside[k] = s[k]; delete s[k]; }
  for (const k of CURVES) {
    if (!Array.isArray(params[k])) continue;
    const pts = params[k].map((t) => String(t).match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/)).filter(Boolean).map((m) => [+m[1], +m[2]]).sort((p, q) => p[0] - q[0]);
    if (pts.length >= 2 && !pts.every(([x, y]) => x === y)) curves[k] = pts;
  }
  if (/^true$/i.test(String(params.ConvertToGrayscale ?? ''))) s.Mono = 1;
  return { s, curves, beside };
}
/**
 * A preset's sliders with those its profile has beside its table: the two add up, the profile's at the 数量 the preset
 * uses it at. (In Lightroom a profile's sliders go on top of the photo's own and are not shown.)
 * @param {Object<string,number>} settings
 * @param {Object<string,number>} [beside] from xmpProfile
 * @param {number} [amount] 1 = 100
 */
export function addBeside(settings, beside = {}, amount = 1) {
  const out = { ...settings };
  for (const [k, [top, ...shape]] of Object.entries(BESIDE)) {
    if (!beside[k]) continue;
    if (!out[k]) for (const x of shape) out[x] = beside[x] ?? PLAIN[x]; // the preset has none of its own: shaped as the profile's
    out[k] = Math.min(top, Math.max(-top, Math.round((out[k] || 0) + beside[k] * amount)));
  }
  return out;
}
const hasTable = (o) => !!o && typeof o === 'object' && ['RGBTable', 'LookTable'].some((k) => typeof o[k] === 'string' && o[k].trim());

/**
 * The colour table of a Lightroom profile, from the text of its XMP packet.
 *  · A profile file (.xmp made by Lightroom, Camera Raw or Photoshop from a LUT): `own` is true.
 *  · A preset that carries the profile it uses (crs:Look with the table inside): `own` is false
 *    and `name` is the profile's name; the preset itself is read by core/lrpreset.js.
 * A profile's own tone curve, black-and-white switch and other pixel-by-pixel settings are
 * worked into the table (they run before it, as in Camera Raw), so that one table is all the
 * colour of the profile. 清晰度, sharpening, vignette and grain cannot be in a table: `beside`
 * has them, as sliders. Null when the packet has no table of its own. A preset that only points at a profile
 * (Adobe's built-in ones are never copied into presets) has none.
 * @param {string} text
 * @param {string} [fallbackName]
 * @returns {{own:boolean, name:string, group:string, table:{n:number, data:Uint16Array, mono:boolean}, beside:Object<string,number>, notes:string[]}|null}
 */
export function xmpProfile(text, fallbackName = '') {
  const { props, name, group } = parseXmp(text);
  const look = props.Look && typeof props.Look === 'object' && !Array.isArray(props.Look) ? props.Look : null;
  const own = hasTable(props), params = own ? props : look?.Parameters;
  if (!hasTable(params)) return null;
  let found;
  try { found = findProfileLut(props); } catch (e) {
    if (own) throw e;
    return null; // the preset names tables it does not carry: nothing to keep, the name stays
  }
  if (!found) return null;
  let table = profileTable(found.lut);
  const notes = LOCAL.some((k) => params[k]) ? ['未套用：局部调整（蒙版）'] : [], { s, curves, beside } = ownSettings(params);
  if (found.mono) s.Mono = 1;
  if (Object.keys(s).length || Object.keys(curves).length) {
    const before = lookPoint({ settings: s, curves, look: null }), t = table, c = [0, 0, 0];
    table = profileTable(lutOf((r, g, b, o) => { before(r, g, b, c); sampleProfile(t, c[0], c[1], c[2], o); }));
  }
  const title = own ? name : altText(look?.Name).trim();
  return { own, name: title || fallbackName || '未命名配置文件', group: own ? group : altText(look?.Group).trim(), table, beside, notes };
}

/**
 * Read a file that carries a colour table.
 * @param {'cube'|'3dl'|'xmp'|'tiff'} kind from fileKind
 * @param {Uint8Array} bytes
 * @param {string} [name] the file's name (a .cube or .3dl is called by it)
 * @returns {ReturnType<typeof xmpProfile>} null: an XMP packet without a table (a plain preset)
 */
export function readTableFile(kind, bytes, name = '') {
  if (kind === 'cube' || kind === '3dl') {
    const lut = kind === 'cube' ? parseCube(bytesToText(bytes)) : parse3dl(bytesToText(bytes));
    return { own: true, name: baseName(name) || lut.title || '未命名 LUT', group: '', table: profileTable(lut), beside: {}, notes: [] };
  }
  if (kind === 'xmp') return xmpProfile(bytesToText(bytes), baseName(name));
  if (kind === 'tiff') {
    const packet = extractXmpPacket(bytes);
    return packet ? xmpProfile(packet, baseName(name)) : null;
  }
  return null;
}

/**
 * For a file that is neither a LUT nor a preset: what it is and what to pick instead, or ''
 * when nothing better can be said than "not recognised".
 */
export function notALook(name, b) {
  const ext = extOf(name);
  const tag = (at, text) => !!b && b.length >= at + text.length && [...text].every((c, i) => b[at + i] === c.charCodeAt(0));
  if (ext === 'dcp' || tag(0, 'IIRC') || tag(0, 'MMCR')) return '这是相机校准文件（.dcp），只对相机的 RAW 文件起作用。请选 Lightroom 的配置文件或预设（.xmp），或 LUT（.cube）';
  if (ext === 'icc' || ext === 'icm' || tag(36, 'acsp')) return '这是屏幕或打印机用的色彩配置文件（ICC），不是 LUT';
  if (ext === 'lrcat' || tag(0, 'SQLite format 3')) return '这是 Lightroom 的目录文件。请在 Lightroom 里把预设导出成 .xmp 再导入';
  if (['look', 'mga', 'vlt', 'csp', 'lut', 'cc', 'cdl', 'spi3d', 'spi1d', 'itx', 'ilut', 'olut', 'davlut', 'm3d', '3dlut'].includes(ext)) return `这种 LUT 格式（.${ext}）还不支持。用 Photoshop、DaVinci Resolve 等软件另存为 .cube 就能导入`;
  if (ext === 'costyle' || ext === 'costylepack') return 'Capture One 的样式文件还不支持';
  if (['acv', 'atn', 'abr', 'psd'].includes(ext)) return '这是 Photoshop 的文件。Photoshop 里的颜色查找表可以导出成 .cube 再导入';
  if (['pdf', 'txt', 'rtf', 'html', 'htm', 'docx', 'md'].includes(ext)) return '这是说明文档，不是预设或 LUT';
  if (ext === 'rar' || ext === '7z') return `压缩包只认 .zip。请先把 .${ext} 解压，再选里面的文件`;
  return '';
}

/**
 * An edit as one colour table, for saving as a .cube or as a Lightroom profile: 拍到's own
 * filter under the sliders (at its 数量, without its vignette and grain), the sliders, the curves
 * and the profile. A table holds what happens to one colour wherever it is in the picture, so what
 * depends on the place or on the neighbours is not in it: see editLutLoss.
 * @param {object} edit
 * @param {string} [title]
 * @param {{q:Float32Array}} [stats] lookStats of the photo: 高光, 阴影, 对比度 bend to the picture, and the
 *   table holds what they do to this one (without it: to an average photo)
 * @returns {import('./lut.js').Lut} 33 points per axis
 */
export function editLut(edit, title = '', stats = undefined) {
  const point = lookPoint({ settings: { ...edit.s, PostCropVignetteAmount: 0, GrainAmount: 0 }, curves: edit.curves || {}, look: edit.look || null }, stats);
  const id = filterOf(edit), k = Math.min(200, Math.max(0, Number(edit.s?.ProfileAmount ?? 100) || 0)) / 100;
  const flat = id && k ? { ...PRESETS[id], vignette: 0, grain: 0 } : null;
  return lutOf((r, g, b, o) => {
    if (flat) { // on plain numbers applyColor does not round
      const px = [r * 255, g * 255, b * 255, 255], c = [r, g, b];
      applyColor(px, 1, 1, flat);
      [r, g, b] = c.map((v, i) => Math.min(1, Math.max(0, v + k * (px[i] / 255 - v))));
    }
    point(r, g, b, o);
  }, title);
}

/** What editLut leaves out of this edit, as a sentence for the user ('' when nothing). */
export function editLutLoss(edit) {
  const s = edit.s || {}, lost = [], id = Number(s.ProfileAmount ?? 100) > 0 ? filterOf(edit) : null, filter = id ? PRESETS[id] : null;
  if (detailPlan(s)) lost.push('纹理、锐化和减少杂色');
  if (s.PostCropVignetteAmount || filter?.vignette) lost.push('晕影');
  if (s.GrainAmount || filter?.grain) lost.push('颗粒');
  if (s.DefringePurpleAmount || s.DefringeGreenAmount || s.AutoLateralCA) lost.push('光学');
  if (edit.blur) lost.push('模糊');
  if (edit.masks?.length) lost.push('蒙版');
  if (edit.portrait?.length) lost.push('人像');
  return lost.length ? `LUT 只记录颜色：${lost.join('、')}不在文件里。` : '';
}

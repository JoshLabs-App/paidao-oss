// 拍到 core — the photo editor's model, laid out the way Lightroom lays it out.
// One edit = a profile (one of 拍到's own filters, or none), Lightroom's own setting names with
// their values, the tone curves, the crop, the masks (core/lrmask.js), the mended spots
// (core/lrheal.js) and the retouched faces (core/lrportrait.js). Nothing here draws: core/lrlook.js and core/lrextra.js turn an edit into
// pixels, core/lrgeom.js does the crop arithmetic.
// The setting names are Lightroom's (crs:*), so an edit saved as a preset opens in Lightroom
// and a Lightroom preset opens here with every slider showing its value.

import { LR_DEFAULTS, HSL_BANDS } from './lrpreset.js';
import { DEFAULT_CROP, normCrop, cropEdited } from './lrgeom.js';
import { cleanMasks } from './lrmask.js';
import { cleanSpots } from './lrheal.js';
import { GEOMETRY_DEFAULTS, cleanUpright, warpOf, constrainCrop, cropShowsPhoto } from './lrwarp.js';
import { OPTICS_DEFAULTS } from './lroptics.js';
import { cleanBlur } from './lrblur.js';
import { cleanPortrait } from './lrportrait.js';
import { cleanTexts } from './lrtype.js';
import { cleanFrame } from './lrframe.js';

/** The detail panel. core/lrlook.js does not draw these; core/lrextra.js does. */
export const DETAIL_DEFAULTS = {
  Sharpness: 0, SharpenRadius: 1, SharpenDetail: 25, SharpenEdgeMasking: 0,
  LuminanceSmoothing: 0, LuminanceNoiseReductionDetail: 50, LuminanceNoiseReductionContrast: 0,
  ColorNoiseReduction: 0,
};
/** Every setting an edit can hold, with the value that means "no change". */
// ProfileAmount: how much of 拍到's own filter is laid on (配置文件「数量」, 0–200; core/lrextra.js applyProfile).
export const EDIT_DEFAULTS = { ...LR_DEFAULTS, Mono: 0, ProfileAmount: 100, ...DETAIL_DEFAULTS, ...OPTICS_DEFAULTS, ...GEOMETRY_DEFAULTS };
export const CURVE_KEYS = ['ToneCurvePV2012', 'ToneCurvePV2012Red', 'ToneCurvePV2012Green', 'ToneCurvePV2012Blue'];

const S = (key, name, min = -100, max = 100, o = {}) => ({ key, name, min, max, step: 1, digits: 0, def: EDIT_DEFAULTS[key], ...o });
/** The edit panels in Lightroom's order, with Lightroom's Chinese names. `sub` = shown under that slider once it is not zero. */
export const PANELS = [
  { id: 'light', name: '亮度', sliders: [
    S('Exposure2012', '曝光度', -5, 5, { step: 0.05, digits: 2 }),
    S('Contrast2012', '对比度'), S('Highlights2012', '高光'), S('Shadows2012', '阴影'),
    S('Whites2012', '白色色阶'), S('Blacks2012', '黑色色阶'),
  ] },
  { id: 'color', name: '颜色', sliders: [
    S('IncrementalTemperature', '色温'), S('IncrementalTint', '色调'),
    S('Vibrance', '自然饱和度'), S('Saturation', '饱和度'),
  ] },
  { id: 'effects', name: '效果', sliders: [
    S('Texture', '纹理'), S('Clarity2012', '清晰度'), S('Dehaze', '去朦胧'),
    S('PostCropVignetteAmount', '晕影'),
    S('PostCropVignetteMidpoint', '中点', 0, 100, { sub: 'PostCropVignetteAmount' }),
    S('PostCropVignetteFeather', '羽化', 0, 100, { sub: 'PostCropVignetteAmount' }),
    S('PostCropVignetteRoundness', '圆度', -100, 100, { sub: 'PostCropVignetteAmount' }),
    S('PostCropVignetteHighlightContrast', '高光', 0, 100, { sub: 'PostCropVignetteAmount' }),
    S('GrainAmount', '颗粒', 0, 100),
    S('GrainSize', '大小', 0, 100, { sub: 'GrainAmount' }),
    S('GrainFrequency', '粗糙度', 0, 100, { sub: 'GrainAmount' }),
  ] },
  { id: 'detail', name: '细节', sliders: [
    S('Sharpness', '锐化', 0, 150),
    S('SharpenRadius', '半径', 0.5, 3, { step: 0.1, digits: 1, sub: 'Sharpness' }),
    S('SharpenDetail', '细节', 0, 100, { sub: 'Sharpness' }),
    S('SharpenEdgeMasking', '蒙版', 0, 100, { sub: 'Sharpness' }),
    S('LuminanceSmoothing', '减少杂色', 0, 100),
    S('LuminanceNoiseReductionDetail', '细节', 0, 100, { sub: 'LuminanceSmoothing' }),
    S('LuminanceNoiseReductionContrast', '对比度', 0, 100, { sub: 'LuminanceSmoothing' }),
    S('ColorNoiseReduction', '减少颜色杂色', 0, 100),
  ] },
  { id: 'optics', name: '光学', sliders: [S('DefringePurpleAmount', '去紫边', 0, 20), S('DefringeGreenAmount', '去绿边', 0, 20)] },
  { id: 'geometry', name: '几何', sliders: [
    S('LensManualDistortionAmount', '扭曲度'), S('PerspectiveVertical', '垂直'), S('PerspectiveHorizontal', '水平'),
    S('PerspectiveRotate', '旋转', -10, 10, { step: 0.1, digits: 1 }), S('PerspectiveAspect', '长宽比'),
    S('PerspectiveScale', '缩放', 50, 150), S('PerspectiveX', 'X 轴偏移'), S('PerspectiveY', 'Y 轴偏移'),
  ] },
];

/** 混色: the eight colours, each with 色相 / 饱和度 / 明亮度. `hue` is where the colour sits on the wheel. */
export const MIX_BANDS = [
  { id: 'Red', name: '红色', hue: 0 }, { id: 'Orange', name: '橙色', hue: 30 }, { id: 'Yellow', name: '黄色', hue: 60 }, { id: 'Green', name: '绿色', hue: 120 },
  { id: 'Aqua', name: '浅绿色', hue: 180 }, { id: 'Blue', name: '蓝色', hue: 240 }, { id: 'Purple', name: '紫色', hue: 270 }, { id: 'Magenta', name: '洋红', hue: 300 },
];
export const MIX_KINDS = [{ id: 'Hue', name: '色相' }, { id: 'Saturation', name: '饱和度' }, { id: 'Luminance', name: '明亮度' }];
export const mixKey = (kind, band) => `${kind}Adjustment${band}`;
export const mixSlider = (kind, band) => S(mixKey(kind, band), MIX_KINDS.find((k) => k.id === kind).name);

/** 颜色分级: four tonal ranges, each with a hue, a saturation and a luminance. */
export const GRADE_RANGES = [
  { id: 'shadows', name: '阴影', hue: 'SplitToningShadowHue', sat: 'SplitToningShadowSaturation', lum: 'ColorGradeShadowLum' },
  { id: 'midtones', name: '中间调', hue: 'ColorGradeMidtoneHue', sat: 'ColorGradeMidtoneSat', lum: 'ColorGradeMidtoneLum' },
  { id: 'highlights', name: '高光', hue: 'SplitToningHighlightHue', sat: 'SplitToningHighlightSaturation', lum: 'ColorGradeHighlightLum' },
  { id: 'global', name: '全局', hue: 'ColorGradeGlobalHue', sat: 'ColorGradeGlobalSat', lum: 'ColorGradeGlobalLum' },
];
export const GRADE_SLIDERS = {
  hue: (r) => S(r.hue, '色相', 0, 359), sat: (r) => S(r.sat, '饱和度', 0, 100), lum: (r) => S(r.lum, '明亮度'),
  blending: S('ColorGradeBlending', '混合', 0, 100), balance: S('SplitToningBalance', '平衡'),
};

const panelKeys = (id) => PANELS.find((p) => p.id === id).sliders.map((s) => s.key);
const MIX_KEYS = MIX_KINDS.flatMap((k) => HSL_BANDS.map((b) => mixKey(k.id, b)));
const GRADE_KEYS = [...GRADE_RANGES.flatMap((r) => [r.hue, r.sat, r.lum]), 'ColorGradeBlending', 'SplitToningBalance'];
const PARAMETRIC_KEYS = Object.keys(LR_DEFAULTS).filter((k) => k.startsWith('Parametric'));
/** What 复制设置 / 粘贴设置 and 复位 work in. Every setting belongs to exactly one group. */
export const GROUPS = [
  { id: 'profile', name: '配置文件', keys: ['ProfileAmount'], profile: true },
  { id: 'light', name: '亮度', keys: [...panelKeys('light'), ...PARAMETRIC_KEYS], curves: true },
  { id: 'color', name: '颜色', keys: [...panelKeys('color'), 'Mono', ...MIX_KEYS, ...GRADE_KEYS] },
  { id: 'effects', name: '效果', keys: [...panelKeys('effects'), 'PostCropVignetteStyle'] },
  { id: 'detail', name: '细节', keys: panelKeys('detail') },
  { id: 'optics', name: '光学', keys: [...panelKeys('optics'), 'AutoLateralCA'] },
  { id: 'geometry', name: '几何', keys: [...panelKeys('geometry'), 'CropConstrainToWarp'], up: true, own: true },
  { id: 'blur', name: '模糊', keys: [], blur: true, own: true, fixed: true }, // the shape of these very people: of no use on another photo
  { id: 'trim', name: '剪辑', keys: [], trim: true, own: true, fixed: true }, // which part of this very clip is kept (videos only, core/lrvideo.js)
  { id: 'crop', name: '裁剪', keys: [], crop: true },
  { id: 'masks', name: '蒙版', keys: [], local: 'masks' },
  { id: 'heal', name: '移除', keys: [], local: 'spots' },
  { id: 'portrait', name: '人像', keys: [], local: 'portrait', fixed: true }, // the outlines of these very faces: of no use on another photo
  { id: 'texts', name: '文字', keys: [], local: 'texts' },
  { id: 'frame', name: '边框', keys: [], frame: true, own: true },
];
/** Groups ticked by default when copying: everything that is not tied to this one picture, like Lightroom. */
/** What 复制设置 offers. */
export const COPY_GROUPS = GROUPS.filter((g) => !g.fixed);
export const COPY_DEFAULT = GROUPS.filter((g) => !g.crop && !g.local && !g.own).map((g) => g.id);

// ---------- one edit ----------
function cleanSettings(s = {}) {
  const out = {};
  for (const k of Object.keys(EDIT_DEFAULTS)) {
    const v = Number(s[k]);
    if (k in s && Number.isFinite(v) && v !== EDIT_DEFAULTS[k]) out[k] = v;
  }
  return out;
}
function cleanCurves(c = {}) {
  const out = {};
  for (const k of CURVE_KEYS) {
    if (!Array.isArray(c?.[k]) || c[k].length < 2) continue;
    const pts = c[k].map(([x, y]) => [Math.round(Math.min(255, Math.max(0, x))), Math.round(Math.min(255, Math.max(0, y)))]).sort((a, b) => a[0] - b[0]);
    if (!pts.every(([x, y]) => x === y)) out[k] = pts; // a straight line (after rounding) is no curve
  }
  return out;
}

/**
 * @param {{profile?:string, s?:object, settings?:object, curves?:object, look?:object|null, crop?:object, masks?:object[], spots?:object[], portrait?:object[], pre?:object|null, up?:object|null}} [init]
 * @returns {{profile:string, s:object, curves:object, look:{name:string,amount:number}|null, crop:object, masks:object[], spots:object[], portrait:object[], pre?:{id:string,amount:number}, up?:object}} only what differs from "no change" is kept in s and curves;
 *   pre = the preset this edit was made from at a 数量 other than 100 (a note for the 数量 slider: it changes no pixel, see presetOn);
 *   up = Upright, the tilt worked out from this photo's own lines (core/lrwarp.js cleanUpright)
 */
/** 剪辑: the part of a video that is kept, {from, to} in seconds of the clip as it was recorded; null = the whole clip. */
export function cleanTrim(t) {
  const from = Math.round(Number(t?.from) * 100) / 100, to = Math.round(Number(t?.to) * 100) / 100;
  return Number.isFinite(from) && Number.isFinite(to) && from >= 0 && to > from ? { from, to } : null;
}
export function newEdit(init = {}) {
  const pre = init.pre && typeof init.pre.id === 'string' && Number.isFinite(Number(init.pre.amount)) ? { id: init.pre.id, amount: Number(init.pre.amount) } : null;
  const up = cleanUpright(init.up), blur = cleanBlur(init.blur), texts = cleanTexts(init.texts), frame = cleanFrame(init.frame), trim = cleanTrim(init.trim);
  return {
    ...(pre ? { pre } : {}),
    ...(up ? { up } : {}),
    ...(trim ? { trim } : {}),
    ...(blur ? { blur } : {}), // 模糊 (core/lrblur.js): the background out of focus, with the shape of this photo's people
    ...(texts.length ? { texts } : {}), // 文字 (core/lrtype.js) and 边框 (core/lrframe.js): on and around the finished picture
    ...(frame ? { frame } : {}),
    profile: init.profile || 'natural',
    s: cleanSettings(init.s || init.settings),
    curves: cleanCurves(init.curves),
    look: init.look ? { name: String(init.look.name), amount: Number(init.look.amount ?? 1) } : null,
    crop: normCrop(init.crop),
    masks: cleanMasks(init.masks),
    spots: cleanSpots(init.spots),
    portrait: cleanPortrait(init.portrait),
  };
}
export const valueOf = (edit, key) => (key in edit.s ? edit.s[key] : EDIT_DEFAULTS[key]);
export const withValues = (edit, values) => newEdit({ ...edit, s: { ...edit.s, ...values } });
export const withValue = (edit, key, v) => withValues(edit, { [key]: v });
export const withCurve = (edit, key, pts) => newEdit({ ...edit, curves: { ...edit.curves, [key]: pts } });
export const withCrop = (edit, crop) => newEdit({ ...edit, crop });
/** Another filter under the sliders. Its 数量 starts at 100 again. */
export const withProfile = (edit, profile) => { const { ProfileAmount, ...s } = edit.s; return newEdit({ ...edit, profile, s }); };
export const withUpright = (edit, up) => newEdit({ ...edit, up });
/** 模糊 put on, changed or (null) taken off. */
export const withBlur = (edit, blur) => newEdit({ ...edit, blur });
export const withTexts = (edit, texts) => newEdit({ ...edit, texts });
/** 边框 put on, changed or (null) taken off. */
export const withFrame = (edit, frame) => newEdit({ ...edit, frame });
/** 剪辑 set, or (null) the whole clip again. */
export const withTrim = (edit, trim) => newEdit({ ...edit, trim });
/**
 * 锁定裁剪: once 几何 or the crop has changed, the crop shows none of the white around the
 * straightened photo. @param from the edit before, `to` the one after; w, h = the photo's size
 */
export function lockCrop(from, to, w, h) {
  if (!valueOf(to, 'CropConstrainToWarp')) return to;
  const locked = valueOf(from, 'CropConstrainToWarp'), was = locked ? warpOf(from, w, h) : null, now = warpOf(to, w, h);
  if (was?.key === now?.key && locked && JSON.stringify(from.crop) === JSON.stringify(to.crop) && cropShowsPhoto(to.crop, w, h, now)) return to;
  const crop = constrainCrop(to.crop, w, h, was, now);
  return crop === to.crop ? to : withCrop(to, crop);
}
/** Only where the picture sits: the crop and 几何 of an edit, nothing of its colours (for the small pictures of presets and filters). */
export function frameOf(edit) {
  const s = {};
  for (const k of Object.keys(GEOMETRY_DEFAULTS)) if (k in edit.s) s[k] = edit.s[k];
  return newEdit({ crop: edit.crop, up: edit.up, s });
}
/** The curve to draw for a channel: its points, or the straight line. */
export const curveOf = (edit, key) => edit.curves[key] || [[0, 0], [255, 255]];

const sorted = (o) => Object.keys(o).sort().map((k) => [k, o[k]]);
const TEXT = new WeakMap(); // a mask can hold a long brush stroke: its text is made once
const textOf = (o) => { let t = TEXT.get(o); if (t === undefined) { t = JSON.stringify(o); TEXT.set(o, t); } return t; };
/** Two edits with the same text draw the same picture. */
export const editKey = (e) => JSON.stringify([e.profile, sorted(e.s), sorted(e.curves), e.look, sorted(e.crop), ...(e.masks?.length || e.spots?.length ? [e.masks.map(textOf), e.spots.map(textOf)] : []), ...(e.portrait?.length ? [{ portrait: e.portrait.map(textOf) }] : []), ...(e.up ? [{ up: [e.up.mode, e.up.h, e.up.lines || 0] }] : []), ...(e.blur ? [{ blur: [e.blur.amount, e.blur.shape, e.blur.boost, textOf(e.blur.g)] }] : []), ...(e.texts || e.frame ? [{ texts: e.texts || [], frame: e.frame || null }] : []), ...(e.trim ? [{ trim: [e.trim.from, e.trim.to] }] : [])]);
export const sameEdit = (a, b) => editKey(a) === editKey(b);

/** Has this group been changed? (the dot on a panel tab, and what 复位 has to do) */
export function groupEdited(edit, id) {
  const g = GROUPS.find((x) => x.id === id);
  if (!g) return false;
  if (g.profile && (edit.profile !== 'natural' || edit.look)) return true;
  if (g.crop && cropEdited(edit.crop)) return true;
  if (g.curves && Object.keys(edit.curves).length) return true;
  if (g.local && edit[g.local]?.length) return true;
  if (g.up && edit.up) return true;
  if (g.blur && edit.blur) return true;
  if (g.frame && edit.frame) return true;
  if (g.trim && edit.trim) return true;
  return g.keys.some((k) => k in edit.s);
}
export const isEdited = (edit) => GROUPS.some((g) => groupEdited(edit, g.id));

/** 复位 one group. */
export function resetGroup(edit, id) {
  const g = GROUPS.find((x) => x.id === id);
  if (!g) return edit;
  const s = { ...edit.s };
  for (const k of g.keys) delete s[k];
  return newEdit({
    up: g.up ? null : edit.up, blur: g.blur ? null : edit.blur, texts: g.local === 'texts' ? [] : edit.texts, frame: g.frame ? null : edit.frame, trim: g.trim ? null : edit.trim,
    profile: g.profile ? 'natural' : edit.profile, s, curves: g.curves ? {} : edit.curves,
    look: g.profile ? null : edit.look, crop: g.crop ? DEFAULT_CROP : edit.crop,
    masks: g.local === 'masks' ? [] : edit.masks, spots: g.local === 'spots' ? [] : edit.spots, portrait: g.local === 'portrait' ? [] : edit.portrait,
  });
}
/** 复位 → 调整: every slider back, masks, mended spots and 人像 gone; the crop, 文字 and 边框 stay, and so does a video's 剪辑. */
export const resetAdjustments = (edit) => newEdit({ crop: edit.crop, texts: edit.texts, frame: edit.frame, trim: edit.trim });
/** 复位 → 全部. */
export const resetAll = () => newEdit();

// ---------- 上一步 / 重做 ----------
export class EditHistory {
  /** @param {object} edit the edit the photo was opened with */
  constructor(edit, limit = 200) { this.list = [{ edit, label: '打开' }]; this.at = 0; this.limit = limit; }
  get current() { return this.list[this.at].edit; }
  /** The edit the photo had when it was opened (复位 → 至打开时). */
  get opened() { return this.list[0].edit; }
  get canUndo() { return this.at > 0; }
  get canRedo() { return this.at < this.list.length - 1; }
  /** Add a step. Returns false when nothing changed. A new step drops whatever could have been redone. */
  push(edit, label) {
    if (sameEdit(edit, this.current)) return false;
    this.list.length = this.at + 1;
    this.list.push({ edit, label });
    if (this.list.length > this.limit) this.list.splice(1, 1); // the opening state is never dropped
    this.at = this.list.length - 1;
    return true;
  }
  /** @returns {{edit:object,label:string}|null} label = what was undone */
  undo() { if (!this.canUndo) return null; const { label } = this.list[this.at]; this.at--; return { edit: this.current, label }; }
  redo() { if (!this.canRedo) return null; this.at++; return { edit: this.current, label: this.list[this.at].label }; }
}

// ---------- 复制设置 / 粘贴设置 ----------
/** @param {string[]} groupIds from GROUPS @returns a clipboard that pasteSettings understands (plain data) */
export function copySettings(edit, groupIds = COPY_DEFAULT) {
  const clip = { groups: [], s: {} };
  for (const g of GROUPS) {
    if (!groupIds.includes(g.id)) continue;
    clip.groups.push(g.id);
    for (const k of g.keys) clip.s[k] = valueOf(edit, k); // unchanged sliders too: pasting puts them back
    if (g.curves) clip.curves = { ...edit.curves };
    if (g.profile) { clip.profile = edit.profile; clip.look = edit.look; }
    if (g.crop) clip.crop = { ...edit.crop };
    if (g.up) clip.up = edit.up || null;
    if (g.frame) clip.frame = edit.frame || null;
    if (g.local) clip[g.local] = edit[g.local] || [];
  }
  return clip;
}
/** What pasting would replace, by the names of 复制设置. */
export const copyGroups = (clip) => GROUPS.filter((g) => clip?.groups?.includes(g.id)).map((g) => g.name);
export function pasteSettings(edit, clip) {
  if (!clip?.groups?.length) return edit;
  return newEdit({
    up: 'up' in clip ? clip.up : edit.up, blur: edit.blur, texts: clip.texts || edit.texts, frame: 'frame' in clip ? clip.frame : edit.frame, trim: edit.trim,
    profile: 'profile' in clip ? clip.profile : edit.profile,
    s: { ...edit.s, ...clip.s },
    curves: clip.curves ? clip.curves : edit.curves,
    look: 'look' in clip ? clip.look : edit.look,
    crop: clip.crop ? clip.crop : edit.crop,
    masks: clip.masks || edit.masks, spots: clip.spots || edit.spots, portrait: edit.portrait,
  });
}

// ---------- 预设 ----------
/** 预设的「数量」: 100 is the preset as it was made, 0 takes it off, 200 doubles it. */
export const PRESET_AMOUNT = { key: 'preset-amount', name: '数量', min: 0, max: 200, step: 1, digits: 0, def: 100 };
// What 数量 scales: the sliders that say "how much". Where a colour sits, how wide a band is, and
// on/off settings stay as the preset has them.
const AMOUNT_KEYS = new Set([
  ...panelKeys('light'), ...PARAMETRIC_KEYS.filter((k) => !k.endsWith('Split')), 'IncrementalTemperature', 'IncrementalTint', 'Vibrance', 'Saturation',
  ...MIX_KEYS, ...GRADE_RANGES.flatMap((r) => [r.sat, r.lum]), 'Texture', 'Clarity2012', 'Dehaze', 'PostCropVignetteAmount', 'GrainAmount',
  'Sharpness', 'LuminanceSmoothing', 'ColorNoiseReduction',
]);
const RANGE = Object.fromEntries(PANELS.flatMap((p) => p.sliders.map((s) => [s.key, [s.min, s.max]])));
/** A Lightroom preset at some 数量. 拍到's own filters ({profile}) have no 数量 and come back as they are. */
export function presetAt(preset, amount = 100) {
  if (!preset.settings || amount === 100) return preset;
  const a = Math.min(PRESET_AMOUNT.max, Math.max(PRESET_AMOUNT.min, amount)) / 100, settings = {}, curves = {};
  for (const [k, v] of Object.entries(preset.settings)) {
    if (!AMOUNT_KEYS.has(k) || typeof v !== 'number') { settings[k] = v; continue; }
    const def = EDIT_DEFAULTS[k] ?? 0, [lo, hi] = RANGE[k] || [-100, 100], x = def + (v - def) * a;
    settings[k] = Math.min(hi, Math.max(lo, k === 'Exposure2012' ? Math.round(x * 100) / 100 : Math.round(x)));
  }
  for (const [k, pts] of Object.entries(preset.curves || {})) curves[k] = pts.map(([x, y]) => [x, Math.round(Math.min(255, Math.max(0, x + (y - x) * a)))]);
  return { ...preset, settings, curves, look: preset.look ? { ...preset.look, amount: Math.min(2, Math.max(0, Number(preset.look.amount ?? 1) * a)) } : preset.look };
}
/**
 * Put a preset on a photo. A preset replaces every colour setting; the crop, 光学, 几何, the masks, the mended spots and 人像 stay.
 * @param {{id?:string, profile?:string}|{id?:string, settings:object, curves?:object, look?:object|null}} preset one of 拍到's filters, or a parsed Lightroom preset
 * @param {number} [amount] 数量, 0..200 (Lightroom presets only)
 */
export function applyPreset(edit, preset, amount = 100) {
  const at = presetAt(preset, amount), set = at.settings || {}, kept = {}; // 细节 and 几何 belong to the photo: kept unless the preset sets them
  for (const k of [...Object.keys(DETAIL_DEFAULTS), ...Object.keys(OPTICS_DEFAULTS), ...Object.keys(GEOMETRY_DEFAULTS)]) if (k in edit.s && !(k in set)) kept[k] = edit.s[k];
  const pre = at !== preset && preset.id ? { id: preset.id, amount } : null;
  return newEdit({ profile: at.profile || 'natural', s: { ...kept, ...set }, curves: at.curves, look: at.look, crop: edit.crop, masks: edit.masks, spots: edit.spots, portrait: edit.portrait, pre, up: edit.up, blur: edit.blur, texts: edit.texts, frame: edit.frame, trim: edit.trim });
}
const bare = (e) => editKey(['detail', 'optics', 'geometry'].reduce(resetGroup, newEdit({ ...e, crop: DEFAULT_CROP, masks: [], spots: [], portrait: [], blur: null, texts: [], frame: null, trim: null })));
/** Which preset in a list this edit is exactly (ignoring the crop, 细节, 光学, 几何, masks, mended spots and 人像), or null. `list` = [{id, profile?|settings…}]. */
export function matchingPreset(edit, list) {
  const mine = bare(edit);
  for (const p of list) if (bare(applyPreset(newEdit(), p)) === mine) return p.id;
  return null;
}
/**
 * The preset an edit is, and at what 数量: {id, amount}, or null once any colour setting was
 * changed by hand (the 数量 slider goes away then, as in Lightroom).
 */
export function presetOn(edit, list) {
  const p = edit.pre && list.find((x) => x.id === edit.pre.id); // first: at 数量 0 an edit looks like no preset at all
  if (p?.settings && bare(applyPreset(newEdit(), p, edit.pre.amount)) === bare(edit)) return { id: p.id, amount: edit.pre.amount };
  const id = matchingPreset(edit, list);
  return id ? { id, amount: 100 } : null;
}

const SIGNED = new Set([
  'Exposure2012', 'Contrast2012', 'Highlights2012', 'Shadows2012', 'Whites2012', 'Blacks2012', 'Texture', 'Clarity2012', 'Dehaze', 'Vibrance', 'Saturation',
  'IncrementalTemperature', 'IncrementalTint', 'SplitToningBalance', 'SharpenRadius', ...PARAMETRIC_KEYS.filter((k) => !k.endsWith('Split')), ...MIX_KEYS,
]);
const xml = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function xmpNumber(k, v) {
  const d = k === 'Exposure2012' ? 2 : k === 'SharpenRadius' || k === 'PerspectiveRotate' ? 1 : 0;
  const t = d ? v.toFixed(d) : String(Math.round(v));
  return SIGNED.has(k) && v > 0 ? `+${t}` : t;
}
function uuidOf(text) {
  let out = '';
  for (let seed = 0; seed < 4; seed++) {
    let h = 0x811c9dc5 ^ (seed * 0x9e3779b9);
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
    out += (h >>> 0).toString(16).padStart(8, '0');
  }
  return out.toUpperCase();
}

/**
 * The edit as a Lightroom preset file (.xmp). Lightroom imports it, and so does parseLrPreset.
 * 拍到's own filters, the crop and 几何 are not part of a Lightroom preset and are left out.
 * @param {object} edit @param {string} [name]
 * @param {{fingerprint:string, text:string, uuid:string, group:string}|null} [carried] the table of the edit's LUT
 *   (core/xmp.js carriedProfile), to go along inside the file; without it the file only names the profile
 */
export function toXmp(edit, name = '拍到预设', carried = null) {
  const attrs = [];
  const wb = valueOf(edit, 'IncrementalTemperature') || valueOf(edit, 'IncrementalTint');
  for (const k of Object.keys(EDIT_DEFAULTS)) {
    if (k === 'Mono' || k === 'ProfileAmount' || k in GEOMETRY_DEFAULTS) continue;
    if ((k === 'IncrementalTemperature' || k === 'IncrementalTint') && !wb) continue;
    attrs.push(`crs:${k}="${xmpNumber(k, valueOf(edit, k))}"`);
  }
  if (wb) attrs.unshift('crs:WhiteBalance="Custom"');
  const curves = CURVE_KEYS.map((k) => `   <crs:${k}>\n    <rdf:Seq>\n${curveOf(edit, k).map(([x, y]) => `     <rdf:li>${x}, ${y}</rdf:li>`).join('\n')}\n    </rdf:Seq>\n   </crs:${k}>`).join('\n');
  const alt = (tag, text) => `   <crs:${tag}>\n    <rdf:Alt>\n     <rdf:li xml:lang="x-default">${xml(text)}</rdf:li>\n    </rdf:Alt>\n   </crs:${tag}>`;
  const named = edit.look && `crs:Name="${xml(edit.look.name)}" crs:Amount="${edit.look.amount}"`;
  const look = !edit.look ? '' : !carried ? `\n   <crs:Look>\n    <rdf:Description ${named} crs:Stubbed="true"/>\n   </crs:Look>` : `
   <crs:Look>
    <rdf:Description ${named} crs:UUID="${carried.uuid}" crs:SupportsAmount="true" crs:SupportsMonochrome="true" crs:SupportsOutputReferred="true">
${alt('Group', carried.group)}
     <crs:Parameters>
      <rdf:Description crs:Version="14.0" crs:ProcessVersion="11.0" crs:ConvertToGrayscale="False" crs:RGBTable="${carried.fingerprint}"/>
     </crs:Parameters>
    </rdf:Description>
   </crs:Look>`;
  return `<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Paidao">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
   crs:PresetType="Normal"
   crs:Cluster=""
   crs:UUID="${uuidOf(name + editKey(edit))}"
   crs:SupportsAmount="False"
   crs:SupportsColor="True"
   crs:SupportsMonochrome="True"
   crs:SupportsHighDynamicRange="True"
   crs:SupportsNormalDynamicRange="True"
   crs:SupportsSceneReferred="True"
   crs:SupportsOutputReferred="True"
   crs:CameraModelRestriction=""
   crs:Copyright=""
   crs:ContactInfo=""
   crs:Version="15.4"
   crs:ProcessVersion="15.4"
   crs:ConvertToGrayscale="${valueOf(edit, 'Mono') ? 'True' : 'False'}"
   ${attrs.join('\n   ')}${edit.look && carried ? `\n   crs:Table_${carried.fingerprint}="${carried.text}"` : ''}
   crs:HasSettings="True">
${alt('Name', name)}
${alt('Group', '拍到')}
${curves}${look}
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
`;
}

// ---------- 自动 ----------
const lin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
/** The six 亮度 sliders and 自然饱和度: what 自动 sets, and what tapping it again takes back. */
export const AUTO_KEYS = ['Exposure2012', 'Contrast2012', 'Highlights2012', 'Shadows2012', 'Whites2012', 'Blacks2012', 'Vibrance'];
/**
 * 自动: pick the tone sliders from the picture's brightness spread. Lightroom's own 自动 is a
 * trained model; this is plain arithmetic that moves the same sliders in the same direction.
 * @param {ArrayLike<number>} hist 256 counts of the unedited picture's brightness
 */
export function autoTone(hist) {
  let total = 0;
  for (let i = 0; i < 256; i++) total += hist[i];
  if (!total) return {};
  const at = (q) => { let n = 0; for (let i = 0; i < 256; i++) { n += hist[i]; if (n >= total * q) return i / 255; } return 1; };
  const share = (a, b) => { let n = 0; for (let i = a; i <= b; i++) n += hist[i]; return n / total; };
  const lo = at(0.005), mid = at(0.5), hi = at(0.995);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const ev = clamp(0.6 * Math.log2(lin(0.46) / Math.max(lin(mid), 0.002)), -1.5, 1.5);
  const bright = share(217, 255), dark = share(0, 50);
  const out = {
    Exposure2012: Math.round(ev * 20) / 20,
    Contrast2012: Math.round(clamp((0.8 - (hi - lo)) * 40, 0, 30)),
    Highlights2012: -Math.round(clamp(bright * 150, 0, 60)),
    Shadows2012: Math.round(clamp(dark * 100, 0, 50)),
    Whites2012: Math.round(hi < 0.98 ? clamp((1 - hi) * 120, 0, 60) : -clamp(share(250, 255) * 200, 0, 30)),
    Blacks2012: -Math.round(clamp((lo - 0.02) * 200, 0, 60)),
    Vibrance: 10,
  };
  for (const k of Object.keys(out)) if (Object.is(out[k], -0)) out[k] = 0;
  return out;
}
/** Is 自动 on? (the tone sliders are exactly what autoTone gave) */
export const autoIsOn = (edit, auto) => !!auto && AUTO_KEYS.every((k) => valueOf(edit, k) === (auto[k] ?? EDIT_DEFAULTS[k])) && AUTO_KEYS.some((k) => k in edit.s);

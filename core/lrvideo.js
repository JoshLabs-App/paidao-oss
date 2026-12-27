// 视频修图, the smallest step: a whole clip gets a preset and colour (亮度 / 颜色 / 效果), and its
// start and end can be cut off (剪辑). A video's edit is an ordinary edit (core/lredit.js) that
// only holds what can be drawn for every frame while the clip plays: the colour table and its
// sliders. Everything that looks at neighbouring pixels on the processor (细节, 光学, 纹理, 清晰度,
// 拍到's own filters) or belongs to one still picture (几何, 裁剪, 蒙版, 移除, 人像, 模糊, 文字, 边框) is left out.
//
// The edit is only numbers on the item until the video is shared or saved to the phone: then the
// kept part is played once and recorded with the edit on it (web/editor-video.js). The recording
// itself is never changed: it stays beside the exported file (item.raw).
import { groupEdited, resetGroup, withProfile, withValues, isEdited, withTrim } from './lredit.js';

/** The editor's tools a video gets, and the tabs of 编辑. */
export const VIDEO_TOOLS = ['presets', 'trim', 'edit'];
export const VIDEO_TABS = ['light', 'color', 'effects', 'profile']; // of 配置文件 only the LUTs: 拍到's own filter is in the recording already
/** Sliders of those tabs a video does not get: they need the pixels around each pixel, worked out on the processor. */
export const VIDEO_OFF = ['Texture', 'Clarity2012'];
/** Seconds: the shortest piece of a clip that may be kept. */
export const MIN_CLIP = 0.5;

const STILL_ONLY = ['detail', 'optics', 'geometry', 'blur', 'crop', 'masks', 'heal', 'portrait', 'texts', 'frame'];
const round2 = (x) => Math.round(x * 100) / 100;
const clamp = (x, lo, hi) => Math.min(Math.max(x, lo), Math.max(lo, hi));

/**
 * The part of an edit a video can show (the same object when nothing had to go). A Lightroom
 * preset keeps its settings, curves and its own colour profile; 拍到's own filter is taken off:
 * the clip was recorded with its filter already in the picture.
 */
export function videoEdit(edit) {
  let e = edit;
  for (const id of STILL_ONLY) if (groupEdited(e, id)) e = resetGroup(e, id);
  if (e.profile !== 'natural' || 'ProfileAmount' in e.s) e = withProfile(e, 'natural');
  if (VIDEO_OFF.some((k) => k in e.s)) e = withValues(e, Object.fromEntries(VIDEO_OFF.map((k) => [k, 0])));
  return e;
}

/** Does this edit change the clip at all? (false = the video stays the file it was recorded as) */
export const videoEdited = (edit) => isEdited(videoEdit(edit));

/** The part of a clip that is kept: [from, to] in seconds, always inside a clip `duration` seconds long. */
export function trimRange(edit, duration) {
  const d = Math.max(0, Number(duration) || 0), t = edit?.trim;
  if (!t) return [0, d];
  const from = clamp(t.from, 0, d - MIN_CLIP);
  return [from, clamp(t.to, Math.min(d, from + MIN_CLIP), d)];
}

/** How long the kept part is, in seconds. */
export const clipSeconds = (edit, duration) => { const [from, to] = trimRange(edit, duration); return to - from; };

/**
 * Move one end of the kept part ('from' or 'to') to `t` seconds. The other end stays where it is
 * and the piece never gets shorter than MIN_CLIP. The edit comes back with the new 剪辑 (none at
 * all once both ends are at the ends of the clip again).
 */
export function moveTrim(edit, duration, end, t) {
  let [from, to] = trimRange(edit, duration);
  if (end === 'from') from = clamp(Number(t) || 0, 0, to - MIN_CLIP); else to = clamp(Number(t) || 0, from + MIN_CLIP, duration);
  from = round2(from); to = round2(to);
  return withTrim(edit, from <= 0 && to >= round2(duration) - 0.005 ? null : { from, to });
}

/** px: what is recorded as video (the editor's picture of a clip, the camera's viewfinder) is this many pixels wide or a whole multiple of it. */
export const WIDTH_STEP = 128;
/**
 * The size a video is drawn and recorded at: the size a photo would get (not longer than
 * maxLong; the camera passes Infinity: its frame has its size already), with the width moved to
 * the nearest multiple of 128. Why: to record the picture the
 * browser reads every frame back from the graphics card, and some cards (Adreno 530, the Pixel
 * XL) only do that quickly for such a width: 1280 or 1408 wide takes 10 ms a frame, 1440 wide
 * takes 2 s, in which the whole page stands still. The other side follows, as an even number.
 * @returns {{w:number, h:number}}
 */
export function videoSize(w, h, maxLong = 2048) {
  const k = Math.min(1, maxLong / Math.max(w, h));
  let W = Math.max(WIDTH_STEP, Math.round(w * k / WIDTH_STEP) * WIDTH_STEP);
  if (W > WIDTH_STEP && W / w * Math.max(w, h) > maxLong) W -= WIDTH_STEP; // rounded up past what the card takes
  return { w: W, h: Math.max(2, Math.round(h * W / w / 2) * 2) };
}

/** "0:07", "12:03"; with tenths ("0:07.3") where a tenth matters, as on the timeline while cutting. */
export function timeText(seconds, tenths = false) {
  const s = Math.max(0, Number(seconds) || 0), whole = tenths ? Math.floor(s * 10 + 1e-9) / 10 : Math.floor(s + 1e-9);
  const m = Math.floor(whole / 60), rest = whole - m * 60;
  return `${m}:${tenths ? rest.toFixed(1).padStart(4, '0') : String(rest).padStart(2, '0')}`;
}

// ---------- the album's item of a video ----------
const extOf = (mime) => (/mp4/.test(mime || '') ? 'mp4' : 'webm');

/**
 * A video has an edit now: the album shows how long the kept part is. What the recording itself
 * was (its length, kind and name) is remembered beside it (item.clip), once.
 */
export function clipEdited(item, edit, duration) {
  item.clip ||= { seconds: item.seconds, mime: item.mime, name: item.name };
  item.seconds = Math.round(clipSeconds(edit, duration) * 10) / 10;
  return item;
}
/** The edit was exported (`out` = {blob, mime}): the item plays and shares that file, the recording is kept as item.raw. */
export function clipExported(item, out) {
  item.clip ||= { seconds: item.seconds, mime: item.mime, name: item.name };
  item.raw ||= item.blob;
  item.blob = out.blob; item.mime = out.mime;
  item.name = `${String(item.clip.name || 'paidao').replace(/\.\w+$/, '')}.${extOf(out.mime)}`;
  return item;
}
/** No edit any more: the item is the recording again, exactly as it was. */
export function clipRestored(item) {
  if (item.raw) { item.blob = item.raw; delete item.raw; }
  if (item.clip) { item.seconds = item.clip.seconds; item.mime = item.clip.mime; item.name = item.clip.name; delete item.clip; }
  return item;
}
/** How long the recording itself is, as far as the item knows (the file is asked first, see web/editor-video.js). */
export const recordedSeconds = (item) => Number(item?.clip?.seconds ?? item?.seconds) || 0;

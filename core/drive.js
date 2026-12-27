// How the shutter works: one photo at once or after a countdown (定时), one after another while it is
// held (连拍), one every few seconds until it is pressed again (间隔拍摄); which part of the camera's
// picture becomes the photo, how large and which way up; how a video is recorded.
// Pure arithmetic: web/shoot.js takes the pictures, web/recorder.js records.

/** Seconds of 定时 and of 间隔拍摄 one can choose; 0 = off. */
export const TIMERS = [0, 3, 5, 10];
export const INTERVALS = [0, 2, 5, 10, 30, 60];
/** 连拍: at most so many, and so many milliseconds from one to the next. */
export const BURST_MAX = 40, BURST_GAP = 160;
const oneOf = (list, v, first) => (list.includes(v) ? v : first), yes = (v, first) => (typeof v === 'boolean' ? v : first);
/** The kept settings, whole: anything missing or unknown is as at the start. */
export const driveOf = (kept) => ({ timer: oneOf(TIMERS, kept?.timer, 0), every: oneOf(INTERVALS, kept?.every, 0) });

/** The clock of 间隔拍摄 (and, with its short step, of 连拍): when the next photo is due. The first one is due at once. */
export class Ticker {
  /** @param {number} step milliseconds between two photos @param {number} now @param {number} [most] stops after so many */
  constructor(step, now, most = Infinity) { this.step = step; this.next = now; this.n = 0; this.most = most; }
  /** Take one now? The photos keep to the clock: one that came late does not move the ones after it, and one that was missed altogether is not made up for. */
  due(now) {
    if (now < this.next || this.done) return false;
    this.n++;
    this.next += this.step * (1 + Math.floor((now - this.next) / this.step));
    return true;
  }
  get done() { return this.n >= this.most; }
}

/** 闪光灯: off, lit for the photo, or lit all the time. */
export const LIGHTS = { off: '关', flash: '闪光', torch: '常亮' };
/** full: a photo as large as the camera can take, not a picture of the viewfinder's stream; mirror: a selfie is kept the way it was seen. */
export const photoSet = (kept) => ({ full: yes(kept?.full, false), mirror: yes(kept?.mirror, true), light: oneOf(Object.keys(LIGHTS), kept?.light, 'off') });

/** Longest side of a photo: larger ones no longer fit the memory of a phone while they are developed. */
export const PHOTO_LONG = 4096;
const ENLARGE_TO = 1920;
/**
 * The size of a photo whose part of the camera's picture is w × h pixels: that size, not larger than
 * PHOTO_LONG; a part cut out by zooming is enlarged again, up to ENLARGE_TO.
 * @param {number} digital how much of the zoom is cut out of the picture (1 = nothing)
 */
export function photoSize(w, h, digital = 1) {
  const long = Math.max(w, h), k = long < ENLARGE_TO ? Math.max(1, Math.min(digital, ENLARGE_TO / long)) : Math.min(1, PHOTO_LONG / long);
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/**
 * Where the live frame lies in a photo the camera takes at full size. The live frame is the middle of
 * that picture cut to its own shape, so a rectangle chosen on it is a smaller one of the photo when the
 * shapes differ.
 * @param {{x:number,y:number,w:number,h:number}} rect on the live frame (0..1)
 * @param {number} live width / height of the live frame @param {number} photo width / height of the photo
 */
export function rectOnPhoto(rect, live, photo) {
  if (!(live > 0) || !(photo > 0) || Math.abs(live / photo - 1) < 0.01) return { ...rect };
  if (photo < live) { const k = photo / live; return { x: rect.x, y: 0.5 + (rect.y - 0.5) * k, w: rect.w, h: rect.h * k }; } // the photo is taller
  const k = live / photo;
  return { x: 0.5 + (rect.x - 0.5) * k, y: rect.y, w: rect.w * k, h: rect.h };
}
/** Can a full-size photo stand in for the live frame? Not when it lies on its side, or is the smaller of the two. */
export const photoFits = (frame, photo) => !((frame.w / frame.h > 1.05 && photo.w / photo.h < 0.95) || (frame.w / frame.h < 0.95 && photo.w / photo.h > 1.05) || photo.w * photo.h < frame.w * frame.h * 0.9);

/**
 * How a picture is drawn upright: turned clockwise by `turn` (0, 90 or 270 degrees), after being mirrored
 * when `mirror`. For a w × h picture drawn at (-w/2, -h/2): the canvas size and the numbers for setTransform.
 */
export function uprightMatrix(w, h, turn, mirror) {
  const [cos, sin] = turn === 90 ? [0, 1] : turn === 270 ? [0, -1] : [1, 0], m = mirror ? -1 : 1, W = sin ? h : w, H = sin ? w : h;
  return { W, H, m: [cos * m, sin * m, -sin, cos, W / 2, H / 2] };
}
/**
 * The turn a photo needs. `held` = how the phone is held (core/hold.js: 90 = its right edge is down). The scene's
 * top is then on the left of the picture; in a selfie that is not saved as a mirror image it is on the right.
 */
export const shotTurn = (held, front, mirror) => (held && front && !mirror ? 360 - held : held);
/**
 * What becomes the photo.
 * @param {{x:number,y:number,w:number,h:number}} rect the part of the source (0..1) @param {number} w @param {number} h the source's size
 * @param {{digital?:number, turn?:number, mirror?:boolean}} o
 * @returns {{x:number, y:number, w:number, h:number, W:number, H:number, turn:number, mirror:boolean}} x, y, w, h: that part in pixels; W, H: the photo before it is turned
 */
export function cutOf(rect, w, h, { digital = 1, turn = 0, mirror = false } = {}) {
  const pw = rect.w * w, ph = rect.h * h, out = photoSize(pw, ph, digital);
  return { x: rect.x * w, y: rect.y * h, w: pw, h: ph, W: out.w, H: out.h, turn, mirror };
}

// ---------- video ----------
/** 清晰度: the long side of the recording. */
export const VIDEO_SIZES = { 720: 1280, 1080: 1920 };
export const VIDEO_FPS = [24, 30, 60];
/** 画质: megabits a second at 720p, 30 pictures a second. */
export const VIDEO_QUALITY = { std: { name: '标准', rate: 6 }, high: { name: '高', rate: 12 }, best: { name: '最高', rate: 24 } };
export const videoSet = (kept) => ({ size: oneOf([720, 1080], kept?.size, 720), fps: oneOf(VIDEO_FPS, kept?.fps, 30), quality: oneOf(Object.keys(VIDEO_QUALITY), kept?.quality, 'std'), sound: yes(kept?.sound, true) });
/** Bits a second: a larger picture and more pictures need more for the same quality, though not in proportion. */
export const videoRate = ({ size, fps, quality }) => VIDEO_QUALITY[quality].rate * 1e6 * (size === 1080 ? 1.75 : 1) * (fps === 60 ? 1.5 : 1);
/** About how many megabytes a minute takes, for the settings. */
export const megabytesAMinute = (set) => Math.round((videoRate(set) + (set.sound ? 128e3 : 0)) * 60 / 8 / 1e6);

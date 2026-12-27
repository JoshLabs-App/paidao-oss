// Camera stream. 'user' = front camera, 'environment' = back camera.
// A deviceId picks one exact lens (ultra-wide, telephoto …) on phones that list them. In the
// Android app the back camera is the phone's own (web/nativecam.js), which zooms through all lenses;
// the iPhone offers a page such a camera itself (iOS 17), and the iPhone app says which lenses are in it.
import { pickLenses } from './core/lens.js';
import { nativeCameras, isNative } from './native.js';
import { multiCamera, openNativeCamera, nativeClosed } from './nativecam.js';

const nativeZoom = new WeakMap(); // track -> the app camera behind it
let nativeFailed = 0; // the app camera let us down twice: stay with the browser's
let rate = 30;

/**
 * @param {HTMLVideoElement} video
 * @param {{facing:'user'|'environment', deviceId?:string|null, fps?:number, still?:boolean}} want fps: pictures a second, for a video (30 = as the
 *   camera likes); still: photos at full size will be asked for (the Android app's camera is opened for that; a browser's needs nothing)
 * @returns the camera; `pro` is what 专业 sets by hand: the track itself, or the Android app's camera standing in for it
 */
export async function openCamera(video, { facing, deviceId = null, fps = 30, still = false }) {
  rate = fps;
  const multi = facing === 'environment' && nativeFailed < 2 ? multiCamera() : null;
  if (multi) {
    const cam = await openMulti(video, multi, { fps, still }).catch((e) => { console.warn('app camera', e); return null; });
    if (cam) return cam;
  }
  await nativeClosed();
  let stream = await openStream(facing, deviceId || await usualCamera(facing));
  if (!deviceId) { // the first time, the cameras have no names until the user has said yes
    const main = await usualCamera(facing), got = stream.getVideoTracks()[0].getSettings?.().deviceId;
    if (main && got && main !== got) { for (const t of stream.getTracks()) t.stop(); stream = await openStream(facing, main); }
  }
  if (!deviceId && allLenses(facing)?.label === stream.getVideoTracks()[0].label && !zoomOf(stream.getVideoTracks()[0])) {
    noZoom = true; // iOS 16: that camera could never leave its widest lens
    for (const t of stream.getTracks()) t.stop();
    stream = await openStream(facing, await usualCamera(facing));
  }
  await play(video, stream);
  const track = stream.getVideoTracks()[0];
  const settings = track.getSettings?.() || {};
  const hw = zoomOf(track), own = allLenses(facing), all = own && own.label === track.label ? own : null;
  return { stream, track, facing: settings.facingMode || facing, deviceId: all ? null : settings.deviceId || deviceId, hwZoom: hw, multi: all, label: track.label, pro: track };
}
function zoomOf(track) {
  const z = track.getCapabilities?.().zoom;
  return z && z.max > z.min ? { min: z.min, max: z.max } : null;
}

let noZoom = false;
/** iPhone app: the camera on that side that changes lenses by itself, or undefined. */
const allLenses = (facing) => (noZoom ? undefined : nativeCameras().find((c) => c.label && c.facing === facing && c.lenses.length > 1));
async function usualCamera(facing) {
  const own = allLenses(facing), d = own && (await listCameras()).find((x) => x.label === own.label);
  return d?.deviceId || mainCamera(facing);
}

/** The phone's main camera on that side. Asking only for "the back camera" can give the ultra-wide. */
async function mainCamera(facing) {
  const main = pickLenses(await listCameras(), facing, nativeCameras()).main;
  return main?.label ? main.deviceId : null;
}

async function openStream(facing, deviceId) {
  // 4:3 is the whole sensor: a 16:9 picture has its sides cut off and looks like a longer lens
  const size = { width: { ideal: 1920 }, height: { ideal: 1440 }, ...(rate === 30 ? {} : { frameRate: { ideal: rate } }) };
  if (!isNative && /Android/.test(navigator.userAgent)) size.zoom = true; // Chrome only offers zoom when asked for it here
  const side = { facingMode: { ideal: facing }, ...size };
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: false, video: deviceId ? { deviceId: { exact: deviceId }, ...size } : side });
  } catch (e) {
    if (!deviceId) throw e;
    // that lens is gone or busy: fall back to the side's default camera
    return navigator.mediaDevices.getUserMedia({ audio: false, video: side });
  }
}

async function play(video, stream) {
  video.srcObject = stream;
  await video.play().catch(() => {});
  await new Promise((ok) => (video.readyState >= 2 ? ok() : video.addEventListener('loadeddata', ok, { once: true })));
}

/** The Android app's own camera. */
async function openMulti(video, multi, want) {
  let cam;
  try { cam = await openNativeCamera({ id: multi.id, ...want }); } catch (e) {
    if (e.message !== 'permission') { nativeFailed++; throw e; }
    // not allowed yet: let the page ask, which is the question the user knows, then try again
    for (const t of (await openStream('environment', null)).getTracks()) t.stop();
    cam = await openNativeCamera({ id: multi.id, ...want });
  }
  nativeFailed = 0;
  const stream = new MediaStream([cam.track]);
  nativeZoom.set(cam.track, cam);
  await play(video, stream);
  return { stream, track: cam.track, facing: 'environment', deviceId: null, hwZoom: { min: cam.min, max: cam.max }, multi, label: '', pro: cam.pro };
}

/** Set the camera's own zoom. */
export async function setHardwareZoom(track, zoom) {
  const own = nativeZoom.get(track);
  if (own) { own.setZoom(zoom); return true; }
  try { await track.applyConstraints({ advanced: [{ zoom }] }); return true; } catch { return false; }
}

// ---------- the lamp, and photos at full size ----------
/** Has this camera a lamp that can be lit? */
export const hasTorch = (track) => { try { const own = nativeZoom.get(track); return own ? !!own.setTorch : !!track?.getCapabilities?.().torch; } catch { return false; } };
export async function setTorch(track, on) {
  const own = nativeZoom.get(track);
  try { if (own) await own.setTorch(on); else await track.applyConstraints({ advanced: [{ torch: on }] }); return true; } catch { return false; }
}
/** The most pictures a second this camera gives, as far as it says. */
export const fastest = (track) => { try { return nativeZoom.get(track)?.fps || track?.getCapabilities?.().frameRate?.max || 30; } catch { return 30; } };
/** Can this camera focus and meter at a place of its picture? A browser's may, but does not say which way up it takes the place. */
export const canPoint = (track) => !!nativeZoom.get(track)?.point;
/** @param {{x:number,y:number}|null} at 0..1 in the camera's picture; null: by itself again @param {boolean} [lock] and keep this brightness */
export const pointAt = (track, at, lock) => nativeZoom.get(track)?.point?.(at, lock);
/** Must this camera be opened anew when 全分辨率 is switched on or off? */
export const opensForStills = (track) => !!nativeZoom.get(track)?.still;
/** Can this camera be asked for a photo larger than its video? */
export const hasStill = (track) => (nativeZoom.has(track) ? !!nativeZoom.get(track).still : typeof ImageCapture === 'function' && !!track);
/** The largest photo that is any use here: more pixels would not fit the memory of a phone (core/drive.js PHOTO_LONG). */
const STILL_LONG = 4096;
/**
 * A photo from the camera itself, much larger than a picture of its video on most phones.
 * @param {MediaStreamTrack} track @param {{flash?:boolean, timeout?:number}} [o] flash: with the camera's own flash, if it has one for photos
 * @returns {Promise<Blob|null>} null: this camera cannot, or it took too long (some phones never answer)
 */
export async function takeStill(track, { flash = false, timeout = 5000 } = {}) {
  if (!hasStill(track) || track.readyState !== 'live') return null;
  const own = nativeZoom.get(track), long = own?.pro?.getSettings?.().exposureTime / 5; // ms, twice: the picture, and the camera's work on it
  if (long > 0) timeout += long;
  const work = (own ? own.still() : (async () => {
    const cap = (track.__capture ||= new ImageCapture(track)), can = await cap.getPhotoCapabilities().catch(() => null), want = {};
    const w = can?.imageWidth?.max, h = can?.imageHeight?.max;
    if (w > 0 && h > 0) { const k = Math.min(1, STILL_LONG / Math.max(w, h)); want.imageWidth = Math.round(w * k); want.imageHeight = Math.round(h * k); }
    const mode = flash ? 'flash' : 'off';
    if (can?.fillLightMode?.includes(mode)) want.fillLightMode = mode;
    return cap.takePhoto(want);
  })()).catch((e) => { console.warn('no full-size photo', e); return null; });
  let timer;
  const late = new Promise((ok) => { timer = setTimeout(() => ok(null), timeout); });
  const blob = await Promise.race([work, late]);
  clearTimeout(timer);
  return blob?.size ? blob : null;
}
/** Does a photo from this camera have a flash of its own (brighter and shorter than the lamp)? */
export async function stillFlash(track) {
  if (nativeZoom.has(track)) return !!nativeZoom.get(track).stillFlash;
  try { return !!(await (track.__capture ||= new ImageCapture(track)).getPhotoCapabilities()).fillLightMode?.includes('flash'); } catch { return false; }
}
/** Does the app's own camera report every picture's exposure? (A browser only knows what was set by hand.) */
export const tellsExposure = (track) => nativeZoom.has(track);

/** All cameras; labels are only filled in after the user allowed the camera once. */
export async function listCameras() {
  try {
    return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  } catch { return []; }
}

export function closeCamera(video) {
  const s = video.srcObject;
  if (s) for (const t of s.getTracks()) { const own = nativeZoom.get(t); if (own) own.close(); else t.stop(); }
  video.srcObject = null;
}

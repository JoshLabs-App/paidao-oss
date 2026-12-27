// Bridge to the Android app (android/) and the iPhone app (ios/). Inside an app, window.PaidaoNative is the
// native object it adds to the page (MainActivity.Bridge, Bridge.swift: same methods); in a normal browser
// everything here is a no-op and the web app uses its browser fallbacks.
const N0 = typeof window !== 'undefined' ? window.PaidaoNative : undefined;
// The first Android shell (say/stop/savePhoto only) still loads this site: treat it as a
// browser, except for its voice, until it is replaced by the current app.
const N = N0 && typeof N0.saveBegin === 'function' ? N0 : undefined;
const OLD = N0 && !N ? N0 : undefined;

export const isNative = !!N;

/** {versionName, versionCode, bundleId, platform: 'ios' in the iPhone app} of the app, or null in a browser. */
export function nativeInfo() {
  try { return N ? JSON.parse(N.info()) : null; } catch { return null; }
}

/** What the phone calls the place the app's pictures go to. */
export const galleryName = isNative && nativeInfo()?.platform === 'ios' ? '手机相册' : '手机相册（DCIM/拍到）';

/** Android apps up to 1.0.8 have no file chooser: an <input type=file> does nothing in them. */
export const canPickFiles = () => !N0 || (nativeInfo()?.versionCode ?? 0) >= 109;

const CHUNK = 3 * 256 * 1024; // multiple of 3, so each piece is whole base64
function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * Save a photo or video into the phone's gallery (DCIM/拍到). Returns the content:// uri.
 * The file goes over in pieces so a long video doesn't make one giant string.
 */
export async function saveToGallery(blob, name, mime) {
  if (!N) throw new Error('not in the app');
  return handOver(blob, name, mime, (id) => N.saveEnd(id));
}
/** The iPhone app shares a file, not a gallery entry (it may only add to the gallery, not read it); null elsewhere. */
export const shareFile = typeof N?.shareEnd === 'function' ? (blob, name) => handOver(blob, name, '', (id) => N.shareEnd(id)) : null;
/** The Android app puts a file that is not a picture (a preset) into the phone's Download/拍到; null elsewhere and in older apps. */
export const downloadFile = typeof N?.downloadBegin === 'function' ? (blob, name) => handOver(blob, name, '', (id) => N.saveEnd(id), (n) => N.downloadBegin(n)) : null;

async function handOver(blob, name, mime, finish, begin = (n, m) => N.saveBegin(n, m)) {
  const id = begin(name, mime || blob.type);
  if (!id) throw new Error('gallery refused');
  try {
    // Read a part at a time: a video of some minutes is larger than all the memory a page gets. (Reading also lets the page go on.)
    for (let at = 0; at < blob.size; at += CHUNK * 8) {
      const bytes = new Uint8Array(await blob.slice(at, at + CHUNK * 8).arrayBuffer());
      for (let i = 0; i < bytes.length; i += CHUNK) if (!N.saveChunk(id, b64(bytes.subarray(i, i + CHUNK)))) throw new Error('write failed');
    }
    const uri = finish(id);
    if (!uri) throw new Error('finish failed');
    return uri;
  } catch (e) {
    N.saveAbort(id);
    throw e;
  }
}

/** Apps from 1.0.111 on can move their own gallery files to the phone's bin and back. */
export const canTrashInGallery = typeof N?.galleryTrash === 'function';
/** → 'trashed' (in the phone's bin for 30 days), 'deleted' (cannot be taken back out: Android 10, iPhone), 'gone' (somebody deleted it there before) or '' (failed). */
export function trashInGallery(uri) { try { return canTrashInGallery ? N.galleryTrash(uri, true) : ''; } catch { return ''; } }
export function untrashInGallery(uri) { try { return canTrashInGallery && N.galleryTrash(uri, false) === 'restored'; } catch { return false; } }
/** The file of exactly this name that this app put in DCIM/拍到, or ''. */
export function findInGallery(name) { try { return canTrashInGallery ? N.galleryFind(name) : ''; } catch { return ''; } }

/** 手机相册: apps from 2026-12-23 on let the page look through the phone's own photos (PhoneLibrary.kt / .swift). A browser cannot. */
export const canBrowsePhone = typeof N?.phoneList === 'function';
/** 'all', 'some' (only the ones the owner picked), 'ask' (not asked yet) or 'no'. */
export function phoneAccess() { try { return canBrowsePhone ? N.phoneAccess() || 'no' : 'no'; } catch { return 'no'; } }
/** The phone's own question. @returns {Promise<string>} 'all' | 'some' | 'no' */
export const askPhone = () => new Promise((ok) => { window.__paidaoPhone = ok; N.phoneAsk(); });
export function phoneSettings() { N?.phoneSettings(); }
const phoneJson = (f) => { try { return JSON.parse(f() || '[]'); } catch (e) { console.error(e); return []; } };
/** @returns {{id:string, name:string, n:number}[]} the phone's folders / albums with photos in them */
export const phoneAlbums = () => phoneJson(() => N.phoneAlbums());
/** @returns {{id:string, t:number}[]} newest first; album '' = all */
export const phoneList = (album, from, count) => phoneJson(() => N.phoneList(album, from, count));
/** Address of a photo with a long side of about `size` pixels; 0 = the photo itself (at most 4096, always something a page can read). */
export const phonePic = (id, size) => `${location.origin}/phone/pic?id=${encodeURIComponent(id)}&s=${size}`;
/** The photo itself, as a file. */
export async function loadPhone(id, taken) {
  const r = await fetch(phonePic(id, 0));
  if (!r.ok) throw new Error(`photo ${r.status}`);
  const blob = await r.blob();
  return new File([blob], decodeURIComponent(r.headers.get('X-Name') || '') || 'photo.jpg', { type: blob.type || 'image/jpeg', lastModified: taken || Date.now() });
}
export function shareUri(uri, mime) { N?.share(uri, mime); }
export function nativeSpeak(text) { if (N) N.speak(text); else OLD?.say?.(text); }
export function nativeStopSpeaking() { if (N) N.stopSpeaking(); else OLD?.stop?.(); }
export const hasNativeSpeech = () => (!!N && N.ttsReady()) || typeof OLD?.say === 'function';
export function keepScreenOn(on) { N?.keepScreenOn(!!on); }
/** The Android app's volume keys are the shutter while the camera shows (window.__paidaoShutter); older apps cannot. */
export function shutterKeys(on) { try { N?.shutterKeys?.(!!on); } catch { /* older app */ } }
/** Match the phone's status and navigation bars to the page. */
export function setBars(dark) { N?.setBars(dark ? '#0d0d0c' : '#f3f0ea', !dark); }
/** While busy (recording, saving), the app holds back installing its own update. */
export function setBusy(on) { N?.setBusy(!!on); }
// Which web bundle this page was loaded from, read as early as possible: the app may download a newer bundle while the
// page is still starting, and that one has not been tried yet, so this page must not vouch for it.
const BOOT_BUNDLE = (() => { try { return (N && nativeInfo()?.bundleId) || ''; } catch { return ''; } })();
/** The page started fine: the app keeps the web bundle this page came from if that is its newly downloaded one (else it rolls back). */
export function bootHealthy() { try { N?.bootHealthy?.(BOOT_BUNDLE); } catch { /* older app */ } }
/** The phone's cameras with their real optics ({id, facing, f, w, h, lenses}, mm); [] in a browser and in apps before 1.0.26. */
export const nativeCameras = (() => {
  let list = null;
  return () => { try { list ??= N?.cameras ? JSON.parse(N.cameras()) : []; } catch { list = []; } return list; };
})();

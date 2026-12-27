// Small file helpers for the camera and the album: names, JPEG blobs, thumbnails, downloads.
export const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
/** The name a photo or video goes out under: an edited one has its own, so the phone keeps the first version too. */
export const outName = (it) => (it.edited ? it.name.replace(/(\.\w+)$/, `-edit-${stamp().slice(11)}$1`) : it.name);
export const canvasBlob = (c, type = 'image/jpeg', q = 0.92) => new Promise((ok) => c.toBlob(ok, type, q));
export function thumbOf(src, w, h, long = 360) {
  const k = Math.min(1, long / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return canvasBlob(c, 'image/jpeg', 0.8);
}
export function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

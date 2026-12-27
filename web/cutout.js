// Drawing the photo out of the camera's picture (the part that was in the viewfinder, mirrored and turned
// upright), and the finished photo out of the original. Used by the page (web/shoot.js, web/darkroom.js)
// and by the darkroom's worker (web/develop-worker.js).
import { uprightMatrix } from './core/drive.js';
import { cropEdited, cropTransform } from './core/lrgeom.js';
import { lookStats } from './core/lrstats.js';
import { developPixels } from './core/lrextra.js';

/**
 * @param {HTMLCanvasElement|OffscreenCanvas} canvas gets the photo's size
 * @param {CanvasImageSource} src
 * @param {{x:number, y:number, w:number, h:number, W:number, H:number, turn:number, mirror:boolean}} cut core/drive.js cutOf
 */
export function cutOut(canvas, src, cut) {
  const { W, H, m } = uprightMatrix(cut.W, cut.H, cut.turn, cut.mirror);
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.setTransform(...m);
  g.drawImage(src, cut.x, cut.y, cut.w, cut.h, -cut.W / 2, -cut.H / 2, cut.W, cut.H);
  g.setTransform(1, 0, 0, 1, 0, 0);
  return canvas;
}
/** The long side of a finished photo is at most this, as in the editor (web/editor-view.js finished). */
const PHOTO_LONG = 4096;
/**
 * The finished photo: the original cropped as its edit says (core/batch.js plainEdit: nothing else is
 * moved or drawn on it), then its colours.
 * @param {HTMLCanvasElement|OffscreenCanvas} raw the original; without a crop it becomes the finished photo itself
 * @param {{preset:string, shot?:object}} item the filter, or the edit
 * @param {(w:number, h:number)=>(HTMLCanvasElement|OffscreenCanvas)} sheet makes a canvas whose pixels are read
 */
export function developed(raw, item, sheet) {
  const { width: w, height: h } = raw, pixels = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height), crop = item.shot?.crop;
  let c = raw, img, cut = null;
  if (crop && cropEdited(crop)) {
    const t = cropTransform(crop, w, h, PHOTO_LONG);
    cut = { scale: t.k, stats: lookStats(pixels(raw).data, w, h), photo: [w, h] };
    c = sheet(t.w, t.h);
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.setTransform(...t.m); g.drawImage(raw, 0, 0); g.setTransform(1, 0, 0, 1, 0, 0);
  }
  img = pixels(c);
  developPixels(img.data, c.width, c.height, item, cut);
  c.getContext('2d').putImageData(img, 0, 0);
  return c;
}
/** What the viewfinder shows, small and upright: the album's picture of a photo until that is finished, and of a video. */
export function smallView(view, turn, long = 360) {
  const { width: w, height: h } = view, k = Math.min(1, long / Math.max(w, h));
  return cutOut(document.createElement('canvas'), view, { x: 0, y: 0, w, h, W: Math.round(w * k), H: Math.round(h * k), turn, mirror: false });
}

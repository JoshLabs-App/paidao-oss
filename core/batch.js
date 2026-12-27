// 拍到 core — 批量: one thing done to many photos of the album at once, the way Lightroom does it with
// several photos chosen. Here: which of the chosen items can take it, what a photo's edit becomes,
// which photos the darkroom's worker can make, and how the rest is told. Pure; the doing, one photo
// after another, is web/batch.js.
import { applyPreset, pasteSettings, withValue } from './lredit.js';
import { presetOp, amountKind } from './lrtune.js';
import { warpOf } from './lrwarp.js';

/**
 * What the edit of one photo becomes. Its crop, masks, mended spots, 人像, words and border stay,
 * unless the copied settings bring their own (core/lredit.js applyPreset, pasteSettings).
 * @param {object} edit the photo's edit now
 * @param {{filter?:string, amount?:number, clip?:object, edit?:object}|null} what filter = a filter, preset or LUT with its
 *   数量 (0..200); clip = copySettings of another photo; edit = this very edit; null = nothing
 */
export function batchEdit(edit, what) {
  if (what?.edit) return what.edit;
  if (what?.clip) return pasteSettings(edit, what.clip);
  if (!what?.filter) return edit;
  const { filter, amount = 100 } = what, to = applyPreset(edit, presetOp(filter), amount);
  return amount !== 100 && amountKind(to, filter) === 'profile' ? withValue(to, 'ProfileAmount', amount) : to; // one of 拍到's own: its 数量 is a setting
}

/**
 * Can the darkroom's worker make this photo (web/develop-worker.js)? It has the photo's pixels, the
 * crop, the colours, the detail and the masks. What is drawn with the page's help, it cannot:
 * mended spots, faces, 几何, 移除色差, words and borders.
 */
export const plainEdit = (edit) => !(edit.spots?.length || edit.portrait?.length || edit.texts?.length || edit.frame || edit.s?.AutoLateralCA || warpOf(edit, 4, 3));

/** Of the chosen items: the photos that can be changed, and how many cannot: videos (their colours are changed in the editor, one at a time) and photos from before originals were kept. */
export function sortOut(items) {
  const photos = items.filter((x) => x.type === 'photo' && x.raw), videos = items.filter((x) => x.type === 'video').length;
  return { photos, videos, old: items.length - photos.length - videos };
}
/** "2 段视频和 1 张没有原片的旧照片不会变", or '' when everything chosen is changed. */
export function leftOut({ videos, old }) {
  const who = [videos && `${videos} 段视频`, old && `${old} 张没有原片的旧照片`].filter(Boolean).join('和 ');
  return who && `${who}不会变`;
}

/**
 * What is said at the end. @param {string} said "已给 {n} 张照片套上「…」": {n} = how many have it now
 * @param {{all:number, done:number, bad?:number, full?:boolean}} r all = photos to do; done = made, or already like that; bad = could not be made; full = no space left on the phone
 */
export function batchSaid(said, { all, done, bad = 0, full = false }) {
  if (done + bad < all) return `${full ? '手机空间不够了' : '停下了'}：${all} 张里做好了 ${done} 张`;
  return `${done ? said.replace('{n}', done) : '一张都没做成'}${bad ? `${done ? '，另有 ' : '：'}${bad} 张打不开` : ''}`;
}

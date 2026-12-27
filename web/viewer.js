// One photo or video on its own page (#result): play, turn to the next one, 留用 / 排除, share, delete.
// A photo that still has its original opens in the editor instead (web/editor.js), and so does a
// video that was edited; videos, and photos from before originals were kept, open here.
import { isNative, galleryName, shareFile, shareUri } from './native.js';
import { outName, IOS } from './files.js';
import { getItem, keepItem } from './album.js';
import { addCopy, createRemover } from './gallery.js';
import { openEditor, showRestored, videoEditable } from './editor.js';
import { Pager } from './pager.js';
import { ViewerZoom } from './zoom.js';
import { flagBar } from './flags.js';

const $ = (id) => document.getElementById(id);

/**
 * @param {{state:object, show:(view:string)=>void, toast:Function, clock:(s:number)=>string, ready:(item:object)=>Promise<object>, camera:()=>void, album:()=>void, last:()=>void, saveToPhone:(blob:Blob, name:string)=>Promise<void>, choose:(id:number)=>void}} h
 *   state: the app's S (view, item, viewerFrom); ready: a photo that is still being finished, once it is; camera / album: go there; last: the album button on the camera page shows the newest again
 */
export function initViewer({ state: S, show, toast, clock, ready, camera, album, last, saveToPhone, choose }) {
  const pager = new Pager(document.querySelector('.r-media'), { parts: () => [$('photo'), $('r-video')], turn: (id) => turnTo(id, S.viewerFrom), count: (text) => { if (text) $('r-info').textContent += ` · ${text}`; } });
  const flags = flagBar({ item: () => S.item, toast, choose: (id) => { pager.close(); choose(id); } }); // 留用 / 排除, the same two buttons as under a photo in the editor
  document.querySelector('.r-media').after(flags.el);
  const zoom = new ViewerZoom(document.querySelector('.r-media'), $('photo'), $('r-video'), pager);
  addEventListener('keydown', (e) => { if (S.view === 'result' && /^Arrow(Left|Right)$/.test(e.key)) { e.preventDefault(); pager.step(e.key === 'ArrowRight' ? 1 : -1); } });

  /** 上一张 / 下一张, from the editor or the viewer. */
  async function turnTo(id, from) {
    const item = await getItem(id);
    $('r-video').pause();
    if (item) await openViewer(item, from); else album();
    if (S.view !== 'result') pager.close();
    return true;
  }
  async function openViewer(item, from) {
    item = await ready(item);
    if ((item.type === 'photo' && item.raw) || (item.type === 'video' && item.edited && videoEditable())) return openEditor(item, from); // an edited video shows its edit only there
    S.item = item; S.viewerFrom = from;
    const isPhoto = item.type === 'photo';
    $('photo').hidden = !isPhoto;
    $('r-video').hidden = isPhoto;
    $('r-edit').hidden = isPhoto || !videoEditable();
    $('r-info').textContent = new Date(item.created).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
      + (item.type === 'video' ? ` · ${clock(item.seconds || 0)}` : '');
    $('r-saved').textContent = isNative ? (item.galleryUri ? `已在${galleryName}` : '已保存在应用相册')
      : '已保存在相册' + (IOS ? '。要放进手机相册，点「存到手机」→「存储图像/视频」' : '');
    $('r-save').textContent = isNative ? '分享' : '存到手机';
    const vid = $('r-video');
    if (vid.src) { URL.revokeObjectURL(vid.src); vid.removeAttribute('src'); }
    if (isPhoto) await drawBlob(item.blob); else { vid.src = URL.createObjectURL(item.blob); vid.play().catch(() => {}); }
    zoom.resetZoom();
    show('result');
    pager.open(item.id); flags.show(true);
  }
  async function drawBlob(blob) {
    const bmp = await createImageBitmap(blob);
    const out = $('photo');
    out.width = bmp.width; out.height = bmp.height;
    out.getContext('2d').drawImage(bmp, 0, 0);
    bmp.close?.();
  }
  /** 存到手机 / 分享: the share sheet in a browser; in the apps, into the gallery first, then the system share. */
  async function shareItem(it) {
    if (!it) return;
    const name = outName(it);
    if (!isNative) return saveToPhone(it.blob, name);
    try {
      if (!it.galleryUri) try { await addCopy(it, name); await keepItem(it); } catch (e) { if (!shareFile) throw e; }
      if (shareFile) { await shareFile(it.blob, name); return; }
      shareUri(it.galleryUri, it.mime);
    } catch (e) { console.error(e); toast('分享失败'); }
  }
  const removeItem = createRemover({
    toast,
    leave: async (next, from) => { $('r-video').pause(); S.item = null; if (next) await turnTo(next, from); else { pager.close(); album(); } },
    restored: async (id) => { if (S.view === 'edit') await showRestored(id); else if (S.view === 'result') await turnTo(id, S.viewerFrom); else if (S.view === 'album') album(); else last(); },
  });

  $('r-back').onclick = () => { $('r-video').pause(); if (S.viewerFrom === 'camera') camera(); else album(); };
  $('r-again').onclick = () => { $('r-video').pause(); camera(); };
  $('r-save').onclick = () => shareItem(S.item);
  $('r-edit').onclick = () => { const it = S.item; if (!it || pager.busy) return; $('r-video').pause(); pager.close(); openEditor(it, S.viewerFrom); };
  $('r-delete').onclick = () => { const next = pager.near[1] || pager.near[-1]; if (S.item && !pager.busy) removeItem(S.item, next?.id, S.viewerFrom).catch((e) => { console.error(e); toast('删除失败'); }); };
  return { openViewer, turnTo, shareItem, removeItem };
}

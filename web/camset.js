// 设置 of the camera: what is not needed for every shot. One sheet, its rows made from the list below.
// A choice counts from the moment it is made and is kept on the phone (prefs).
import { GRIDS } from './core/aids.js';
import { VIDEO_FPS, VIDEO_QUALITY, megabytesAMinute, videoSet } from './core/drive.js';
import { hasStill, fastest } from './camera.js';
import { el } from './editor-panels.js';

const $ = (id) => document.getElementById(id);
const picksOf = (list) => Object.entries(list).map(([k, g]) => [k, g.name]);

/**
 * A row with one choice of several.
 * @param {{of:object, key:string, name:string, note?:string|(()=>string), picks:[any, string][], did?:()=>void}} r
 *   of, key: where the choice is kept; note: a line under the name (a function: asked again after each choice)
 */
export function picksRow(r) {
  const note = r.note ? el('small') : null, say = () => { if (note) note.textContent = typeof r.note === 'function' ? r.note() : r.note; };
  const mark = () => { for (const b of box.children) { const on = b.dataset.value === String(r.of[r.key]); b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); } };
  const box = el('div', { role: 'radiogroup', 'aria-label': r.name, 'data-set': r.key },
    r.picks.map(([value, name]) => el('button', { role: 'radio', 'data-value': String(value), onclick: () => { r.of[r.key] = value; r.did?.(); mark(); say(); } }, name)));
  mark(); say();
  return el('div', { class: 'choices' }, el('span', {}, r.name, note), box);
}

export class CamSettings {
  /**
   * @param {{prefs:object, save:()=>void, finder:()=>object|null, aids:()=>void, photo:()=>void, video:()=>void, track:()=>object|null}} h
   *   finder: the viewfinder (web/viewfinder.js); aids, photo, video: something of 取景辅助, 照片 or 视频 is different now; track: the camera in use
   */
  constructor(h) {
    this.h = h;
    h.prefs.video = videoSet(h.prefs.video);
    $('cam-set').onclick = () => this.open();
    $('cam-video').onclick = () => this.open('视频');
    $('camset-close').onclick = () => this.close();
    $('camset').addEventListener('click', (e) => { if (e.target === $('camset')) this.close(); });
    this.paint();
  }
  /** What a video is recorded with, on the button that leads here. */
  paint() { const { size, fps } = this.fits(); $('cam-video').textContent = `${size}p${fps === 30 ? '' : ` ${fps}`}`; }
  /** The camera's most pictures a second, as far as it says. */
  fastest() { return fastest(this.h.track()); }
  /** The video settings this camera can do. */
  fits() { const v = this.h.prefs.video; return { ...v, fps: v.fps > this.fastest() + 1 ? 30 : v.fps }; }

  /** The rows: {of: the object the setting is kept in, key, name, note, picks: [[value, name]…] (without: a switch), did: what to do then}. */
  sections() {
    const { prefs, finder, aids, photo, track } = this.h, seen = !!finder()?.gl; // without the graphics card the picture cannot be read
    const aid = (key, name, note, picks) => ({ of: prefs.aids, key, name, note, picks, did: aids });
    const shot = (key, name, note) => ({ of: prefs.photo, key, name, note, did: photo });
    const film = (key, name, note, picks) => ({ of: prefs.video, key, name, note, picks, did: () => { this.paint(); this.h.video(); } });
    return [
      ['取景辅助', [
        aid('grid', '构图线', '', picksOf(GRIDS)),
        aid('level', '水平仪', '手机拿平了线变成金色；平放着往下拍，两个十字对上就是正俯拍'),
        seen && aid('histogram', '直方图', '画面从暗到亮的分布，挤在右边就是太亮了'),
        seen && aid('zebra', '过曝提示', '亮到没有细节的地方显示斜纹'),
        seen && aid('peaking', '对焦提示', '清晰的边缘显示红色，手动对焦时好用'),
      ]],
      ['照片', [
        track() && hasStill(track()) && shot('full', '全分辨率', '用相机完整的像素拍，放大看更清楚；按下快门后要端稳，等响一声再动'),
        shot('mirror', '自拍镜像', '打开：和取景时看到的一样；关掉：和别人眼里的你一样，衣服上的字是正的'),
      ]],
      ['视频', [
        film('size', '清晰度', '1080p 更清楚，旧手机可能会卡', [[720, '720p'], [1080, '1080p']]),
        film('fps', '每秒帧数', '24 像电影，60 动作更顺', VIDEO_FPS.filter((f) => f <= this.fastest() + 1).map((f) => [f, String(f)])),
        film('quality', '画质', () => `一分钟大约 ${megabytesAMinute(this.fits())} MB`, picksOf(VIDEO_QUALITY)),
        film('sound', '录声音', ''),
      ]],
    ];
  }

  /** @param {string} [at] the part to begin with */
  open(at) {
    this.build(); $('camset').hidden = false;
    const panel = $('camset').firstElementChild, to = at && [...$('camset-rows').children].find((x) => x.className === 'label' && x.textContent === at);
    panel.scrollTop = to ? to.offsetTop - panel.offsetTop - 18 : 0;
  }
  /** @returns {boolean} whether it was open */
  close() { const was = !$('camset').hidden; $('camset').hidden = true; return was; }

  build() {
    const rows = [], keep = (r) => ({ ...r, did: () => { this.h.save(); r.did?.(); } });
    for (const [title, list] of this.sections()) {
      const some = list.filter(Boolean).map(keep);
      if (some.length) rows.push(el('span', { class: 'label' }, title), ...some.map((r) => (r.picks ? picksRow(r) : this.toggle(r))));
    }
    $('camset-rows').replaceChildren(...rows);
  }
  toggle(r) {
    return el('label', { class: 'switch' }, el('span', {}, r.name, r.note ? el('small', {}, r.note) : null),
      el('input', { type: 'checkbox', 'data-set': r.key, checked: !!r.of[r.key], onchange: (e) => { r.of[r.key] = e.target.checked; r.did(); } }), el('i'));
  }
}

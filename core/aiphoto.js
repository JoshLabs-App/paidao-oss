// AI 修图: the templates the app shows. What each one asks for is worker/templates.js (same ids).
export const AI_TEMPLATES = [
  { id: 'enhance', name: '一键优化', note: '曝光、颜色、清晰度一起修好' },
  { id: 'portrait', name: '人像虚化', note: '背景虚化，脸上的光柔和一点' },
  { id: 'golden', name: '夕阳', note: '换成日落前的暖光' },
  { id: 'night', name: '夜景提亮', note: '提亮、去噪点，保留夜晚气氛' },
  { id: 'clean', name: '去路人', note: '去掉背景里的路人和杂物' },
  { id: 'sky', name: '蓝天', note: '阴天换成蓝天白云' },
  { id: 'studio', name: '影棚背景', note: '背景换成浅灰影棚' },
  { id: 'food', name: '美食', note: '菜更有光泽，桌面更干净' },
  { id: 'product', name: '商品白底', note: '东西不变，背景换成纯白' },
];
/** 自己写: the user says in a sentence what to change. worker/wish.js reads it first. */
export const AI_OWN = { id: 'own', name: '自己写' };
export const AI_WISH_MAX = 60; // characters
export const AI_WISHES = ['背景换成海边', '加一点雪', '换成秋天', '天空换成晚霞', '衣服换成西装', '变成油画', '加一束花', '去掉后面的车'];
export const AI_LONG = 1280; // the long side sent and returned (worker/api.js takes no more)

/** The size to send: long side at most AI_LONG, both sides a multiple of 16 (the photo is cropped by a few pixels, not stretched). */
export function aiSize(w, h) {
  const k = Math.min(1, AI_LONG / Math.max(w, h)), to16 = (v) => Math.max(256, Math.floor(v * k / 16) * 16);
  return { w: to16(w), h: to16(h) };
}

/** What to tell the user when no picture came back. `now` decides the local time the day's allowance starts again (00:00 UTC). */
export function aiError(code, now = new Date()) {
  if (code === 'address' || code === 'day') {
    const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
    const at = `${next.getDate() === now.getDate() ? '今天' : '明天'} ${String(next.getHours()).padStart(2, '0')}:${String(next.getMinutes()).padStart(2, '0')}`;
    return code === 'address' ? `你今天的 AI 修图次数用完了，${at} 后再来` : `今天大家的 AI 修图次数用完了，${at} 后再来`;
  }
  if (code === 'offline') return 'AI 修图要联网，检查一下网络再试';
  if (code === 'wish') return '这个要求不能修，换个说法试试（不算次数）';
  if (code === 'refused') return '这张照片 AI 修不了，换一张试试';
  return '这次没修成，再点一次试试（不算次数）';
}

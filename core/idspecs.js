// 证件照 sizes. Checked 2026-12-22; where each number comes from and what could not be confirmed is
// docs/ID-PHOTO.md. w, h = the print (mm), px = the file, head = crown to chin (mm, the middle of the
// allowed range), top = space above the hair (mm), kb = the largest file allowed.
// plain: the office does not accept a changed background or an edited face, so the photo's own
// background stays unless the user picks a colour.
export const ID_COLOURS = [
  { id: 'white', name: '白底', rgb: [255, 255, 255] },
  { id: 'blue', name: '蓝底', rgb: [67, 142, 219] },
  { id: 'red', name: '红底', rgb: [214, 0, 20] },
  { id: 'grey', name: '浅灰', rgb: [228, 230, 232] },
];
export const ID_GROUPS = [{ id: 'studio', name: '常用尺寸' }, { id: 'cn', name: '中国证件' }, { id: 'abroad', name: '各国签证护照' }];

const WALL = '官方不收换过底、修过图的照片：站在白墙前拍，这里只裁切';
const s = (id, group, name, w, h, pw, ph, head, top, more = {}) => ({ id, group, name, w, h, px: [pw, ph], head, top, kb: 0, plain: false, note: '', ...more });
export const ID_SPECS = [
  s('1cun', 'studio', '一寸', 25, 35, 295, 413, 22.5, 3, { note: '简历、报名、工作证常用' }),
  s('2cun', 'studio', '二寸', 35, 49, 413, 579, 31, 4),
  s('s1cun', 'studio', '小一寸', 22, 32, 260, 378, 20.5, 2.8),
  s('b1cun', 'studio', '大一寸', 33, 48, 390, 567, 30.5, 4, { note: '也叫小二寸；普通话等考试报名常用' }),
  s('s2cun', 'studio', '小二寸', 35, 45, 413, 531, 30, 4),
  s('ncre', 'studio', '计算机等级考试', 33, 48, 390, 567, 33.5, 4.8, { kb: 200, note: '底色各省不同，看报名网站' }),

  s('cn-id', 'cn', '身份证', 26, 32, 358, 441, 21.3, 1.5, { kb: 60, plain: true, note: `白底。${WALL}` }),
  s('cn-social', 'cn', '社保卡', 26, 32, 358, 441, 21.3, 1.5, { kb: 30, plain: true, note: `白底，文件大小各地不同。${WALL}` }),
  s('cn-drive', 'cn', '驾驶证', 22, 32, 260, 378, 20.5, 2.5, { plain: true, note: `白底。${WALL}` }),
  s('cn-pass', 'cn', '护照 / 通行证（冲印）', 33, 48, 390, 567, 30.5, 4, { plain: true, note: `白底。${WALL}` }),
  s('cn-pass-web', 'cn', '护照 / 通行证（网上）', 33, 44, 480, 640, 30, 3.8, { kb: 80, plain: true, note: `白底。${WALL}` }),
  s('cn-visa', 'cn', '中国签证（网上）', 33, 44, 420, 560, 30, 3.8, { kb: 120, plain: true, note: '白底或接近白色' }),

  s('us', 'abroad', '美国', 51, 51, 600, 600, 30.5, 4.5, { kb: 240, plain: true, note: `签证、护照。白底。明确不收 AI 改过的照片。${WALL}` }),
  s('eu', 'abroad', '申根', 35, 45, 413, 531, 34, 4, { plain: true, note: `浅色底。${WALL}` }),
  s('uk', 'abroad', '英国', 35, 45, 630, 810, 31.5, 5, { plain: true, note: '护照。浅灰或米白底。官方要求不裁不修，网上申请请交原片' }),
  s('ca-visa', 'abroad', '加拿大签证', 35, 45, 413, 531, 33.5, 4, { plain: true, note: `白底。${WALL}` }),
  s('ca', 'abroad', '加拿大护照 / 枫叶卡', 50, 70, 1000, 1400, 33.5, 9, { plain: true, note: '白底。官方要求不裁不修，这里只用来看头的大小合不合适' }),
  s('jp', 'abroad', '日本', 35, 45, 413, 531, 34, 4, { kb: 600, plain: true, note: `护照、签证。白底。${WALL}` }),
  s('kr', 'abroad', '韩国', 35, 45, 413, 531, 34, 4, { plain: true, note: `护照。白底。${WALL}` }),
  s('hk', 'abroad', '中国香港', 40, 50, 1280, 1600, 34, 5, { kb: 5000, plain: true, note: '护照。白底' }),
  s('tw', 'abroad', '中国台湾', 35, 45, 413, 531, 34, 4, { kb: 5000, plain: true, note: `护照。白底。${WALL}` }),
  s('sg', 'abroad', '新加坡', 35, 45, 400, 514, 30, 5, { kb: 8000, plain: true, note: `白底。${WALL}` }),
  s('au', 'abroad', '澳大利亚', 35, 45, 413, 531, 34, 4, { plain: true, note: `护照。白底或浅灰底。${WALL}` }),
  s('in', 'abroad', '印度签证', 51, 51, 600, 600, 30, 5, { kb: 300, plain: true, note: '白底' }),
];
export const idSpec = (id) => ID_SPECS.find((x) => x.id === id);
export const idSizeText = (x) => `${x.w}×${x.h} 毫米 · ${x.px[0]}×${x.px[1]} 像素${x.kb ? ` · 不超过 ${x.kb >= 1000 ? `${x.kb / 1000} MB` : `${x.kb} KB`}` : ''}`;

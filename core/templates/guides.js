// 拍到 — 「拍什么」: what to shoot and how. Written by hand, offline.
// First batch (JOSHUA 2026-12-22): 美食、风光、旅行、亲子、展厅、家居、房子、产品、人物采访、婚礼.
// Second batch, already written: 咖啡饮品、宠物、人物. Classic camera moves: ./moves.js.
//
// A subject is used straight from its templates: tap 照片 or 短片 and shoot. Each has
//   - photos: the photo templates (one camera position, lens and line each); without the
//     list the subject has a single photo template made from angle / lens / stand;
//   - film: a shot list; each shot has one camera position and one move. Timed shots stop
//     by themselves and their seconds add up to film.secs. A shot with `open: true` runs
//     until the shutter is pressed again (an interview answer, a ceremony). order: 'free'
//     = shot in whatever order the day brings (wedding, travel), ticked off one by one;
//     `part` groups such a list into sections;
//   - the seven cells of the optional detail page: stand (机位), light (光), compose (构图),
//     lens + ratio + lensWhy (镜头和比例), preset (推荐滤镜), hold (怎么拿手机), mistakes
//     (最常见的三个错); `sound` adds one line where sound matters;
//   - upright: true for rooms and interviews, where the first rule is straight verticals:
//     the phone is held level (angle 'level'), and that is what the camera checks.
//
// Rules, enforced by scripts/check-guides.mjs (npm test):
//   - every sentence is at most 16 characters and says one thing;
//   - angle / scale / move come from the fixed lists below, one move per shot;
//   - lens is a quick zoom button that exists (core/lens.js), preset a filter that exists
//     (core/color.js), ratio a picture shape that exists.
//
// Nothing here is scored: the phone can check its own angle, whether it is held straight
// and how long a take ran. Light and composition are advice only.

/**
 * Camera position. range = how far the back camera points down, in degrees (0 = level,
 * 90 = straight down, below 0 = pointing up). under = what to say when it points down
 * less than the range, over = when it points down more. margin / roll, where given, are
 * stricter than the defaults in core/shotlist.js (degrees of slack once right; how far
 * the phone may lean sideways).
 */
export const ANGLES = {
  top: { name: '正俯拍', range: [70, 90], under: '手机放平，镜头朝正下', over: null },
  high45: { name: '斜 45° 俯拍', range: [25, 65], under: '镜头再往下压一点', over: '镜头再抬起来一点' },
  eye: { name: '平视', range: [-15, 20], under: '镜头别朝上，端平', over: '手机立起来，平着拍' },
  low: { name: '仰拍', range: [-60, -6], under: '别仰太多，压回一点', over: '蹲低，镜头往上仰' },
  // straight verticals: walls, door frames and cabinets only stay upright when the phone is level
  level: { name: '端平', range: [-4, 4], margin: 2, roll: 3, under: '镜头别往上仰，端平', over: '镜头别往下俯，端平' },
};

/** How much is in the picture. */
export const SCALES = { wide: '全景', medium: '中景', close: '近景', macro: '特写' };

/**
 * Camera moves. words = how a tip may name this move; a tip that uses another move's words
 * is asking for two moves in one shot.
 */
export const MOVES = {
  still: { name: '不动', words: [] },
  push: { name: '推近', words: ['推', '走近', '靠近'] },
  pull: { name: '拉远', words: ['拉远', '后退'] },
  pan: { name: '左右摇', words: ['摇', '从左到右', '从右到左'] },
  tilt: { name: '上下摇', words: ['摇', '从下到上', '从上到下'] },
  orbit: { name: '环绕', words: ['绕', '半圈'] },
  rise: { name: '上升', words: ['升', '抬高'] },
  drop: { name: '下降', words: ['降'] },
  follow: { name: '跟拍', words: ['跟'] },
  slide: { name: '平移', words: ['平移', '横移'] },
  reveal: { name: '前景揭示', words: ['平移', '横移', '露出'] },
  spin: { name: '旋转', words: ['旋转', '转动'] },
};

/** Lens → the quick zoom buttons that can serve it (core/lens.js zoomStops ids), best first. */
export const LENSES = {
  '0.5': { name: '超广角', stops: ['ultra'] },
  '1': { name: '主镜头', stops: ['z1'] },
  '2': { name: '50mm', stops: ['z2', 'tele'] },
  '3': { name: '长焦', stops: ['tele', 'z3'] },
};

export const GUIDES = [
  {
    id: 'food', batch: 1, subject: 'bowl', name: '美食', preset: 'warm', angle: 'high45', lens: '2', ratio: '3:4',
    stand: '斜 45°，像坐着看这盘菜',
    light: '靠窗，让光从侧后方来',
    compose: '只留一盘主角，杂物收走',
    lensWhy: '退一步用 50mm，盘子不变形',
    hold: '双肘撑在桌上再按快门',
    mistakes: ['头顶灯直射，菜发灰', '用广角凑太近，盘子变形', '桌上杂物一起拍进去'],
    photos: [
      { name: '主菜', scale: 'medium', angle: 'high45', lens: '2', tip: '斜 45°，像坐着看这盘菜' },
      { name: '整桌', scale: 'wide', angle: 'top', lens: '1', tip: '手机放平，拍下整张桌子' },
      { name: '质感特写', scale: 'macro', angle: 'eye', lens: '2', tip: '贴近桌面，对焦最诱人处' },
      { name: '动手那一下', scale: 'close', angle: 'high45', lens: '2', tip: '夹起一筷子时按快门' },
    ],
    film: {
      name: '美食短片', ratio: '9:16', secs: 15,
      hold: '双肘夹紧，用上身带动手机',
      shots: [
        { name: '整桌和环境', scale: 'wide', angle: 'high45', lens: '1', move: 'still', secs: 2, tip: '站起来，拍下整张桌子' },
        { name: '主菜全貌', scale: 'medium', angle: 'top', lens: '1', move: 'drop', secs: 3, tip: '手机放平，像盖章往下降' },
        { name: '质感', scale: 'macro', angle: 'eye', lens: '2', move: 'push', secs: 3, tip: '贴近桌面，慢慢推向热气' },
        { name: '动作', scale: 'close', angle: 'high45', lens: '2', move: 'still', secs: 4, tip: '手机别动，让筷子动' },
        { name: '收尾', scale: 'medium', angle: 'eye', lens: '1', move: 'pull', secs: 3, tip: '慢慢拉远，留下第一口' },
      ],
    },
  },
  {
    id: 'scenery', batch: 1, subject: 'hill', name: '风光', preset: 'clear', angle: 'eye', lens: '0.5', ratio: '3:4',
    stand: '往前找个前景，蹲低拍',
    light: '日出后、日落前一小时拍',
    compose: '地平线压在三分线上',
    lensWhy: '超广角贴近前景，更有纵深',
    hold: '靠住栏杆或树再按快门',
    mistakes: ['地平线歪了', '地平线切在正中间', '只有远景，没有前景'],
    photos: [
      { name: '大场面', scale: 'wide', angle: 'eye', lens: '0.5', tip: '找个前景，蹲低贴近它' },
      { name: '远山', scale: 'medium', angle: 'eye', lens: '3', tip: '用长焦，把远山叠在一起' },
      { name: '倒影', scale: 'wide', angle: 'eye', lens: '1', tip: '贴近水面，上下对称着拍' },
      { name: '天空', scale: 'wide', angle: 'eye', lens: '0.5', tip: '云好看时，天空占三分之二' },
    ],
    film: {
      name: '风光短片', ratio: '9:16', secs: 15,
      hold: '找东西靠住，呼吸放慢',
      shots: [
        { name: '开场全景', scale: 'wide', angle: 'eye', lens: '0.5', move: 'still', secs: 3, tip: '站稳不动，让云和水动' },
        { name: '前景揭示', scale: 'wide', angle: 'eye', lens: '1', move: 'reveal', secs: 3, tip: '从树后横移，露出远景' },
        { name: '层次', scale: 'medium', angle: 'eye', lens: '3', move: 'pan', secs: 3, tip: '用长焦，从左到右慢摇' },
        { name: '细节', scale: 'close', angle: 'high45', lens: '2', move: 'still', secs: 2, tip: '拍水纹、花草这些小东西' },
        { name: '收尾', scale: 'wide', angle: 'eye', lens: '0.5', move: 'tilt', secs: 4, tip: '从前景慢慢摇向天空' },
      ],
    },
  },
  {
    id: 'travel', batch: 1, subject: 'bag', name: '旅行', preset: 'film', angle: 'eye', lens: '1', ratio: '3:4',
    stand: '退到能拍全地标的位置',
    light: '清晨去，人少光也柔',
    compose: '人放一侧，地标放另一侧',
    lensWhy: '主镜头最接近眼睛看到的',
    hold: '先拍空景，再让人走进去',
    mistakes: ['人挡住了地标', '只拍打卡照，没有过程', '正午顶光，脸上全是影'],
    photos: [
      { name: '到此一游', scale: 'wide', angle: 'eye', lens: '1', tip: '人站一侧，地标放另一侧' },
      { name: '路上', scale: 'medium', angle: 'eye', lens: '1', tip: '拍背影，走在路的中间' },
      { name: '街头', scale: 'medium', angle: 'eye', lens: '2', tip: '站定，等路人走进画面' },
      { name: '当地味道', scale: 'close', angle: 'high45', lens: '2', tip: '拍一样当地才有的吃食' },
      { name: '住的地方', scale: 'wide', angle: 'level', lens: '0.5', tip: '站房间角落，手机端平' },
      { name: '小物件', scale: 'macro', angle: 'eye', lens: '2', tip: '车票门牌这些都拍下来' },
    ],
    film: {
      name: '旅行短片', ratio: '9:16', secs: 31, order: 'free',
      hold: '先看路再走，每镜多录两秒',
      shots: [
        { part: '出发', name: '出门', scale: 'close', angle: 'eye', lens: '1', move: 'still', secs: 3, tip: '拍收行李、关门这些动作' },
        { part: '路上', name: '窗外', scale: 'medium', angle: 'eye', lens: '1', move: 'still', secs: 3, tip: '镜头贴着车窗拍外面' },
        { part: '路上', name: '走着', scale: 'medium', angle: 'low', lens: '1', move: 'follow', secs: 3, tip: '放低手机，跟在脚后面' },
        { part: '到了', name: '第一眼', scale: 'wide', angle: 'eye', lens: '0.5', move: 'reveal', secs: 4, tip: '从墙后横移，露出地标' },
        { part: '到了', name: '大全景', scale: 'wide', angle: 'eye', lens: '0.5', move: 'pan', secs: 4, tip: '站定，从左到右慢慢摇' },
        { part: '人', name: '走进风景', scale: 'wide', angle: 'eye', lens: '1', move: 'still', secs: 4, tip: '手机不动，让人走进去' },
        { part: '人', name: '回头', scale: 'medium', angle: 'eye', lens: '2', move: 'still', secs: 3, tip: '喊一声，拍下回头' },
        { part: '细节', name: '当地味道', scale: 'close', angle: 'high45', lens: '2', move: 'push', secs: 3, tip: '对着吃的，慢慢推近' },
        { part: '收尾', name: '日落', scale: 'wide', angle: 'eye', lens: '1', move: 'still', secs: 4, tip: '拍背影，对着落日不动' },
      ],
    },
  },
  {
    id: 'family', batch: 1, subject: 'family', name: '亲子', preset: 'japan', angle: 'eye', lens: '2', ratio: '3:4',
    stand: '蹲到和孩子眼睛一样高',
    light: '去窗边或树荫下的亮处',
    compose: '让大人和孩子头靠头',
    lensWhy: '50mm 离远点，孩子放松',
    hold: '手机贴胸口，眼睛看孩子',
    mistakes: ['站着往下拍，头大身子小', '一直喊看镜头，表情僵', '室内太暗，一动就糊'],
    photos: [
      { name: '一起玩', scale: 'medium', angle: 'eye', lens: '2', tip: '给他们一件事做，抓拍' },
      { name: '抱一抱', scale: 'close', angle: 'eye', lens: '2', tip: '脸贴脸时连按几张' },
      { name: '牵手背影', scale: 'wide', angle: 'eye', lens: '1', tip: '走在后面，拍牵手的背影' },
      { name: '举高高', scale: 'medium', angle: 'low', lens: '1', tip: '蹲低仰拍，天空当背景' },
      { name: '小手大手', scale: 'macro', angle: 'high45', lens: '2', tip: '大手托小手，贴近拍' },
    ],
    film: {
      name: '亲子短片', ratio: '9:16', secs: 15, order: 'free',
      hold: '多录几秒，别喊停',
      shots: [
        { name: '在一起', scale: 'wide', angle: 'eye', lens: '1', move: 'still', secs: 3, tip: '站远不动，拍他们在玩' },
        { name: '孩子的脸', scale: 'close', angle: 'eye', lens: '2', move: 'still', secs: 3, tip: '蹲下，等他笑出来' },
        { name: '牵手走', scale: 'medium', angle: 'eye', lens: '1', move: 'follow', secs: 3, tip: '走在后面，跟着牵着的手' },
        { name: '举高高', scale: 'medium', angle: 'low', lens: '1', move: 'still', secs: 3, tip: '蹲低仰拍，等孩子飞起来' },
        { name: '抱住', scale: 'close', angle: 'eye', lens: '2', move: 'push', secs: 3, tip: '他们抱住时，慢慢推近' },
      ],
    },
  },
  {
    id: 'showroom', batch: 1, upright: true, subject: 'stand', name: '展厅', preset: 'clear', angle: 'level', lens: '0.5', ratio: '3:4',
    stand: '退到角落，手机举到胸口',
    light: '背对窗站，让光照进展厅',
    compose: '让过道通向展厅深处',
    lensWhy: '超广角才装得下整间',
    hold: '手机竖直，不仰也不俯',
    mistakes: ['手机一仰，墙和柱子就歪', '正对一面墙，没有纵深', '射灯照进镜头，一片白'],
    photos: [
      { name: '全景', scale: 'wide', angle: 'level', lens: '0.5', tip: '站角落，拍下两面墙' },
      { name: '门头', scale: 'wide', angle: 'level', lens: '1', tip: '站到正对面，把字拍全' },
      { name: '主展品', scale: 'medium', angle: 'level', lens: '1', tip: '正对展品，端平再拍' },
      { name: '一组陈列', scale: 'medium', angle: 'level', lens: '1', tip: '斜着站，让一排有纵深' },
      { name: '细节', scale: 'close', angle: 'eye', lens: '2', tip: '材质和工艺贴近了拍' },
    ],
    film: {
      name: '展厅短片', ratio: '9:16', secs: 15,
      hold: '走动时屈膝，小步慢走',
      shots: [
        { name: '门头', scale: 'wide', angle: 'level', lens: '0.5', move: 'push', secs: 3, tip: '对着门头，慢慢走近' },
        { name: '进门全景', scale: 'wide', angle: 'level', lens: '0.5', move: 'pan', secs: 3, tip: '站定，从左到右慢慢摇' },
        { name: '主展品', scale: 'medium', angle: 'level', lens: '1', move: 'orbit', secs: 3, tip: '绕着展品走小半圈' },
        { name: '细节', scale: 'close', angle: 'eye', lens: '2', move: 'slide', secs: 3, tip: '贴近，沿着边缘平移' },
        { name: '收尾', scale: 'wide', angle: 'level', lens: '1', move: 'pull', secs: 3, tip: '倒着走出门，留下全景' },
      ],
    },
  },
  {
    id: 'home', batch: 1, upright: true, subject: 'sofa', name: '家居', preset: 'cream', angle: 'level', lens: '0.5', ratio: '3:4',
    stand: '站房间角落，胸口高度',
    light: '白天拍，拉开窗帘关掉灯',
    compose: '拍进两面墙，才有空间感',
    lensWhy: '超广角装得下，主镜头更真',
    hold: '手机端平，竖线才是直的',
    mistakes: ['手机仰俯，柜子墙角都歪', '东西没收，画面乱', '开着灯拍，颜色发黄'],
    photos: [
      { name: '客厅', scale: 'wide', angle: 'level', lens: '0.5', tip: '站角落，沙发放中间' },
      { name: '卧室', scale: 'wide', angle: 'level', lens: '0.5', tip: '站床尾斜对角，床铺平' },
      { name: '厨房', scale: 'wide', angle: 'level', lens: '0.5', tip: '站门口，拍到台面尽头' },
      { name: '柜体正面', scale: 'medium', angle: 'level', lens: '1', tip: '正对柜门，横平竖直' },
      { name: '柜体细节', scale: 'close', angle: 'eye', lens: '2', tip: '拉开抽屉，拍五金收口' },
      { name: '餐桌一角', scale: 'medium', angle: 'high45', lens: '1', tip: '摆好一套餐具再拍' },
    ],
    film: {
      name: '家居短片', ratio: '9:16', secs: 18,
      hold: '小步慢走，手机一直端平',
      shots: [
        { name: '客厅全景', scale: 'wide', angle: 'level', lens: '0.5', move: 'push', secs: 3, tip: '从门口慢慢走进客厅' },
        { name: '沙发一角', scale: 'medium', angle: 'level', lens: '1', move: 'slide', secs: 3, tip: '贴着茶几，慢慢横移' },
        { name: '卧室', scale: 'wide', angle: 'level', lens: '0.5', move: 'pan', secs: 3, tip: '站床尾，从左到右慢摇' },
        { name: '厨房', scale: 'wide', angle: 'level', lens: '0.5', move: 'push', secs: 3, tip: '沿着台面，慢慢往前推' },
        { name: '柜体细节', scale: 'close', angle: 'eye', lens: '2', move: 'still', secs: 3, tip: '手机不动，拍抽屉拉开' },
        { name: '收尾', scale: 'wide', angle: 'level', lens: '1', move: 'pull', secs: 3, tip: '倒着走，留下整个空间' },
      ],
    },
  },
  {
    id: 'house', batch: 1, upright: true, subject: 'house', name: '房子', preset: 'clear', angle: 'level', lens: '0.5', ratio: '3:4',
    stand: '站角落，手机在胸口高度',
    light: '白天拍，每间都拉开窗帘',
    compose: '每间拍进两面墙和地面',
    lensWhy: '超广角拍全屋，别贴墙角',
    hold: '手机端平，门框才是直的',
    mistakes: ['手机一仰，房子往后倒', '只拍局部，看不出户型', '马桶盖没盖，杂物没收'],
    photos: [
      { name: '外观', scale: 'wide', angle: 'level', lens: '1', tip: '退远，把整栋楼拍全' },
      { name: '入户', scale: 'wide', angle: 'level', lens: '0.5', tip: '站门外，拍进门第一眼' },
      { name: '客厅', scale: 'wide', angle: 'level', lens: '0.5', tip: '站角落，拍到窗和沙发' },
      { name: '厨房', scale: 'wide', angle: 'level', lens: '0.5', tip: '站门口，台面先擦干净' },
      { name: '卧室', scale: 'wide', angle: 'level', lens: '0.5', tip: '站床尾斜对角拍' },
      { name: '卫生间', scale: 'wide', angle: 'level', lens: '0.5', tip: '站门口，别拍到镜中的你' },
      { name: '阳台窗景', scale: 'wide', angle: 'level', lens: '1', tip: '对着窗外，拍出视野' },
    ],
    film: {
      name: '看房短片', ratio: '9:16', secs: 26,
      hold: '一路小步慢走，手机端平',
      shots: [
        { name: '外观', scale: 'wide', angle: 'level', lens: '1', move: 'still', secs: 3, tip: '站远不动，拍下整栋楼' },
        { name: '入户', scale: 'wide', angle: 'level', lens: '0.5', move: 'push', secs: 4, tip: '推开门，慢慢走进去' },
        { name: '客厅', scale: 'wide', angle: 'level', lens: '0.5', move: 'pan', secs: 4, tip: '站角落，从左到右慢摇' },
        { name: '厨房', scale: 'wide', angle: 'level', lens: '0.5', move: 'push', secs: 4, tip: '沿着台面，慢慢往前推' },
        { name: '卧室', scale: 'wide', angle: 'level', lens: '0.5', move: 'pan', secs: 4, tip: '站门口，从左到右慢摇' },
        { name: '卫生间', scale: 'wide', angle: 'level', lens: '0.5', move: 'still', secs: 3, tip: '站门口不动，拍全就好' },
        { name: '阳台窗景', scale: 'wide', angle: 'level', lens: '1', move: 'push', secs: 4, tip: '走向窗边，让窗景变大' },
      ],
    },
  },
  {
    id: 'product', batch: 1, subject: 'box', name: '产品', preset: 'clear', angle: 'high45', lens: '2', ratio: '1:1',
    stand: '比产品略高，斜着看正面',
    light: '侧对窗，另一侧立张白纸',
    compose: '背景只留一种颜色',
    lensWhy: '50mm 退后拍，边线才直',
    hold: '两手握机，手腕压在桌面',
    mistakes: ['产品上有指纹和灰', '自己的影子压在产品上', '反光面照出了手机'],
    photos: [
      { name: '主图', scale: 'medium', angle: 'eye', lens: '2', tip: '正对产品，四边留白' },
      { name: '45° 质感', scale: 'medium', angle: 'high45', lens: '2', tip: '斜上方看，让侧光扫过去' },
      { name: '细节特写', scale: 'macro', angle: 'eye', lens: '2', tip: '贴近拍接缝、按键和纹理' },
      { name: '使用场景', scale: 'medium', angle: 'eye', lens: '1', tip: '拿在手里，放进真实场景' },
    ],
    film: {
      name: '产品短片', ratio: '9:16', secs: 15,
      hold: '手腕压桌面，移动要慢',
      shots: [
        { name: '全貌', scale: 'medium', angle: 'high45', lens: '1', move: 'still', secs: 2, tip: '手机不动，产品放正中' },
        { name: '转一圈', scale: 'medium', angle: 'eye', lens: '1', move: 'orbit', secs: 4, tip: '绕着产品走小半圈' },
        { name: '细节', scale: 'macro', angle: 'eye', lens: '2', move: 'push', secs: 3, tip: '对准细节，慢慢推近' },
        { name: '上手用', scale: 'close', angle: 'high45', lens: '1', move: 'still', secs: 3, tip: '手机架稳，只让双手动' },
        { name: '收尾', scale: 'medium', angle: 'eye', lens: '2', move: 'still', secs: 3, tip: '回到正面，定住三秒' },
      ],
    },
  },
  {
    id: 'interview', batch: 1, upright: true, subject: 'talk', name: '人物采访', preset: 'cream', angle: 'level', lens: '1', ratio: '3:4',
    stand: '镜头和对方眼睛一样高',
    light: '让对方侧前方对着窗',
    compose: '人放三分线，看的方向留空',
    lensWhy: '主镜头架近，声音才清楚',
    hold: '架在三脚架或一摞书上',
    sound: '离人一米内，关掉空调风扇',
    mistakes: ['人贴着墙，背景没有纵深', '盯着镜头答，像在背稿', '空调风扇开着，全是杂音'],
    photos: [
      { name: '肖像', scale: 'medium', angle: 'level', lens: '2', tip: '人放三分线，眼睛看向空处' },
      { name: '工作中', scale: 'medium', angle: 'eye', lens: '1', tip: '让他做手头的事，抓拍' },
    ],
    film: {
      name: '人物采访', ratio: '9:16', secs: 16, order: 'free',
      hold: '主镜头架稳，开拍后别碰',
      shots: [
        { part: '主镜头', name: '正面采访', scale: 'medium', angle: 'level', lens: '1', move: 'still', open: true, tip: '请对方看着你答，别看镜头' },
        { part: '补充镜头', name: '手', scale: 'macro', angle: 'eye', lens: '2', move: 'still', secs: 4, tip: '拍说话时比划的手' },
        { part: '补充镜头', name: '侧脸', scale: 'close', angle: 'level', lens: '2', move: 'still', secs: 4, tip: '换到侧面，拍半张脸' },
        { part: '补充镜头', name: '环境', scale: 'wide', angle: 'level', lens: '0.5', move: 'pan', secs: 4, tip: '慢慢摇过他待的房间' },
        { part: '补充镜头', name: '工作中', scale: 'medium', angle: 'eye', lens: '1', move: 'push', secs: 4, tip: '他做事时，慢慢推近' },
      ],
    },
  },
  {
    id: 'wedding', batch: 1, subject: 'rings', name: '婚礼', preset: 'cream', angle: 'eye', lens: '2', ratio: '3:4',
    stand: '提前站好位，别挡主摄影',
    light: '让新人的脸朝向窗或灯',
    compose: '给新人头顶和两侧留空',
    lensWhy: '50mm 站远拍，不打扰',
    hold: '每镜提前开拍，多录三秒',
    mistakes: ['等喊开始才举手机，错过了', '站到过道中间，挡住别人', '逆光拍，新人脸是黑的'],
    photos: [
      { part: '准备', name: '戒指', scale: 'macro', angle: 'high45', lens: '2', tip: '放在请柬上，贴近拍' },
      { part: '准备', name: '礼服', scale: 'medium', angle: 'eye', lens: '1', tip: '挂在窗边，拍全身' },
      { part: '化妆', name: '镜中新娘', scale: 'close', angle: 'eye', lens: '2', tip: '从镜子里拍新娘的脸' },
      { part: '仪式', name: '交换戒指', scale: 'close', angle: 'eye', lens: '2', tip: '对准两只手，连按几张' },
      { part: '仪式', name: '亲吻', scale: 'medium', angle: 'eye', lens: '2', tip: '提前对好焦，连按不停' },
      { part: '合影', name: '大合影', scale: 'wide', angle: 'level', lens: '1', tip: '站高一点，喊三二一' },
      { part: '宴会', name: '敬酒', scale: 'medium', angle: 'eye', lens: '1', tip: '站到新人斜前方等着' },
    ],
    film: {
      name: '婚礼这一天', ratio: '9:16', secs: 35, order: 'free',
      hold: '双手握稳，多录几秒再停',
      shots: [
        { part: '准备细节', name: '戒指', scale: 'macro', angle: 'high45', lens: '2', move: 'push', secs: 3, tip: '对着戒指，慢慢推近' },
        { part: '准备细节', name: '鞋和礼服', scale: 'medium', angle: 'eye', lens: '1', move: 'tilt', secs: 4, tip: '从鞋慢慢摇到礼服' },
        { part: '准备细节', name: '请柬', scale: 'close', angle: 'top', lens: '1', move: 'still', secs: 3, tip: '手机放平，拍请柬和捧花' },
        { part: '化妆', name: '镜中新娘', scale: 'close', angle: 'eye', lens: '2', move: 'still', secs: 4, tip: '从镜子里拍新娘的脸' },
        { part: '化妆', name: '最后一笔', scale: 'macro', angle: 'eye', lens: '2', move: 'still', secs: 3, tip: '贴近拍口红落下那一下' },
        { part: '接亲', name: '敲门', scale: 'medium', angle: 'eye', lens: '1', move: 'still', open: true, tip: '站在门里，等门打开' },
        { part: '接亲', name: '见面', scale: 'medium', angle: 'eye', lens: '2', move: 'still', open: true, tip: '盯住新娘的脸，别移开' },
        { part: '仪式', name: '入场', scale: 'wide', angle: 'eye', lens: '1', move: 'still', open: true, tip: '站过道尽头，等新人走来' },
        { part: '仪式', name: '交换戒指', scale: 'close', angle: 'eye', lens: '2', move: 'still', open: true, tip: '对准两只手，稳住别动' },
        { part: '仪式', name: '亲吻', scale: 'medium', angle: 'eye', lens: '2', move: 'still', open: true, tip: '提前开拍，录到掌声结束' },
        { part: '合影', name: '大合影', scale: 'wide', angle: 'level', lens: '1', move: 'pan', secs: 5, tip: '从左到右，慢慢摇过众人' },
        { part: '宴会敬酒', name: '举杯', scale: 'medium', angle: 'eye', lens: '1', move: 'still', open: true, tip: '站新人斜前方，等碰杯' },
        { part: '宴会敬酒', name: '满场', scale: 'wide', angle: 'eye', lens: '0.5', move: 'pan', secs: 4, tip: '站角落，慢慢摇过全场' },
        { part: '送别', name: '挥手', scale: 'medium', angle: 'eye', lens: '1', move: 'still', secs: 4, tip: '拍新人在门口挥手' },
        { part: '送别', name: '背影', scale: 'wide', angle: 'eye', lens: '1', move: 'still', secs: 5, tip: '手机不动，看他们走远' },
      ],
    },
  },
  {
    id: 'coffee', batch: 2, subject: 'cup', name: '咖啡饮品', preset: 'film', angle: 'top', lens: '2', ratio: '1:1',
    stand: '拉花要正俯拍才完整',
    light: '靠窗，让光从侧面扫过杯口',
    compose: '杯把朝右下，对着四点钟',
    lensWhy: '用 50mm，杯口还是正圆',
    hold: '双手端平手机，屏住呼吸',
    mistakes: ['等太久，奶泡和冰都塌了', '自己的影子压在杯子上', '高杯也俯拍，看不出层次'],
  },
  {
    id: 'pet', batch: 2, subject: 'pet', name: '宠物', preset: 'warm', angle: 'eye', lens: '2', ratio: '3:4',
    stand: '趴下，镜头和它眼睛齐平',
    light: '带到窗边，让眼里有亮点',
    compose: '它看向哪边，哪边多留空',
    lensWhy: '50mm 离远拍，不吓到它',
    hold: '零食举在镜头上方引它看',
    mistakes: ['站着俯拍，只拍到头顶', '开闪光灯，眼睛发绿', '追着它拍，张张都糊'],
  },
  {
    id: 'person', batch: 2, subject: 'person', name: '人物', preset: 'cream', angle: 'eye', lens: '2', ratio: '3:4',
    stand: '手机降到腰的高度拍全身',
    light: '让对方的脸朝向亮处',
    compose: '脚踩画面底边，头上留空',
    lensWhy: '退后用 50mm，脸不变形',
    hold: '半蹲，手肘抵住膝盖',
    mistakes: ['从上往下拍，腿变短', '人站在正中，画面呆', '正午顶光，眼窝全黑'],
    poses: ['walk', 'look-back', 'pocket'],
    film: {
      name: '人物短片', ratio: '9:16', secs: 15,
      hold: '倒着走之前先看好路',
      shots: [
        { name: '人和环境', scale: 'wide', angle: 'eye', lens: '1', move: 'still', secs: 3, tip: '站远，让人走进画面' },
        { name: '走过来', scale: 'medium', angle: 'eye', lens: '1', move: 'follow', secs: 3, tip: '倒着走，和对方同速' },
        { name: '细节', scale: 'macro', angle: 'eye', lens: '2', move: 'slide', secs: 2, tip: '贴近手或发梢，轻轻平移' },
        { name: '转身', scale: 'medium', angle: 'eye', lens: '2', move: 'still', secs: 3, tip: '喊一声，拍下回头' },
        { name: '定格', scale: 'medium', angle: 'low', lens: '1', move: 'push', secs: 4, tip: '对方摆好姿势，慢慢推近' },
      ],
    },
  },
];

export const guideById = Object.fromEntries(GUIDES.map((g) => [g.id, g]));

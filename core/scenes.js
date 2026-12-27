// 一键场景：星空、延时、流动（水、云、海、灯光）。点一下就进入，曝光、对焦、叠多少秒都是配好的，用户只按快门。
// Pure JS: the list of scenes, the sums behind them, and the words. web/scenes.js runs them,
// web/stacker.js puts the camera's frames on top of each other.
//   way 'mean'  one photo: all frames averaged. Water and clouds turn soft, noise in a night sky goes away
//   way 'trail' one photo: whatever was bright at some moment stays. Star trails, car lights
//   way 'lapse' one video: a picture every `every` seconds (itself the mean of `blend` seconds), played at 30 a second
// times: seconds to choose from; the first is not the default, `secs` is.
// night: the camera is set for a dark sky (far focus, up to 1 s a frame, ISO as high as it needs)
// lift: how much a dark sky may be brightened after stacking. batch: seconds averaged before 'trail' looks for bright spots
export const LAPSE_FPS = 30;
export const COUNTDOWN = 3; // seconds between the tap and the start, so that the tap does not shake the picture

export const SCENE_GROUPS = [
  { id: 'star', name: '星空', scenes: [
    { id: 'sky', name: '星空', way: 'mean', secs: 15, times: [8, 15, 30], night: true, lift: 4, lens: 'main',
      tips: ['手机靠稳，镜头对着天', '离路灯远一点，越黑越好', '下面留一点山或树'],
      guide: ['找没有路灯的地方，云越少越好。', '手机放三脚架上，或者靠着石头、背包，拍的时候不能动。', '画面下面留一点山、树或房子，星空才显得大。', '按一下快门，手拿开，时间到了自动存好。'] },
    { id: 'milky', name: '银河', way: 'mean', secs: 30, times: [20, 30], night: true, lift: 10, lens: 'ultra',
      tips: ['离开城市，等天全黑', '夏天对着南边的天空', '手机靠稳，按完就松手'],
      guide: ['要离开城市，在看得见银河的地方拍；城里拍不出来。', '北半球 4 到 9 月最好看，夏天夜里在南边。', '挑没有月亮的晚上，日落后一个半小时再拍。', '手机固定好，按一下快门，存好之前别碰它。'] },
    { id: 'trail', name: '星轨', way: 'trail', secs: 1200, times: [300, 600, 1200, 2400, 3600], night: true, lift: 2, batch: 1, lens: 'ultra',
      tips: ['对着北极星，星星画圆圈', '必须用三脚架，插上充电宝', '时间越长，线越长'],
      guide: ['一定要三脚架，中间碰一下就断了。', '对着北极星拍是一圈一圈的圆，对着别处是斜线。', '20 分钟能看出弧线，40 分钟以上更好看。', '先充满电或接充电宝，拍的时候别切到别的 App。', '不想等了就再按一下，拍到哪里存到哪里。'] },
    { id: 'starlapse', name: '星空延时', way: 'lapse', secs: 3600, times: [1800, 3600, 7200], every: 10, blend: 10, night: true, lift: 4, lens: 'ultra',
      tips: ['三脚架放稳，插上充电宝', '前面留点山或树', '拍一小时，得到 12 秒'],
      guide: ['每 10 秒存一张，最后连成视频：拍一小时，得到 12 秒。', '三脚架放稳，接上充电宝，拍的时候别切到别的 App。', '画面里留一点不动的东西，天空转起来才看得出来。', '拍完要等十几秒合成视频，这时也别离开。'] },
  ] },
  { id: 'lapse', name: '延时', scenes: [
    { id: 'clouds', name: '云', way: 'lapse', secs: 600, times: [300, 600, 1200], every: 2, blend: 0.5,
      tips: ['手机固定，天空占三分之二', '挑云多有风的时候', '拍 10 分钟，得到 10 秒'],
      guide: ['云多、有风的时候最好看，全晴天没有东西在动。', '天空占画面三分之二，下面留一条地面或楼。', '手机固定好，拍 10 分钟，得到 10 秒视频。'] },
    { id: 'sun', name: '日出日落', way: 'lapse', secs: 1800, times: [900, 1800, 3600], every: 5, blend: 0.5,
      tips: ['提前 20 分钟开始拍', '太阳放在画面边上三分之一', '手机固定，别挡住镜头'],
      guide: ['日落前 20 分钟开始，太阳下去后再多拍一会儿，天色最好看。', '给太阳留出要走的路，别一开始就放在边上。', '亮度会自己跟着天色变，不用管。', '拍 30 分钟，得到 12 秒视频。'] },
    { id: 'traffic', name: '车流人流', way: 'lapse', secs: 300, times: [120, 300, 600], every: 1, blend: 0.5,
      tips: ['站高一点，往下拍', '手机靠着栏杆或窗户', '拍 5 分钟，得到 10 秒'],
      guide: ['天桥、楼上、路口最好，站高一点往下拍。', '隔着玻璃拍时，手机贴紧玻璃，就没有反光。', '傍晚车灯刚亮时最好看。', '拍 5 分钟，得到 10 秒视频。'] },
    { id: 'slow', name: '慢变化', way: 'lapse', secs: 3600, times: [1800, 3600, 7200], every: 20, blend: 0.5,
      tips: ['花开、冰化、影子移动', '手机固定，插上充电宝', '灯光别变，别碰桌子'],
      guide: ['适合花开、冰化、影子移动、搭东西这类很慢的变化。', '在室内拍就一直开着同一盏灯，别让光线变来变去。', '每 20 秒存一张：拍一小时，得到 6 秒视频。', '先接上充电宝，拍的时候别切到别的 App。'] },
  ] },
  { id: 'flow', name: '流动', scenes: [
    { id: 'silk', name: '流水', way: 'mean', secs: 4, times: [2, 4, 8],
      tips: ['手机靠在石头或栏杆上', '画面里留住不动的石头', '傍晚或阴天，水更柔'],
      guide: ['瀑布、小溪、喷泉都行，水会变成丝绸一样。', '画面里要有不动的石头或岸，动静对比才好看。', '手机一定要靠稳，手拿着拍会糊。', '水急用 2 秒，水慢用 8 秒。'] },
    { id: 'wave', name: '海浪', way: 'mean', secs: 1, times: [1, 2],
      tips: ['等浪往回退时按快门', '手机放低，靠近沙滩', '海平线要放平'],
      guide: ['浪冲上来往回退的时候按，会留下一条条白线。', '手机放低一点，线条从脚边伸向海里。', '按完有 3 秒倒数，看准浪再按，多拍几张。', '小心海水，别把手机放在浪能打到的地方。'] },
    { id: 'mist', name: '雾海', way: 'mean', secs: 30, times: [15, 30, 60],
      tips: ['礁石、桩子放在中间', '海平线放平，手机固定', '傍晚或清晨最好看'],
      guide: ['海面会变得像雾、像镜子，礁石好像浮在上面。', '找一个不动的主角：礁石、木桩、灯塔。', '要三脚架；清晨、傍晚或阴天最好看。'] },
    { id: 'drift', name: '流云', way: 'mean', secs: 60, times: [30, 60, 120],
      tips: ['挑云多有风的时候', '楼或山放在下面', '手机固定，一分钟别碰'],
      guide: ['云会拉成一条条的，朝镜头跑来的云最好看。', '下面放不动的楼、塔或山。', '要三脚架；云走得慢就选 2 分钟。'] },
    { id: 'light', name: '车灯', way: 'trail', secs: 20, times: [10, 20, 40], batch: 0, ev: -1,
      tips: ['站在天桥上，对着弯路', '天刚黑、还有点蓝时最好', '手机靠稳栏杆，别碰'],
      guide: ['车灯会连成一条条的光线，弯路和天桥最好看。', '天刚黑、还有一点蓝的时候最好，全黑了反而单调。', '车多就用 10 秒，车少就用 40 秒。', '也可以拍手电筒写字、烟花、旋转木马。'] },
  ] },
];
export const groupById = Object.fromEntries(SCENE_GROUPS.map((g) => [g.id, g]));
export const sceneById = Object.fromEntries(SCENE_GROUPS.flatMap((g) => g.scenes.map((s) => [s.id, { ...s, group: g.id }])));

/** 「15 秒」「20 分钟」「1 小时」 */
export function secsName(s) {
  return s < 60 ? `${s} 秒` : s < 3600 ? `${s / 60} 分钟` : `${s / 3600} 小时`;
}
/** What the shutter shows while it runs: 「12」 under a hundred seconds, then 「19:40」. */
export function secsLeft(s) {
  const n = Math.max(0, Math.ceil(s));
  if (n < 100) return String(n);
  return n < 3600 ? `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}` : `${Math.floor(n / 3600)}:${String(Math.floor((n % 3600) / 60)).padStart(2, '0')}h`;
}
/** Pictures in a 延时 of `secs`, and how long its video plays. */
export const lapseFrames = (scene, secs) => Math.floor(secs / scene.every);
export const lapseSecs = (scene, secs) => lapseFrames(scene, secs) / LAPSE_FPS;
/** The next choice of length after `secs`. */
export const nextTime = (scene, secs) => scene.times[(scene.times.indexOf(secs) + 1) % scene.times.length];

// ---------- the camera's own settings ----------
const NIGHT = { shutter: 1, isoMin: 100, isoMax: 3200, wb: 4000, start: 400 };
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
/**
 * The light a night scene asks the camera to gather (seconds × ISO), split into the two: first a longer
 * exposure, up to a second a frame (stacking does the rest), then a higher ISO.
 * @param {number} power seconds × ISO
 * @param {{shutter?:{min:number,max:number}, iso?:{min:number,max:number}}} can what the camera can do
 */
export function nightSplit(power, can = {}) {
  const sMax = Math.min(NIGHT.shutter, can.shutter?.max ?? NIGHT.shutter), sMin = can.shutter?.min ?? 1 / 8000;
  const lo = Math.max(NIGHT.isoMin, can.iso?.min ?? 0), hi = Math.max(lo, Math.min(NIGHT.isoMax, can.iso?.max ?? NIGHT.isoMax));
  const shutter = clamp(power / lo, sMin, sMax);
  return { shutter, iso: clamp(power / shutter, lo, hi), max: sMax * hi };
}
export const NIGHT_START = NIGHT.start;
/**
 * Next step of a night scene's own metering: the light to gather now, from how bright the picture came
 * out. Only small steps, and none inside the good range, so it comes to rest.
 * @param {number} power seconds × ISO in use
 * @param {{mid:number, high:number}} level brightness 0…1 as seen: the middle of the picture's range, and its brightest tenth
 * @param {number} max the most this camera can gather (nightSplit().max)
 */
export function nightStep(power, { mid, high }, max) {
  let k = 1;
  if (mid > 0.5 || high > 0.97) k = 0.35;
  else if (mid > 0.3 || high > 0.85) k = 0.6;
  else if (mid < 0.05 && high < 0.4) k = 3;
  else if (mid < 0.12 && high < 0.6) k = 1.6;
  return clamp(power * k, 0.5, max);
}
/** What a scene sets by hand on a camera that lets it (core/procam.js state); everything else stays automatic. */
export function sceneSettings(scene, power, can = {}) {
  const out = { ev: null, shutter: null, iso: null, wb: null, focus: null };
  if (scene.night) {
    if (can.shutter && can.iso) { const n = nightSplit(power, can); out.shutter = n.shutter; out.iso = n.iso; }
    if (can.wb) out.wb = NIGHT.wb;
    if (can.focus) out.focus = can.focus.max;
  } else if (scene.ev && can.ev) out.ev = scene.ev;
  return out;
}

// ---------- brightening a stacked night sky ----------
/**
 * Black point and gain (in linear light) for a stacked night picture: the sky's own glow is taken down
 * and what is left is lifted, no more than the number of frames allows (noise falls with its square root).
 * @param {number} sky the middle brightness of the picture, linear 0…1
 * @param {number} frames stacked so far
 * @param {number} lift most the scene wants
 */
export function skyLift(sky, frames, lift = 1) {
  if (!(lift > 1) || !(sky >= 0)) return { black: 0, gain: 1 };
  const black = Math.min(sky, 0.2) * 0.5;
  const room = Math.min(lift, 1 + Math.sqrt(Math.max(0, frames)) * 0.8);
  return { black, gain: clamp(0.022 / Math.max(sky - black, 1e-4), 1, room) };
}

// ---------- the moon ----------
const SYNODIC = 29.530588853, NEW_MOON = Date.UTC(2000, 0, 6, 18, 14);
/** How much of the moon is lit, 0 (new) … 1 (full). Good to a few per cent; the date is enough for a hint. */
export function moonLit(date) {
  const age = ((((date - NEW_MOON) / 864e5) % SYNODIC) + SYNODIC) % SYNODIC;
  return (1 - Math.cos((2 * Math.PI * age) / SYNODIC)) / 2;
}
export function moonHint(date) {
  const lit = moonLit(date), pct = Math.round(lit * 100);
  if (lit > 0.6) return `今晚月亮亮了 ${pct}%，月亮在天上时星星会少很多。`;
  if (lit > 0.25) return `今晚月亮亮了 ${pct}%，等它落下去再拍更好。`;
  return `今晚月亮只亮了 ${pct}%，很适合拍星星。`;
}

/** What the run is waiting for. The clock of one shot: countdown, then running, then over. */
export class SceneClock {
  constructor(scene, secs) { this.scene = scene; this.secs = secs; this.phase = 'idle'; this.t0 = 0; this.shots = 0; }
  start(t) { this.phase = 'count'; this.t0 = t + COUNTDOWN * 1000; this.shots = 0; }
  stop() { this.phase = 'idle'; }
  /**
   * @returns {{phase:string, left:number, progress:number, began?:boolean, stack:boolean, shot:boolean, over:boolean}}
   *   stack: this frame goes on the pile; shot: a picture of the 延时 is due now; over: the time is up
   */
  update(t) {
    const s = this.scene;
    if (this.phase === 'idle') return { phase: 'idle', left: this.secs, progress: 0, stack: false, shot: false, over: false };
    const run = (t - this.t0) / 1000;
    if (this.phase === 'count') {
      if (run < 0) return { phase: 'count', left: -run, progress: 0, stack: false, shot: false, over: false };
      this.phase = 'run';
      return { phase: 'run', left: this.secs, progress: 0, began: true, stack: true, shot: false, over: false };
    }
    const out = { phase: 'run', left: Math.max(0, this.secs - run), progress: Math.min(1, run / this.secs), stack: true, shot: false, over: run >= this.secs };
    if (s.way === 'lapse') {
      const due = this.shots * s.every + s.blend; // the first one as soon as it has its frames
      out.stack = run >= due - s.blend;
      if (run >= due && this.shots < lapseFrames(s, this.secs)) { out.shot = true; this.shots = Math.max(this.shots + 1, Math.floor((run - s.blend) / s.every) + 1); }
      out.over = out.over || (this.shots >= lapseFrames(s, this.secs) && !out.shot);
    }
    return out;
  }
}

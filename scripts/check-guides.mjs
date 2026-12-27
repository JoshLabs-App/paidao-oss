// 拍到 — 「拍什么」内容自审。不过不许进库：有问题就列出来并 exit 1。
//   node scripts/check-guides.mjs        （npm test 会先跑它；test/guides.test.js 也调用同一个函数）
//
// 查什么：
//   1. 每个题材七格齐全，三个常见错正好三条；
//   2. 每句话不超过 16 个字，一次只说一件事（最多一个逗号，不带句号分号）；
//   3. angle / scale / move 只用固定词表，同一镜只有一种运镜（提示里不出现别的运镜的说法）；
//   4. lens 是真有的快捷变焦按钮，preset 是真有的滤镜，ratio 是真有的画幅，搭配的姿势真有；
//   5. 计时的各镜秒数相加等于总长；不限时的镜头（open）不写秒数；
//   6. 空间和采访（upright）：竖线要直，机位和每个全景镜头都用「端平」，镜头用超广角或主镜头；
//   7. 经典运镜：每个模板一镜一种运镜，同样的句子规矩。
import { pathToFileURL } from 'node:url';
import { GUIDES, ANGLES, SCALES, MOVES, LENSES } from '../core/templates/guides.js';
import { CLASSICS } from '../core/templates/moves.js';
import { POSES } from '../core/templates/poses.js';
import { PRESETS } from '../core/color.js';
import { RATIOS, zoomStops } from '../core/lens.js';
import { SHOT_SAY } from '../core/shotlist.js';
import { SUBJECTS } from '../core/diagram.js';

export const MAX_CHARS = 16;
/** Characters that count: everything except spaces. */
export const charCount = (s) => [...String(s).replace(/\s/g, '')].length;

// Every quick zoom button the app can show: a phone with all three back cameras, and one
// with a single camera.
const cam = (deviceId) => ({ deviceId, label: deviceId });
const STOP_IDS = new Set([
  ...zoomStops({ main: cam('m'), ultra: cam('u'), tele: cam('t'), extra: [] }, null),
  ...zoomStops({ main: cam('m'), ultra: null, tele: null, extra: [] }, null),
].map((s) => s.id));

/**
 * @param {object[]} guides
 * @param {{poses?: object[], classics?: object[]}} [opt]
 * @returns {string[]} problems, empty when the content may ship
 */
export function checkGuides(guides = GUIDES, opt = {}) {
  const poseIds = new Set((opt.poses || POSES).map((p) => p.id));
  const bad = [];
  const sentence = (where, text) => {
    if (typeof text !== 'string' || !text.trim()) { bad.push(`${where}：没写`); return; }
    const n = charCount(text);
    if (n > MAX_CHARS) bad.push(`${where}：「${text}」有 ${n} 个字，超过 ${MAX_CHARS}`);
    if (/[。；;！!？?]/.test(text)) bad.push(`${where}：「${text}」是两句话，一次只说一件事`);
    if ((text.match(/[，,]/g) || []).length > 1) bad.push(`${where}：「${text}」逗号多于一个，一次只说一件事`);
  };
  const pick = (where, value, table, what) => {
    if (typeof value !== 'string' || !Object.hasOwn(table, value)) bad.push(`${where}：${what}「${value}」不在词表里（可用：${Object.keys(table).join(' / ')}）`);
  };

  for (const [id, a] of Object.entries(ANGLES)) {
    const [lo, hi] = a.range || [];
    if (!(lo < hi) || lo < -90 || hi > 90) bad.push(`角度 ${id}：范围 ${a.range} 不对`);
    for (const k of ['under', 'over']) if (a[k] != null) sentence(`角度 ${id}.${k}`, a[k]);
    for (const k of ['margin', 'roll']) if (a[k] != null && !(a[k] > 0 && a[k] <= 10)) bad.push(`角度 ${id}.${k}：${a[k]} 不对`);
  }
  /** One shot of a film: words from the lists, a line, and only its own move in the line. */
  const shotOk = (sat, s) => {
    if (!s.name || charCount(s.name) > 8) bad.push(`${sat}：名字缺失或超过 8 个字`);
    if (s.part != null && (!s.part || charCount(s.part) > 8)) bad.push(`${sat}：段落名超过 8 个字`);
    pick(sat, s.scale, SCALES, '景别');
    pick(sat, s.angle, ANGLES, '机位');
    pick(sat, s.lens, LENSES, '镜头');
    pick(sat, s.move, MOVES, '运镜');
    if (s.open) { if (s.secs != null) bad.push(`${sat}：不限时的镜头不写秒数`); }
    else if (!Number.isInteger(s.secs) || s.secs < 1 || s.secs > 10) bad.push(`${sat}：秒数 ${s.secs} 要是 1–10 的整数`);
    sentence(`${sat}.tip`, s.tip);
    // one move per shot: the tip may not call for a move the shot is not
    const own = MOVES[s.move]?.words || [];
    for (const [m, def] of Object.entries(MOVES)) {
      if (m === s.move) continue;
      for (const w of def.words) {
        if (!own.includes(w) && String(s.tip).includes(w)) bad.push(`${sat}：运镜是「${MOVES[s.move]?.name}」，提示里却有「${w}」（${def.name}），同一镜只能一种运镜`);
      }
    }
  };
  for (const [k, text] of Object.entries(SHOT_SAY)) sentence(`分镜提示 ${k}`, text);
  for (const [id, l] of Object.entries(LENSES)) {
    for (const s of l.stops) if (!STOP_IDS.has(s)) bad.push(`镜头 ${id}：core/lens.js 里没有变焦按钮「${s}」`);
  }

  const ids = new Set();
  for (const g of guides) {
    const at = `题材 ${g.id || '(没有 id)'}`;
    if (!g.id || ids.has(g.id)) bad.push(`${at}：id 缺失或重复`);
    ids.add(g.id);
    if (!g.name) bad.push(`${at}：没有名字`);
    pick(at, g.subject, SUBJECTS, '示意图主体');
    pick(at, g.angle, ANGLES, '机位');
    pick(at, g.lens, LENSES, '镜头');
    pick(at, g.ratio, RATIOS, '画幅');
    pick(at, g.preset, PRESETS, '滤镜');
    if (g.batch !== 1 && g.batch !== 2) bad.push(`${at}：batch 要写 1（首批）或 2`);
    for (const k of ['stand', 'light', 'compose', 'lensWhy', 'hold']) sentence(`${at}.${k}`, g[k]);
    if (g.sound != null) sentence(`${at}.sound`, g.sound);
    // rooms and interviews: straight verticals come first
    const level = (where, x) => { if (x.angle !== 'level') bad.push(`${where}：竖线要直，机位要用「端平」（level）`); };
    if (g.upright) {
      level(at, g);
      if (!['0.5', '1'].includes(g.lens)) bad.push(`${at}：空间拍法的镜头用超广角或主镜头`);
    }
    if (g.photos != null && (!Array.isArray(g.photos) || g.photos.length < 2)) bad.push(`${at}：照片模板要么不写，要么至少两个`);
    (Array.isArray(g.photos) ? g.photos : []).forEach((x, i) => {
      const pat = `${at} 照片 ${i + 1}`;
      if (!x.name || charCount(x.name) > 8) bad.push(`${pat}：名字缺失或超过 8 个字`);
      if (x.part != null && (!x.part || charCount(x.part) > 8)) bad.push(`${pat}：段落名超过 8 个字`);
      pick(pat, x.scale, SCALES, '景别');
      pick(pat, x.angle, ANGLES, '机位');
      pick(pat, x.lens, LENSES, '镜头');
      sentence(`${pat}.tip`, x.tip);
      if (g.upright && x.scale === 'wide') level(pat, x);
    });
    if (!Array.isArray(g.mistakes) || g.mistakes.length !== 3) bad.push(`${at}：常见错要正好三条`);
    else g.mistakes.forEach((m, i) => sentence(`${at}.mistakes[${i + 1}]`, m));
    for (const p of g.poses || []) if (!poseIds.has(p)) bad.push(`${at}：搭配的姿势「${p}」不存在`);

    const f = g.film;
    if (!f) continue;
    const fat = `${at} 分镜`;
    if (!f.name) bad.push(`${fat}：没有名字`);
    pick(fat, f.ratio, RATIOS, '画幅');
    sentence(`${fat}.hold`, f.hold);
    if (f.order != null && f.order !== 'free') bad.push(`${fat}：order 只能不写或写 free`);
    if (!Array.isArray(f.shots) || f.shots.length < 3) { bad.push(`${fat}：至少三镜`); continue; }
    const sum = f.shots.reduce((n, x) => n + (x.open ? 0 : x.secs || 0), 0);
    if (sum !== f.secs) bad.push(`${fat}：各镜秒数加起来是 ${sum}，总长写的是 ${f.secs}`);
    f.shots.forEach((x, i) => {
      shotOk(`${fat} 第 ${i + 1} 镜`, x);
      if (g.upright && x.scale === 'wide') level(`${fat} 第 ${i + 1} 镜`, x);
    });
  }

  for (const c of opt.classics || CLASSICS) {
    const at = `运镜 ${c.id || '(没有 id)'}`;
    if (!c.id || ids.has(c.id)) bad.push(`${at}：id 缺失或重复`);
    ids.add(c.id);
    if (!c.name || charCount(c.name) > 8) bad.push(`${at}：名字缺失或超过 8 个字`);
    pick(at, c.subject, SUBJECTS, '示意图主体');
    sentence(`${at}.use`, c.use);
    const f = c.film;
    if (!f || !Array.isArray(f.shots) || f.shots.length !== 1) { bad.push(`${at}：一个运镜模板只有一镜`); continue; }
    pick(at, f.ratio, RATIOS, '画幅');
    if (f.secs !== f.shots[0].secs) bad.push(`${at}：总长 ${f.secs} 和这一镜的 ${f.shots[0].secs} 秒不一样`);
    shotOk(at, f.shots[0]);
  }
  return bad;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const bad = checkGuides();
  if (bad.length) {
    console.error(`拍什么内容自审：${bad.length} 处不合格`);
    for (const b of bad) console.error(`  - ${b}`);
    process.exit(1);
  }
  const films = GUIDES.filter((g) => g.film);
  console.log(`拍什么内容自审通过：${GUIDES.length} 个题材（首批 ${GUIDES.filter((g) => g.batch === 1).length} 个），${films.length} 条分镜单共 ${films.reduce((n, g) => n + g.film.shots.length, 0)} 镜，${GUIDES.reduce((n, g) => n + (g.photos?.length || 1), 0)} 个照片模板，${CLASSICS.length} 个经典运镜`);
}

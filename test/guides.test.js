import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GUIDES, guideById, ANGLES, MOVES, SCALES, LENSES } from '../core/templates/guides.js';
import { CLASSICS } from '../core/templates/moves.js';
import { checkGuides, charCount, MAX_CHARS } from '../scripts/check-guides.mjs';
import { shotSvg, SUBJECTS } from '../core/diagram.js';
import { zoomStops } from '../core/lens.js';
import { stopForLens } from '../core/shotlist.js';

const clone = () => structuredClone(GUIDES);
const find = (gs, id) => gs.find((g) => g.id === id);
const food = (gs) => find(gs, 'food');

test('the first batch is the ten subjects JOSHUA named, each with photo templates and a film', () => {
  const first = GUIDES.filter((g) => g.batch === 1);
  assert.deepEqual(first.map((g) => g.name), ['美食', '风光', '旅行', '亲子', '展厅', '家居', '房子', '产品', '人物采访', '婚礼']);
  for (const g of first) {
    assert.ok(g.photos.length >= 2, g.id);
    assert.ok(g.film.shots.length >= 5, g.id);
  }
  assert.deepEqual(GUIDES.filter((g) => g.batch === 2).map((g) => g.id), ['coffee', 'pet', 'person']);
  assert.equal(guideById.food.film.shots.length, 5);
  assert.equal(guideById.food.film.secs, 15);
  // a house is a walk through it; a home covers the rooms and the cabinets
  assert.deepEqual(guideById.house.film.shots.map((x) => x.name), ['外观', '入户', '客厅', '厨房', '卧室', '卫生间', '阳台窗景']);
  for (const room of ['客厅', '卧室', '厨房', '柜体细节']) assert.ok(guideById.home.film.shots.some((x) => x.name.includes(room)), room);
  // a wedding and a trip are shot as the day goes, in sections; an interview answer is not timed
  for (const id of ['wedding', 'travel']) {
    assert.equal(guideById[id].film.order, 'free');
    assert.ok(guideById[id].film.shots.every((x) => x.part), id);
  }
  assert.deepEqual([...new Set(guideById.wedding.film.shots.map((x) => x.part))], ['准备细节', '化妆', '接亲', '仪式', '合影', '宴会敬酒', '送别']);
  assert.equal(guideById.interview.film.shots[0].open, true);
  assert.ok(guideById.interview.film.shots.slice(1).every((x) => x.secs > 0));
  assert.ok(guideById.interview.sound);
});

test('rooms and interviews are shot with the phone level, on the wide lenses', () => {
  assert.deepEqual(GUIDES.filter((g) => g.upright).map((g) => g.id), ['showroom', 'home', 'house', 'interview']);
  for (const g of GUIDES.filter((x) => x.upright)) {
    assert.equal(g.angle, 'level', g.id);
    assert.ok(['0.5', '1'].includes(g.lens), g.id);
    for (const x of [...g.photos, ...g.film.shots]) if (x.scale === 'wide') assert.equal(x.angle, 'level', `${g.id} ${x.name}`);
  }
  assert.deepEqual(ANGLES.level.range, [-4, 4]);
});

test('thirteen classic moves, one take each', () => {
  assert.deepEqual(CLASSICS.map((c) => c.name), ['定镜', '推近', '拉远', '横摇', '竖摇', '横移', '跟拍', '上升', '下降', '环绕', '前景揭示', '低角度前推', '俯拍旋转']);
  for (const c of CLASSICS) {
    assert.equal(c.film.shots.length, 1, c.id);
    assert.equal(c.film.secs, c.film.shots[0].secs, c.id);
    assert.ok(c.use && c.film.shots[0].tip, c.id);
  }
  assert.equal(new Set(CLASSICS.map((c) => shotSvg(c.film.shots[0], { subject: c.subject }))).size, CLASSICS.length);
});

test('the content passes its own audit', () => {
  assert.deepEqual(checkGuides(), []);
});

test('the audit catches each kind of mistake', () => {
  const expectBad = (edit, pattern) => {
    const gs = clone();
    edit(gs);
    const bad = checkGuides(gs);
    assert.ok(bad.some((b) => pattern.test(b)), `expected ${pattern} in ${JSON.stringify(bad)}`);
  };
  // seconds that do not add up
  expectBad((gs) => { food(gs).film.shots[0].secs = 3; }, /秒数加起来是 16/);
  // a word outside the fixed lists
  expectBad((gs) => { food(gs).film.shots[1].move = 'zoom'; }, /运镜「zoom」不在词表里/);
  expectBad((gs) => { food(gs).film.shots[1].angle = 'bird'; }, /机位「bird」不在词表里/);
  expectBad((gs) => { food(gs).film.shots[1].scale = 'huge'; }, /景别「huge」不在词表里/);
  // two moves in one shot: as a list, or hidden in the words
  expectBad((gs) => { food(gs).film.shots[2].move = ['push', 'pan']; }, /不在词表里/);
  expectBad((gs) => { food(gs).film.shots[2].tip = '慢慢推近，再向右摇'; }, /同一镜只能一种运镜/);
  expectBad((gs) => { food(gs).film.shots[3].tip = '手机跟着筷子走'; }, /同一镜只能一种运镜/);
  // a lens, filter, shape or pose that does not exist
  expectBad((gs) => { food(gs).film.shots[0].lens = '10'; }, /镜头「10」不在词表里/);
  expectBad((gs) => { food(gs).preset = 'sunset'; }, /滤镜「sunset」不在词表里/);
  expectBad((gs) => { food(gs).ratio = '16:9'; }, /画幅「16:9」不在词表里/);
  expectBad((gs) => { food(gs).subject = 'cake'; }, /示意图主体「cake」不在词表里/);
  expectBad((gs) => { gs.find((g) => g.id === 'person').poses = ['moonwalk']; }, /姿势「moonwalk」不存在/);
  // a sentence that is too long, or says two things
  expectBad((gs) => { food(gs).light = '靠窗坐下，让光从侧面或者侧后方照过来'; }, /超过 16/);
  expectBad((gs) => { food(gs).hold = '夹紧手肘。屏住呼吸'; }, /一次只说一件事/);
  expectBad((gs) => { food(gs).film.shots[0].tip = '站起来，退一步，拍整桌'; }, /逗号多于一个/);
  // a missing cell, the wrong number of mistakes, a repeated id
  expectBad((gs) => { delete food(gs).compose; }, /compose：没写/);
  expectBad((gs) => { food(gs).mistakes.pop(); }, /常见错要正好三条/);
  expectBad((gs) => { gs[1].id = 'food'; }, /id 缺失或重复/);
  // photo templates, sections and takes without a clock
  expectBad((gs) => { food(gs).photos[1].angle = 'bird'; }, /照片 2：机位「bird」不在词表里/);
  expectBad((gs) => { food(gs).photos = [food(gs).photos[0]]; }, /至少两个/);
  expectBad((gs) => { food(gs).photos[0].tip = '斜着拍。再正着拍'; }, /一次只说一件事/);
  expectBad((gs) => { find(gs, 'interview').film.shots[0].secs = 30; }, /不限时的镜头不写秒数/);
  expectBad((gs) => { find(gs, 'wedding').film.order = 'random'; }, /order 只能不写或写 free/);
  expectBad((gs) => { find(gs, 'wedding').film.shots[0].part = '准备的时候拍的那些小细节'; }, /段落名超过 8 个字/);
  expectBad((gs) => { find(gs, 'interview').sound = '离人一米以内，把空调和风扇还有窗户都关掉'; }, /超过 16/);
  expectBad((gs) => { delete food(gs).batch; }, /batch 要写 1/);
  // rooms: straight verticals come first
  expectBad((gs) => { find(gs, 'house').film.shots[2].angle = 'eye'; }, /竖线要直/);
  expectBad((gs) => { find(gs, 'home').photos[0].angle = 'high45'; }, /竖线要直/);
  expectBad((gs) => { find(gs, 'showroom').lens = '2'; }, /镜头用超广角或主镜头/);
  // a classic move is one shot with one move
  const badMove = (edit, pattern) => {
    const cs = structuredClone(CLASSICS);
    edit(cs);
    const bad = checkGuides(GUIDES, { classics: cs });
    assert.ok(bad.some((b) => pattern.test(b)), `expected ${pattern} in ${JSON.stringify(bad)}`);
  };
  badMove((cs) => { cs[1].film.shots.push(cs[2].film.shots[0]); }, /只有一镜/);
  badMove((cs) => { cs[1].film.shots[0].tip = '往前走，再绕半圈'; }, /同一镜只能一种运镜/);
  badMove((cs) => { cs[1].film.secs = 9; }, /总长 9/);
  badMove((cs) => { cs[3].id = cs[2].id; }, /id 缺失或重复/);
  badMove((cs) => { cs[0].use = ''; }, /use：没写/);
});

test('every sentence counts at most 16 characters, spaces not counted', () => {
  assert.equal(charCount('斜 45°，像坐着看这盘菜'), 12);
  for (const g of GUIDES) {
    for (const s of [g.stand, g.light, g.compose, g.lensWhy, g.hold, ...g.mistakes, ...(g.sound ? [g.sound] : []),
      ...(g.photos?.map((x) => x.tip) || []), ...(g.film?.shots.map((x) => x.tip) || [])]) {
      assert.ok(charCount(s) <= MAX_CHARS, s);
    }
  }
  for (const c of CLASSICS) for (const s of [c.use, c.film.shots[0].tip]) assert.ok(charCount(s) <= MAX_CHARS, s);
});

test('every lens a shot asks for has a zoom button, on any phone', () => {
  const cam = (id) => ({ deviceId: id, label: id });
  const phones = [
    zoomStops({ main: cam('m'), ultra: cam('u'), tele: cam('t'), extra: [] }, null),
    zoomStops({ main: cam('m'), ultra: null, tele: null, extra: [] }, null),
    zoomStops({ main: cam('m'), ultra: null, tele: null, extra: [] }, { min: 0.6, max: 8 }),
  ];
  for (const stops of phones) {
    for (const lens of Object.keys(LENSES)) assert.ok(stopForLens(stops, lens), `lens ${lens}`);
  }
  // a phone with all three cameras gets the real one; a single-camera phone falls back to 1× for 0.5
  assert.equal(stopForLens(phones[0], '0.5').id, 'ultra');
  assert.equal(stopForLens(phones[0], '3').id, 'tele');
  assert.equal(stopForLens(phones[1], '0.5').id, 'z1');
  assert.equal(stopForLens(phones[1], '3').id, 'z3');
  assert.equal(stopForLens(phones[1], '2').id, 'z2');
});

test('diagrams: one colour, inside the frame, and different for every move', () => {
  const seen = new Map();
  for (const angle of Object.keys(ANGLES)) {
    for (const move of Object.keys(MOVES)) {
      const svg = shotSvg({ angle, move });
      assert.match(svg, /^<svg [^>]*viewBox="0 0 60 80"/, `${angle} ${move}`);
      assert.match(svg, /stroke="currentColor"/);
      // single colour: no colour other than currentColor / none
      for (const [, v] of svg.matchAll(/(?:fill|stroke)="([^"]+)"/g)) assert.ok(v === 'currentColor' || v === 'none', `${angle} ${move}: colour ${v}`);
      assert.doesNotMatch(svg, /NaN|undefined|Infinity/, `${angle} ${move}`);
      // every coordinate stays inside the 60 × 80 frame
      const body = svg.replace(/^<svg[^>]*>/, '');
      for (const [, x, y] of body.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)) {
        assert.ok(+x >= 2 && +x <= 58 && +y >= 2 && +y <= 78, `${angle} ${move}: point ${x},${y} outside`);
      }
      const hasArrow = /class="mv"/.test(svg);
      assert.equal(hasArrow, move !== 'still', `${angle} ${move}: an arrow only when the phone moves`);
      seen.set(`${angle} ${move}`, svg);
    }
  }
  // per angle, the six moves drawn from the side all differ
  for (const angle of Object.keys(ANGLES)) {
    const side = ['still', 'push', 'pull', 'rise', 'drop', 'tilt'].map((m) => seen.get(`${angle} ${m}`));
    assert.equal(new Set(side).size, side.length, angle);
  }
  // the still picture differs per angle: it is the camera position
  assert.equal(new Set(Object.keys(ANGLES).map((a) => seen.get(`${a} still`))).size, Object.keys(ANGLES).length);
  // each subject has its own drawing, so the cards differ
  const cards = GUIDES.map((g) => shotSvg({ angle: g.angle }, { subject: g.subject }));
  assert.equal(new Set(cards).size, GUIDES.length);
  for (const [k, d] of Object.entries(SUBJECTS)) {
    for (const [, v] of d.matchAll(/(?:fill|stroke)="([^"]+)"/g)) assert.equal(v, 'currentColor', `subject ${k}`);
    assert.notEqual(shotSvg({ angle: 'eye' }, { subject: k }), k === 'plain' ? '' : shotSvg({ angle: 'eye' }), k);
  }
  assert.equal(shotSvg({ angle: 'eye' }, { subject: 'nope' }), shotSvg({ angle: 'eye' }));
  // unknown words fall back instead of breaking the page
  assert.match(shotSvg({ angle: 'nope', move: 'nope' }), /aria-label="平视"/);
  assert.equal(Object.keys(SCALES).length, 4);
});

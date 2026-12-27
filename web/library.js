// The reference library: 「拍什么」 subjects, classic camera moves and poses in one catalogue —
// three big entries on top (poses keep their row of categories under 摆姿势), the same
// plates, the same detail page. A subject or a move is used
// straight from its plate (tap and shoot); the detail page is there for whoever wants to
// read first. What "use this" does is up to app.js (hooks).
import {
  TEMPLATES, byId, CATEGORIES, GUIDES, guideById, CLASSICS, classicById, templateSvg, shotSvg, shotSpec, PRESETS, LENSES,
} from './core/index.js';
import { takenOf, resetTaken } from './shots.js';

const $ = (id) => document.getElementById(id);
// line drawings: ink on paper
const INK = { body: '#1d1c1a', limbL: '#1d1c1a', limbR: '#8d887e', head: '#1d1c1a', mark: '#c23b2b' };
const SHELVES = [{ id: 'shoot', name: '拍什么' }, { id: 'moves', name: '运镜' }, { id: 'pose', name: '摆姿势' }];
// Bump when the example photos change: they are cached for a week.
const SAMPLES_VERSION = 2;
const sampleUrl = (t) => `samples/${t.id}.jpg?v=${SAMPLES_VERSION}`;
const shotName = (s) => ({ full: '全身', knee: '七分身', half: '半身', close: '特写' }[s] || '');
const num = (i) => `No.${String(i + 1).padStart(2, '0')}`;
export const poseNo = (t) => num(TEMPLATES.indexOf(t));
const presetName = (id) => PRESETS[id]?.name || '原色';
const guideFig = (g) => shotSvg({ angle: g.angle }, { subject: g.subject });
const moveFig = (c) => shotSvg(c.film.shots[0], { subject: c.subject });
const TICK = '<svg class="tick" viewBox="0 0 24 24" aria-label="拍过了"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
/** "5 镜 15 秒"; a list with takes that are not timed only counts its shots. */
const filmSize = (f) => `${f.shots.length} 镜${f.shots.some((x) => x.open) ? '' : ` ${f.secs} 秒`}`;

/**
 * @type {{prefs:object, save:()=>void, current:()=>string|null, go:(view:string)=>void,
 *   usePose:(tpl:object, mode:'selfie'|'helper')=>void,
 *   useGuide:(guide:object, kind:'photo'|'film', shot?:number)=>void}}
 */
let hooks;
/** The entry that is open: 'shoot' (the default), 'moves' or 'pose'; the pose category is prefs.cat. */
const shelf = () => (SHELVES.some((t) => t.id === hooks.prefs.tab) ? hooks.prefs.tab : SHELVES[0].id);

/**
 * The plates of one entry (for poses: of one category), all the same kind. `acts` = buttons that shoot at once;
 * `run` = what a tap on the plate itself does (default: open its page).
 */
function entries(id) {
  if (id === 'shoot') {
    return GUIDES.map((g, i) => ({ key: `guide:${g.id}`, no: num(i), name: g.name, fig: guideFig(g),
      sub: [`${g.photos?.length || 1} 个照片模板`, g.film && filmSize(g.film)].filter(Boolean).join(' · '),
      acts: [{ label: '照片', run: () => hooks.useGuide(g, 'photo') }, g.film && { label: '短片', run: () => hooks.useGuide(g, 'film') }].filter(Boolean) }));
  }
  if (id === 'moves') {
    return CLASSICS.map((c, i) => ({ key: `move:${c.id}`, no: num(i), name: c.name, fig: moveFig(c),
      sub: `${c.film.secs} 秒 · ${LENSES[c.film.shots[0].lens].name}`, run: () => hooks.useGuide(c, 'film') }));
  }
  return TEMPLATES.filter((t) => t.cat === id).map((t) => ({ key: `pose:${t.id}`, no: poseNo(t), name: t.name,
    fig: templateSvg(t, { colors: INK }), photo: sampleUrl(t),
    sub: `${t.people === 2 ? '双人' : shotName(t.shot)} · ${presetName(t.preset)}` }));
}

/** A row of tabs: `list` of {id, name}, `on` = the id that is open. */
function tabs(nav, list, on, pick) {
  nav.innerHTML = '';
  for (const t of list) {
    const b = document.createElement('button');
    b.textContent = t.name; b.className = t.id === on ? 'on' : '';
    b.onclick = () => { pick(t.id); hooks.save(); renderLibrary(); };
    nav.append(b);
  }
}
export function renderLibrary() {
  const grid = $('grid'), on = shelf(), cur = hooks.current();
  tabs($('shelves'), SHELVES, on, (id) => { hooks.prefs.tab = id; });
  $('cats').hidden = on !== 'pose';
  tabs($('cats'), CATEGORIES, hooks.prefs.cat, (id) => { hooks.prefs.cat = id; });
  grid.innerHTML = '';
  for (const e of entries(on === 'pose' ? hooks.prefs.cat : on)) {
    const plate = document.createElement('div');
    plate.className = 'plate' + (e.key === cur ? ' current' : '');
    const fig = e.photo
      ? `<div class="fig photo"><img src="${e.photo}" alt="" loading="lazy" onerror="this.parentNode.classList.remove('photo');this.remove()"><span class="mini">${e.fig}</span></div>`
      : `<div class="fig">${e.fig}</div>`;
    const open = document.createElement('button');
    open.className = 'open';
    open.innerHTML = `${fig}<span class="no">${e.no}</span><b>${e.name}</b><small>${e.sub}</small>`;
    open.onclick = e.run || (() => openEntry(e.key));
    plate.append(open);
    if (e.acts) {
      const row = document.createElement('div');
      row.className = 'acts';
      for (const a of e.acts) {
        const b = document.createElement('button');
        b.textContent = a.label; b.setAttribute('aria-label', `${e.name}：拍${a.label}`);
        b.onclick = a.run;
        row.append(b);
      }
      plate.append(row);
    }
    grid.append(plate);
  }
}

// ---------- one entry: the same page for a subject, a move and a pose ----------
function poseSheet(t) {
  const act = (mode, label) => ({ label, run: () => hooks.usePose(t, mode) });
  return {
    hero: templateSvg(t, { colors: INK }), photo: sampleUrl(t), alt: `${t.name}示意照片`,
    caption: [poseNo(t), t.people === 2 ? '双人' : shotName(t.shot)], name: t.name, desc: t.desc,
    sections: [
      { label: '动作', steps: t.steps },
      { label: '摄影指导 · 给拿手机的人', note: t.shoot },
      { label: '色调', note: presetName(t.preset) },
    ],
    actions: [t.mode !== 'helper' && act('selfie', '我自己拍'), t.mode !== 'selfie' && act('helper', '帮别人拍')].filter(Boolean),
    hint: t.people === 2
      ? '双人姿势：两个人都要进画面。自己拍的话，把手机立在前面，用前置或后置摄像头都行。'
      : t.shot === 'full' || t.shot === 'knee' ? '自己拍全身：把手机立在桌上或用支架，退到能拍到全身的位置。' : '',
  };
}
function guideSheet(g) {
  const f = g.film, key = `guide:${g.id}`;
  const list = (kind, label, note, shots) => ({ label, note, shots, subject: g.subject, taken: takenOf(g.id, kind),
    pick: (i) => hooks.useGuide(g, kind, i),
    reset: () => { resetTaken(g.id, kind); openEntry(key); } });
  return {
    hero: guideFig(g), wide: true, caption: [num(GUIDES.indexOf(g)), f ? '照片 · 短片' : '照片'], name: g.name, desc: '',
    sections: [
      { label: '怎么拍', cells: [['机位', g.stand], ['光', g.light], ['构图', g.compose],
        ['镜头', `${LENSES[g.lens].name} · ${g.ratio}`, g.lensWhy], ['滤镜', presetName(g.preset)], ['拿法', g.hold],
        g.sound && ['声音', g.sound]].filter(Boolean) },
      { label: '最常见的三个错', steps: g.mistakes },
      g.photos && list('photo', `照片模板 · ${g.photos.length} 个`, '', g.photos),
      f && list('film', `${f.name} · ${filmSize(f)}`, f.hold, f.shots),
      g.poses && { label: '搭配姿势', links: g.poses.map((id) => ({ key: `pose:${id}`, name: byId[id].name })) },
    ].filter(Boolean),
    actions: [{ label: '拍照片', run: () => hooks.useGuide(g, 'photo') }, f && { label: '拍短片', run: () => hooks.useGuide(g, 'film') }].filter(Boolean),
    hint: f?.order === 'free' ? '不用按顺序：现场到哪一步，就点哪一镜来拍，拍过的会打勾。' : f ? '点某一镜，就从那一镜开拍。' : '',
  };
}
function moveSheet(c) {
  const x = c.film.shots[0];
  return {
    hero: moveFig(c), wide: true, caption: [num(CLASSICS.indexOf(c)), '经典运镜'], name: c.name, desc: c.use,
    sections: [{ label: '怎么做', cells: [['动作', x.tip], ['机位', shotSpec({ angle: x.angle })], ['镜头', LENSES[x.lens].name], ['时长', `${x.secs} 秒，到点自动停`]] }],
    actions: [{ label: '开拍', run: () => hooks.useGuide(c, 'film') }],
    hint: '拍完一条可以马上再来一条，多练几遍手就稳了。',
  };
}

function shotsHtml(s, at) {
  let part = null, h = '';
  s.shots.forEach((x, i) => {
    if (x.part && x.part !== part) { part = x.part; h += `<li class="part">${part}</li>`; }
    h += `<li${s.taken.includes(i) ? ' class="done"' : ''}><button data-list="${at}" data-shot="${i}"><span class="dia">${shotSvg(x, { subject: s.subject })}</span>`
      + `<span class="what"><b>${x.name}</b><small>${shotSpec(x)}</small><em>${x.tip}</em></span>${TICK}</button></li>`;
  });
  return `<ol class="shotlist">${h}</ol>` + (s.taken.length ? `<button class="textlink reset" data-reset="${at}">清空打勾，重新拍</button>` : '');
}
function sectionHtml(s, at) {
  let h = `<p class="label">${s.label}</p>`;
  if (s.note) h += `<p class="note">${s.note}</p>`;
  if (s.steps) h += `<ol class="steps">${s.steps.map((x) => `<li>${x}</li>`).join('')}</ol>`;
  if (s.cells) h += `<dl class="cells">${s.cells.map(([k, v, sub]) => `<div><dt>${k}</dt><dd>${v}${sub ? `<small>${sub}</small>` : ''}</dd></div>`).join('')}</dl>`;
  if (s.shots) h += shotsHtml(s, at);
  if (s.links) h += `<div class="poselinks">${s.links.map((l) => `<button class="textlink" data-key="${l.key}">${l.name}</button>`).join('')}</div>`;
  return h;
}

/** Open the page of 'guide:<id>', 'move:<id>' or 'pose:<id>'. */
export function openEntry(key) {
  const [kind, id] = String(key).split(':');
  const sheet = kind === 'guide' ? guideById[id] && guideSheet(guideById[id])
    : kind === 'move' ? classicById[id] && moveSheet(classicById[id]) : byId[id] && poseSheet(byId[id]);
  if (!sheet) return;
  const hero = $('d-hero'), photo = $('d-photo');
  $('d-figure').innerHTML = sheet.hero;
  hero.classList.toggle('wide', !!sheet.wide);
  hero.classList.toggle('photo', !!sheet.photo);
  photo.onerror = () => hero.classList.remove('photo');
  if (sheet.photo) { photo.src = sheet.photo; photo.alt = sheet.alt; } else photo.removeAttribute('src');
  $('d-no').innerHTML = sheet.caption.map((c) => `<span>${c}</span>`).join('');
  $('d-name').textContent = sheet.name;
  $('d-desc').textContent = sheet.desc;
  const body = $('d-body');
  body.innerHTML = sheet.sections.map(sectionHtml).join('');
  body.onclick = (e) => {
    const shot = e.target.closest('[data-shot]'), link = e.target.closest('[data-key]'), reset = e.target.closest('[data-reset]');
    if (shot) sheet.sections[+shot.dataset.list].pick(+shot.dataset.shot);
    else if (reset) sheet.sections[+reset.dataset.reset].reset();
    else if (link) openEntry(link.dataset.key);
  };
  const actions = $('d-actions');
  actions.innerHTML = '';
  sheet.actions.forEach((a, i) => {
    const b = document.createElement('button');
    b.className = `btn ${i === 0 ? 'solid' : 'line'}`;
    b.textContent = a.label;
    b.onclick = a.run;
    actions.append(b);
  });
  $('d-hint').textContent = sheet.hint;
  hooks.go('detail');
}

export function initLibrary(h) {
  hooks = h;
  renderLibrary();
}

// The camera while it follows a template from 「拍什么」 or 「运镜」. It reuses the
// reference-pose screen: the small drawing top left is the shot's camera position and move,
// the title is "2/5 主菜全貌" (with a tick once it was shot), the guidance bar says one line,
// and for a timed take the shutter ring is the timer. A list that is shot in any order (a
// wedding, a trip, photo templates) also shows all its shots in a strip under the guidance. app.js owns the camera and the
// recorder; this owns what the runner says and which shots have been ticked off.
import { ShotRunner, planFor, shotSpec, shotSvg, classicById } from './core/index.js';

const $ = (id) => document.getElementById(id);
const RING = 295.3; // length of the shutter ring (r = 47)
const TICK = '<svg class="tick" viewBox="0 0 24 24" aria-label="拍过了"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

// Which shots of a list were taken, kept on the phone: a wedding day outlives the page.
const KEY = 'paidao.taken';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
function keep(id, kind, list) {
  const all = load();
  if (list?.length) all[`${id}:${kind}`] = list; else delete all[`${id}:${kind}`];
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* private mode */ }
}
/** Shots of a subject's photo templates or film that have been ticked off. */
export const takenOf = (id, kind) => load()[`${id}:${kind}`] || [];
export const resetTaken = (id, kind) => keep(id, kind, null);

export class ShotMode {
  /**
   * @param {object} guide an entry of GUIDES or CLASSICS
   * @param {'photo'|'film'} kind
   * @param {number} [at] shot to start with, picked from the list (keeps the ticks). Without
   *   it a fixed sequence starts over, a free list goes to its first shot not yet taken.
   * @param {{speak:(text:string)=>void, stop:()=>void, lens:(lens:string)=>void}} hooks
   *   stop = end the recording (time is up); lens = switch to this shot's lens
   */
  constructor(guide, kind, at, hooks) {
    this.guide = guide;
    this.plan = planFor(guide, kind);
    this.kind = this.plan.kind;
    const fresh = at == null && !this.plan.free;
    this.runner = new ShotRunner(this.plan, {}, fresh ? [] : takenOf(guide.id, this.kind));
    this.runner.goto(at ?? Math.max(this.runner.done.indexOf(false), 0));
    if (fresh) keep(guide.id, this.kind, null);
    this.hooks = hooks;
    this.clip = null;
  }

  get film() { return this.kind === 'film'; }
  get key() { return `${classicById[this.guide.id] ? 'move' : 'guide'}:${this.guide.id}`; }

  /** Everything that changes with the shot: drawing, title, the shot in words, its lens. */
  paint(withLens = true) {
    const r = this.runner, shot = r.shot, done = r.phase === 'finished', many = r.total > 1;
    const cam = $('camera');
    cam.classList.add('plan');
    cam.classList.toggle('film', this.film);
    cam.classList.toggle('many', many);
    cam.classList.toggle('open', this.film && !(shot.secs > 0));
    $('cam-thumb').innerHTML = shotSvg(shot, { subject: this.plan.subject });
    $('cam-no').innerHTML = (done ? '拍完' : many ? `${r.index + 1}/${r.total}` : this.film ? '运镜' : '照片') + (r.done[r.index] && !done ? TICK : '');
    $('cam-name').textContent = done ? this.plan.name : shot.name;
    $('tip-label').textContent = done ? `${r.total} 镜都拍了` : shotSpec(shot);
    this.strip();
    this.painted = this.state();
    if (withLens && !done) this.hooks.lens(shot.lens);
  }

  /** The strip of a list shot in any order: every shot, ticked when taken; a tap jumps to it. */
  strip() {
    const r = this.runner, box = $('shotstrip'), list = this.plan.free && r.total > 1;
    box.hidden = !list;
    if (!list) return;
    const id = `${this.key}:${this.kind}`;
    if (box.dataset.list !== id) {
      box.dataset.list = id;
      box.innerHTML = this.plan.shots.map((x, i) => `<button data-i="${i}" aria-label="第 ${i + 1} 镜 ${x.name}">${shotSvg(x, { subject: this.plan.subject })}<i>${i + 1}</i>${TICK}</button>`).join('');
    }
    box.onclick = (e) => { const b = e.target.closest('[data-i]'); if (b && r.goto(+b.dataset.i)) this.paint(); };
    [...box.children].forEach((b, i) => { b.classList.toggle('on', i === r.index && r.phase !== 'finished'); b.classList.toggle('done', r.done[i]); });
    const cell = box.children[r.index];
    box.scrollLeft = cell.offsetLeft - (box.clientWidth - cell.offsetWidth) / 2; // keep the shot that is up in view
  }
  state() { const r = this.runner; return `${r.index}:${r.phase === 'finished'}:${r.done[r.index]}`; }

  /** Back to a plain camera. */
  leave() {
    $('camera').classList.remove('plan', 'film', 'many', 'open');
    $('shotstrip').hidden = true;
    $('tip-label').textContent = '指导';
    $('tip').classList.remove('warn');
  }

  /** Previous / next shot by hand (not during a take). */
  step(by) {
    const r = this.runner;
    if (r.goto(r.phase === 'finished' ? (by < 0 ? r.total - 1 : 0) : (r.index + by + r.total) % r.total)) this.paint();
  }

  /** The recording has really started. */
  began(t) {
    if (this.runner.start(t)) this.paint();
  }

  /**
   * The recording is ending (time was up, the shutter was pressed, or the camera closed).
   * @returns {{shot:number}|null} which shot of a list this clip is, counted from 1
   */
  ended(t) {
    const out = this.runner.stop(t);
    if (out) this.clip = out.index;
    const shot = this.clip;
    this.clip = null;
    keep(this.guide.id, this.kind, this.runner.taken);
    return shot == null || this.runner.total === 1 ? null : { shot: shot + 1 };
  }

  /** A photo was taken with the template that is up: tick it. @returns {{shot:number}|undefined} */
  photo() {
    if (!this.runner.shoot()) return undefined;
    keep(this.guide.id, this.kind, this.runner.taken);
    return this.runner.total > 1 ? { shot: this.runner.index + 1 } : undefined;
  }

  /** Once per camera frame. */
  frame(t, device) {
    const res = this.runner.update({ t, device });
    if (res.stop) {
      this.clip = res.taken;
      navigator.vibrate?.([30, 60, 30]);
      this.hooks.stop();
    } else if (res.buzz) navigator.vibrate?.(60);
    if (this.painted !== this.state()) this.paint();
    const tip = $('tip');
    if (tip.textContent !== res.tip.text) tip.textContent = res.tip.text;
    tip.classList.toggle('warn', res.tip.warn);
    tip.classList.remove('good');
    if (this.film) {
      // a timed take: the ring fills and the seconds count down. An open take runs like
      // any recording, until the shutter is pressed again.
      const rolling = res.phase === 'rolling';
      $('ring').style.strokeDashoffset = String(RING * (1 - (res.open ? 0 : res.progress)));
      $('score').textContent = res.phase === 'finished' || res.open ? '' : String(rolling ? Math.ceil(res.remain) : res.shot.secs);
    }
    if (res.speak) this.hooks.speak(res.speak);
    return res;
  }
}

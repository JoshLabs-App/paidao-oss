// 星空 / 延时 / 流动: one tap and the camera is set for it. The scenes, their settings and their words are
// core/scenes.js; the frames are put together by web/stacker.js. This runs the clock, sets the camera
// through ProCamera (相机「专业」, which steps aside), shows the picture growing, and hands the result to app.js.
import {
  groupById, sceneById, secsName, secsLeft, lapseSecs, nextTime, sceneSettings, nightSplit, nightStep, NIGHT_START,
  moonHint, SceneClock, LAPSE_FPS,
} from './core/scenes.js';
import { proSnap } from './core/procam.js';
import { Stacker } from './stacker.js';
import { Recorder, videoSupported } from './recorder.js';
import { readShake } from './sensors.js';
import { canvasBlob } from './files.js';
import { smallView } from './cutout.js';
import { el, icon } from './editor-panels.js';

const $ = (id) => document.getElementById(id);
const RING = 295.3; // length of the shutter ring (r = 47)
const TIP_MS = 4500, SHOW_MS = 250, METER_MS = 1500;
const MOVING = 0.08, BUMP = 0.5; // m/s² (web/sensors.js): not standing by itself; knocked, so the frame is left out
const MIN_LAPSE = 15; // pictures: half a second of video

export class SceneMode {
  /**
   * @param {{toast:Function, speak:(t:string)=>void, cam:object, lend:(on:boolean)=>void, lens:(l:string)=>void, prefs:object, save:()=>void,
   *   view:()=>HTMLCanvasElement, fit:()=>void, turn:()=>number, rate:()=>number,
   *   photo:(c:HTMLCanvasElement, how:{turn:number, secs:number})=>Promise<void>, video:(out:object|null, thumb:Promise<Blob>, what:string)=>Promise<void>}} h
   *   fit: the viewfinder takes the size this scene needs; turn: how the phone is held (core/drive.js shotTurn); rate: bits a second of a video;
   *   photo: resolves once it is in the album
   */
  constructor(h) { this.h = h; this.group = null; this.scene = null; this.stack = null; this.state = 'idle'; this.fresh = false; }

  /** Between the tap on the shutter and the result being saved. */
  get running() { return this.state !== 'idle'; }

  enter(group) {
    this.group = group;
    this.h.lend(true);
    $('camera').classList.add('scene');
    if (!this.stack?.ok) this.stack = new Stacker();
    const last = this.h.prefs.scenes?.last?.[group];
    this.choose(groupById[group].scenes.find((s) => s.id === last)?.id ?? groupById[group].scenes[0].id, false);
  }
  leave() {
    this.group = null; this.state = 'idle'; this.power = 0;
    this.stack?.close(); this.stack = null;
    this.closeGuide();
    this.h.lend(false);
    $('scene-row').hidden = true;
    $('camera').classList.remove('scene', 'scene-run');
    dispatchEvent(new Event('resize'));
  }

  choose(id, now = true) {
    const scene = this.scene = sceneById[id], kept = (this.h.prefs.scenes ||= {});
    kept.last = { ...kept.last, [scene.group]: id };
    this.secs = scene.times.includes(kept.secs?.[id]) ? kept.secs[id] : scene.secs;
    this.h.save();
    this.clock = new SceneClock(scene, this.secs);
    this.power = NIGHT_START; this.level = null; this.meterAt = 0; this.tipFrom = performance.now();
    this.stack.reset();
    this.paint();
    this.h.speak(scene.tips[0]);
    if (now) this.ready();
  }
  time() {
    this.secs = nextTime(this.scene, this.secs);
    const kept = this.h.prefs.scenes;
    kept.secs = { ...kept.secs, [this.scene.id]: this.secs };
    this.h.save();
    this.clock = new SceneClock(this.scene, this.secs);
    this.paint();
    this.h.toast(this.scene.way === 'lapse' ? `拍 ${secsName(this.secs)}，得到 ${lapseSecs(this.scene, this.secs)} 秒视频` : `拍 ${secsName(this.secs)}`, 1600);
  }
  /** The camera is open: the scene's lens and settings. @param {boolean} [byHand] the user just chose this lens */
  ready(byHand = false) {
    if (!this.scene) return;
    this.h.fit();
    this.stack.reset();
    if (!byHand) this.h.lens(this.scene.lens || 'main');
    this.set();
  }
  can() {
    const out = {};
    for (const c of this.h.cam.controls) out[c.key] = c.stops ? { min: c.stops[0], max: c.stops.at(-1) } : { min: c.min, max: c.max };
    return out;
  }
  /** Hand the scene's settings to the camera; what it cannot do stays automatic. */
  set() {
    const cam = this.h.cam, want = sceneSettings(this.scene, this.power, this.can());
    for (const k of Object.keys(want)) { const c = cam.control(k); want[k] = c && want[k] != null ? proSnap(c, want[k]) : null; }
    this.meterAt = performance.now() + METER_MS + (want.shutter || 0) * 3000; // the camera needs a few frames to get there
    cam.change(want);
  }

  // ---------- the screen ----------
  paint() {
    const s = this.scene, row = $('scene-row'), was = row.hidden;
    $('cam-no').textContent = groupById[s.group].name === s.name ? '' : groupById[s.group].name;
    $('cam-name').textContent = s.name;
    row.hidden = false;
    row.replaceChildren(...groupById[s.group].scenes.map((x) => el('button', { class: x === s || x.id === s.id ? 'on' : '', 'data-scene': x.id, 'aria-pressed': String(x.id === s.id), onclick: () => { if (x.id !== this.scene.id) this.choose(x.id); } },
      el('span', {}, x.way === 'lapse' ? '视频' : '照片'), el('b', {}, x.name))),
    el('button', { class: 'tool', 'data-scene': 'time', 'aria-label': `拍多久：${secsName(this.secs)}，点一下换`, onclick: () => this.time() }, el('span', {}, '时长'), el('b', {}, secsName(this.secs))),
    el('button', { class: 'tool', 'data-scene': 'guide', onclick: () => this.guide() }, el('span', {}, '怎么拍'), el('b', {}, '指引')));
    if (was) dispatchEvent(new Event('resize')); // the picture has less room now
    this.show(this.secs, 0);
  }
  show(left, progress) {
    const text = secsLeft(left), score = $('score');
    if (score.textContent !== text) score.textContent = text;
    $('ring').style.strokeDashoffset = String(RING * (1 - progress));
  }
  tip(text, warn = false) {
    const p = $('tip');
    if (p.textContent !== text) p.textContent = text;
    p.classList.toggle('warn', warn); p.classList.remove('good');
  }
  mode(state) { this.state = state; $('camera').classList.toggle('scene-run', state !== 'idle'); $('shutter').setAttribute('aria-label', state === 'idle' ? '开始拍' : '提前结束并保存'); }

  /** 指引: when, where and how, in full sentences. */
  guide() {
    const s = this.scene, box = $('scene-guide'), notes = [];
    if (s.group === 'star') notes.push(moonHint(new Date()));
    if (s.night && !(this.h.cam.control('shutter') && this.h.cam.control('iso'))) notes.push('这台手机的相机只能自动曝光，拍到的星星会少一些。');
    box.replaceChildren(el('div', { class: 'sheet-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': `${s.name}怎么拍` },
      el('h2', {}, `${s.name}怎么拍`),
      el('ol', { class: 'guide-steps' }, s.guide.map((g) => el('li', {}, g))),
      notes.length ? el('p', { class: 'sheet-note' }, notes.join('\n')) : null,
      el('div', { class: 'actions' }, el('button', { class: 'btn solid light', onclick: () => this.closeGuide() }, '知道了'))));
    box.onclick = (e) => { if (e.target === box) this.closeGuide(); };
    box.hidden = false;
  }
  closeGuide() { const box = $('scene-guide'), open = !box.hidden; box.hidden = true; return open; }
  /** The phone's back button. @returns {boolean} there was something to close or to stop */
  back() { if (this.closeGuide()) return true; if (!this.running) return false; this.press(); return true; }

  // ---------- one shot ----------
  press() {
    if (this.state === 'saving') return;
    if (this.state === 'run') { this.finish(); return; }
    if (this.state === 'count') { this.clock.stop(); this.mode('idle'); this.show(this.secs, 0); this.tipFrom = performance.now(); return; }
    if (!this.stack.ok) this.stack = new Stacker();
    if (!this.stack.ok) { this.h.toast('这台手机的显卡不支持这个模式', 3200); return; }
    if (this.scene.way === 'lapse' && !videoSupported()) { this.h.toast('这个浏览器不支持录像'); return; }
    this.clock.start(performance.now());
    this.shots = []; this.lapse = Promise.resolve(); this.moved = 0; this.seen = 0; this.shownAt = 0;
    this.mode('count');
  }
  restack() { const s = this.scene; this.stack.reset({ trail: s.way === 'trail', batch: s.batch || 0, near: s.night ? 0.04 : 0.12 }); this.shown = false; }

  /** Tells whether the camera has delivered a new picture since the last call. */
  isNew(v) {
    if (typeof v.requestVideoFrameCallback !== 'function') { const on = v.currentTime !== this.at; this.at = v.currentTime; return on; }
    if (!this.listening) {
      this.listening = true;
      const next = () => { this.fresh = true; if (this.group) v.requestVideoFrameCallback(next); else this.listening = false; };
      v.requestVideoFrameCallback(next);
    }
    const on = this.fresh; this.fresh = false; return on;
  }

  /**
   * Once per screen frame, before the viewfinder is drawn. A pile that grows is shown four times a second: in between
   * `same` says that there is nothing new to draw, so that 20 minutes of 星轨 do not heat the phone for nothing.
   * @returns {HTMLCanvasElement|null} what to show in place of the camera's picture
   */
  frame(t, v) {
    const pile = this.pile(t, v), still = !!pile && !this.grab && (this.state === 'run' || this.state === 'saving');
    this.same = still && t !== this.shownAt && t - this.shownAt < SHOW_MS;
    if (still && !this.same) this.shownAt = t;
    return pile;
  }
  pile(t, v) {
    const s = this.scene, fresh = this.isNew(v), stack = this.stack;
    this.grab = false;
    if (this.state === 'saving') return stack.frames ? stack.canvas : null;
    if (!stack.ok) { // the phone took the graphics card away
      if (this.state === 'run' && s.way === 'lapse') this.finish();
      else if (this.running) { this.clock.stop(); this.mode('idle'); this.h.toast('手机内存不够，停下来了，再拍一次', 3200); }
      return null;
    }
    if (this.state === 'idle' || this.state === 'count') this.idle(t, v, fresh);
    if (this.state === 'idle') return s.night && stack.frames ? stack.canvas : null;
    const c = this.clock.update(t);
    if (c.phase === 'count') {
      this.show(c.left, 0);
      this.tip('手拿开，马上开始');
      return s.night && stack.frames ? stack.canvas : null;
    }
    if (c.began) { this.mode('run'); this.restack(); this.turn = this.h.turn(); this.t0 = t; navigator.vibrate?.(30); }
    const shake = readShake() ?? 0;
    if (fresh) { this.seen++; if (shake > MOVING) this.moved++; }
    if (c.stack && fresh && !(shake > BUMP)) stack.add(v, t);
    this.show(c.left, c.progress);
    this.tip(shake > MOVING ? '手机在晃，别碰它' : this.says(t), shake > MOVING);
    if (s.way === 'lapse') {
      if (c.shot && stack.frames) {
        const now = s.night && stack.level(); // the sky changes slowly, and so does its brightening: no flicker
        if (now) this.level = this.level ? { mid: this.level.mid * 0.85 + now.mid * 0.15, high: now.high } : now;
        stack.render(s.lift, this.level); this.grab = true;
        return stack.canvas;
      }
      if (c.over) this.finish();
      return s.night && this.shots.length && this.shown ? stack.canvas : null;
    }
    if (c.over) { this.finish(); return stack.canvas; }
    if (stack.frames && t - this.shownAt > SHOW_MS) { this.shownAt = t; this.shown = true; stack.render(s.lift, this.level); }
    return this.shown ? stack.canvas : null;
  }
  says(t) {
    const s = this.scene, n = this.shots.length;
    if (s.way === 'lapse') return Math.floor(t / TIP_MS) % 2 ? '再按一下，提前结束' : `已拍 ${n} 张，视频 ${(n / LAPSE_FPS).toFixed(1)} 秒`;
    return this.secs >= 60 && Math.floor(t / TIP_MS) % 2 ? '再按一下，提前结束' : '正在拍，别碰手机';
  }
  /** Before a shot: tips, and in the dark a brighter viewfinder and the scene's own metering. */
  idle(t, v, fresh) {
    const s = this.scene, dayInTheWay = s.night && this.power < 40 && this.level;
    const tips = dayInTheWay ? ['天还太亮，等天黑再拍', ...s.tips] : s.tips;
    this.tip(tips[Math.floor((t - this.tipFrom) / TIP_MS) % tips.length], false);
    if (!s.night || !fresh) return;
    this.stack.glance(v);
    if (t > this.meterAt) {
      this.meterAt = t + METER_MS;
      this.level = this.stack.level();
      const cam = this.h.cam, can = this.can();
      if (this.state === 'idle' && this.level && cam.control('shutter') && cam.control('iso')) {
        const next = nightStep(this.power, this.level, nightSplit(this.power, can).max);
        if (Math.abs(next / this.power - 1) > 0.05) { this.power = next; this.set(); this.stack.reset(); return; }
      }
    }
    this.stack.render(s.lift, this.level);
  }
  /** After the viewfinder was drawn: a picture of the 延时 is taken from it, filter and all. */
  drawn() {
    if (!this.grab) return;
    this.grab = false;
    const shots = this.shots, i = shots.length;
    shots.push(null);
    if (!i) this.thumb = canvasBlob(smallView(this.h.view(), this.turn), 'image/jpeg', 0.8);
    this.lapse = Promise.all([this.lapse, canvasBlob(this.h.view(), 'image/jpeg', 0.92).then((b) => { shots[i] = b; })]);
    this.shown = true;
    const s = this.scene; this.stack.reset({ trail: false, batch: 0, near: s.night ? 0.04 : 0.12 });
  }

  /** The time is up, or the shutter was pressed again: keep what there is. */
  finish() { return (this.ending ||= this.end().finally(() => { this.ending = null; })); }
  async end() {
    if (this.state !== 'run') return;
    this.clock.stop();
    this.mode('saving');
    const s = this.scene, stack = this.stack, secs = Math.min(this.secs, Math.round((performance.now() - this.t0) / 100) / 10), shaky = this.seen > 5 && this.moved / this.seen > 0.3;
    try {
      if (s.way === 'lapse') await this.film();
      else if (!stack.frames) this.h.toast('时间太短，没有保存');
      else {
        this.tip('正在保存…');
        if (s.way === 'trail') stack.flush();
        if (s.night) this.level = stack.level();
        stack.render(s.lift, this.level); await this.h.photo(stack.canvas, { turn: this.turn, secs });
      }
      navigator.vibrate?.([30, 60, 30]);
      if (shaky && s.way !== 'lapse') setTimeout(() => this.h.toast('刚才手机在晃，照片可能糊了。固定好再拍一张', 3600), 2300);
    } catch (e) { console.error(e); this.h.toast('没存成，再拍一次'); }
    this.shots = [];
    if (this.stack === stack) stack.reset();
    if (this.scene) { this.mode('idle'); this.tipFrom = performance.now(); this.show(this.secs, 0); this.h.fit(); } // (the browser may have been turned meanwhile)
  }
  /** The pictures become a video. */
  async film() {
    await this.lapse;
    const shots = this.shots.filter(Boolean);
    if (shots.length < MIN_LAPSE) { this.h.toast(`只拍了 ${shots.length} 张，连不成视频`, 3000); return; }
    if (document.hidden) await new Promise((ok) => document.addEventListener('visibilitychange', function f() { if (!document.hidden) { document.removeEventListener('visibilitychange', f); ok(); } }));
    let made = await this.roll(shots);
    if (!made.whole) { const again = await this.roll(shots); if (again.whole || (again.out?.seconds ?? 0) > (made.out?.seconds ?? 0)) made = again; } // the phone took its encoder away: once more from the start
    await this.h.video(made.out, this.thumb, made.whole ? '延时视频' : '录像中断了，延时视频只有前面一段，');
  }
  /** Play the pictures at 30 a second and record that: it takes as long as the video. @returns {Promise<{out:object|null, whole:boolean}>} */
  async roll(shots) {
    const first = await createImageBitmap(shots[0]), c = document.createElement('canvas');
    c.width = first.width; c.height = first.height;
    const g = c.getContext('2d');
    g.drawImage(first, 0, 0); first.close();
    const rec = new Recorder(), ahead = new Map(), get = (i) => { if (i < shots.length && !ahead.has(i)) ahead.set(i, createImageBitmap(shots[i])); return ahead.get(i); };
    // another app in front: the film waits as well
    const away = () => { if (document.hidden) rec.hold(); else rec.go(); }, until = async (secs) => { while (rec.seconds < secs && !rec.broken) await new Promise(requestAnimationFrame); };
    await rec.start(c, { audio: false, rate: this.h.rate() });
    if (rec.mime === 'video/mp4') rec.turn = this.turn; // held on its side: the video is shown upright
    document.addEventListener('visibilitychange', away);
    let i = 0;
    for (; i < shots.length && !rec.broken; i++) {
      for (let k = 0; k < 8; k++) get(i + k);
      let bmp = null;
      const wait = get(i).then((b) => { bmp = b; });
      await new Promise((ok) => setTimeout(ok, 0));
      if (!bmp) { rec.hold(); await wait; if (!document.hidden) rec.go(); } // a slow phone: the film waits, it does not skip
      await until(i / LAPSE_FPS);
      g.drawImage(bmp, 0, 0); bmp.close(); ahead.delete(i);
      this.tip(`正在合成视频 ${Math.round((100 * (i + 1)) / shots.length)}%，别离开`);
      this.show((shots.length - i) / LAPSE_FPS, (i + 1) / shots.length);
    }
    await until(shots.length / LAPSE_FPS);
    document.removeEventListener('visibilitychange', away);
    const whole = !rec.broken;
    for (const p of ahead.values()) p.then((b) => b.close()).catch(() => {});
    return { out: await rec.stop(), whole };
  }
  /** The camera is about to close: a countdown is called off, a run is ended and kept. */
  async cut() {
    if (this.state === 'count') this.press();
    else if (this.state === 'run') await this.finish();
    else if (this.ending) await this.ending;
  }
}

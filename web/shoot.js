// Taking photos: what the shutter does (one photo, 定时, 连拍 while it is held, 间隔拍摄), the light, the
// picture from the camera, and its way into the album. The shutter is free again as soon as the picture is
// there: the original goes into the album at once, the finished photo follows from the darkroom's worker
// (web/darkroom.js). A photo the app was closed on is finished the next time it starts.
import { driveOf, photoSet, Ticker, BURST_MAX, BURST_GAP, TIMERS, INTERVALS, LIGHTS, cutOf, shotTurn } from './core/drive.js';
import { exifDate, readExif, keptExif } from './core/exif.js';
import { addItem, getItem, listItems, patchItem } from './album.js';
import { LEAST } from './core/series.js';
import { hasTorch, setTorch, takeStill, stillFlash, tellsExposure } from './camera.js';
import { Darkroom, stampExif } from './darkroom.js';
import { cutOut, smallView } from './cutout.js';
import { picksRow } from './camset.js';
import { stamp, canvasBlob } from './files.js';
import { readHold } from './sensors.js';
import { click } from './speech.js';

const $ = (id) => document.getElementById(id);
const HOLD_MS = 420; // so long is the shutter held before it is 连拍
const LIT_MS = 450; // the light is on so long before the photo: the camera has to get used to it
const WAITING = 4; // originals on their way into the album at most, while more are taken by themselves
const TRIES = 2; // a photo that could not be finished is tried again so often when the app starts
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** What this phone calls itself, for the photo's data. */
let model = '';
(async () => {
  const ua = navigator.userAgent, named = /Android [\d.]+; ([^;)]+?)(?: Build\/|;|\))/.exec(ua)?.[1];
  model = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : named && named !== 'K' ? named : '';
  const told = await navigator.userAgentData?.getHighEntropyValues?.(['model']).catch(() => null);
  if (told?.model) model = told.model;
})().catch(() => {});

export class Shooter {
  /**
   * @param {{prefs:object, save:()=>void, toast:Function, camera:()=>object|null, live:()=>boolean, look:()=>{preset:string, shot:object|null},
   *   meta:()=>object, hands:()=>object, single:()=>boolean, out:(item:object)=>Promise<string>, fresh:(item?:object)=>void, done:(item:object)=>void, choose:(id:number)=>void}} h
   *   camera: {track, pro, front, mm, recording, scene, video, rect, digital} while one is open (scene: 一键场景 has it, and no light of ours); live: photos can be taken now; look: the filter in use
   *   and what 调色 made of it; meta: what else the album keeps of a shot; hands: the countdown (web/handsfree.js); single: one photo is wanted, whatever
   *   the shutter is set to; out: a finished photo goes to the phone's gallery or downloads → what to say; fresh: show it in the corner; done: a single
   *   photo is in the album (its original is; the colours follow); choose: 选片, for the 连拍 this photo is of
   */
  constructor(h) {
    this.h = h;
    this.drive = h.prefs.drive = driveOf(h.prefs.drive);
    this.photo = h.prefs.photo = photoSet(h.prefs.photo);
    this.room = new Darkroom();
    this.run = null; // {kind: 'burst' | 'every', tick, n, saved, left, meta}: photos taken one after another
    this.grabbing = false;
    this.unkept = 0; // originals that are not in the album yet
    this.jobs = []; this.job = null; // photos that wait to be finished (queue); the one being finished
    this.last = { name: '', n: 0 };
    this.misses = 0; this.missed = null; // full-size photos this camera did not deliver
    this.rows();
    this.hold();
    this.paint();
    $('cam-light').onclick = () => this.nextLight();
  }
  /** Something is on its way: not a moment to load a newer version of the app. */
  get busy() { return this.grabbing || !!this.run || this.unkept > 0 || this.jobs.length > 0 || !!this.job; }

  // ---------- 快门: 定时 and 间隔拍摄 ----------
  rows() {
    const of = this.drive, did = () => { this.h.save(); this.stop(); this.paint(); this.h.hands().paint(); };
    $('hands-drive').append(
      picksRow({ of, key: 'timer', name: '定时', note: '按下快门后，等几秒再拍', picks: TIMERS.map((s) => [s, s ? `${s} 秒` : '关']), did }),
      picksRow({ of, key: 'every', name: '间隔拍摄', note: '按一下快门开始，每隔几秒拍一张，再按一下结束', picks: INTERVALS.map((s) => [s, s ? `${s} 秒` : '关']), did }));
  }
  /** What the shutter button and the line over the picture say. */
  paint() {
    const { timer, every } = this.drive, run = this.run, cam = $('camera');
    cam.classList.toggle('running', run?.kind === 'every');
    cam.classList.toggle('bursting', run?.kind === 'burst');
    $('drive').textContent = run ? '' : every ? `每${every}秒` : timer ? `${timer}秒` : '';
    if (run) { this.told = true; $('rec-time').hidden = false; $('rec-time').textContent = run.kind === 'burst' ? `连拍 ${run.n}` : `已拍 ${run.n} 张`; } else if (this.told) { this.told = false; $('rec-time').hidden = true; }
  }

  // ---------- the shutter ----------
  hold() {
    const b = $('shutter');
    b.addEventListener('pointerdown', (e) => { if (!e.button) this.down(); });
    for (const n of ['pointerup', 'pointercancel', 'blur']) addEventListener(n, () => this.up());
    b.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  /** Held down (the button on the screen, or a key): 连拍 until it is let go. */
  down() {
    clearTimeout(this.wait);
    this.held = false; // the press that follows is the end of a 连拍, not a press
    this.wait = setTimeout(() => {
      if (!this.h.live() || this.run || this.grabbing || this.drive.timer || this.drive.every || this.h.hands().waiting || this.h.single()) return;
      this.held = true; this.start('burst', BURST_GAP, BURST_MAX);
    }, HOLD_MS);
  }
  up() { clearTimeout(this.wait); if (this.run?.kind === 'burst') this.stop(); }
  /** The shutter was pressed. */
  press() {
    if (this.held) { this.held = false; return; }
    const hands = this.h.hands();
    if (this.stop()) return; // 间隔拍摄 goes on until it is pressed again
    if (hands.timing) { hands.cancel(); this.h.toast('已取消', 900); return; }
    // (while a clap or a hand sign counts down, the finger is quicker: at once)
    if (this.drive.timer && !hands.waiting) hands.start(this.drive.timer, true); else this.go();
  }
  /** One photo, or the first of 间隔拍摄. */
  go() { if (this.run) return; if (this.drive.every && !this.h.single()) this.start('every', this.drive.every * 1000); else this.shoot(); }

  /** One photo after another: `step` ms apart, at most `most`. */
  start(kind, step, most) {
    this.run = { kind, tick: new Ticker(step, performance.now(), most), n: 0, saved: 0, left: 0, meta: this.h.meta() };
    navigator.vibrate?.(15);
    this.paint();
    this.frame(performance.now());
  }
  /** End 连拍 or 间隔拍摄. @returns {boolean} whether there was one */
  stop() {
    const run = this.run;
    if (!run) return false;
    this.run = null;
    this.paint();
    if (run.kind === 'every') this.h.toast(`间隔拍摄结束，共 ${run.n} 张`);
    else if (run.n > 1) this.h.toast(`连拍 ${run.n} 张，正在处理…`, 60000);
    this.whole(run);
    this.work();
    return true;
  }
  /** Every frame of the camera. */
  frame(now) {
    const run = this.run;
    if (!run) return;
    if (!this.h.live()) { this.stop(); return; }
    if (!this.grabbing && this.unkept < WAITING && this.seeing() && run.tick.due(now)) this.shoot(run);
    if (run.tick.done) this.stop();
  }
  /** The camera, once there is a picture. */
  seeing() { const cam = this.h.camera(), v = cam?.video; return v && v.readyState >= 2 && v.videoWidth ? cam : null; }

  // ---------- the light ----------
  /** 闪光灯: what the camera in use can do. A selfie is lit by the screen. */
  lights() { const cam = this.h.camera(); return !cam || cam.scene ? [] : cam.front ? ['off', 'flash'] : hasTorch(cam.track) ? ['off', 'flash', 'torch'] : []; }
  get light() { return this.lights().includes(this.photo.light) ? this.photo.light : 'off'; }
  nextLight() {
    const all = this.lights(), next = all[(all.indexOf(this.light) + 1) % all.length];
    if (!next) return;
    this.photo.light = next; this.h.save();
    this.h.toast(this.lightName(next), 1200);
    this.lamp();
  }
  lightName(light) { return this.h.camera()?.front ? `自拍补光 ${light === 'off' ? '关' : '开'}` : `闪光灯 ${LIGHTS[light]}`; }
  /** The button, and the lamp when it stays on: 常亮, or 闪光 while a video is recorded. Whenever a camera opens or something of this changes. */
  lamp() {
    const cam = this.h.camera(), all = this.lights(), light = this.light, b = $('cam-light');
    b.hidden = all.length < 2;
    b.classList.toggle('on', light !== 'off'); b.classList.toggle('steady', light === 'torch');
    b.setAttribute('aria-label', this.lightName(light));
    $('camera').classList.toggle('lit', !!cam?.front && !!cam.recording && light === 'flash');
    if (!cam || cam.front || !hasTorch(cam.track)) return;
    const on = light === 'torch' || (light === 'flash' && !!cam.recording);
    if (!!cam.track.__lit === on) return;
    cam.track.__lit = on;
    setTorch(cam.track, on);
  }
  /** 闪光 for one photo: the camera's own flash when the photo is taken at full size, else its lamp; the screen for a selfie. @returns {Promise<{still?:boolean, off:()=>void}|null>} */
  async flash(cam, full) {
    if (this.light !== 'flash') return null;
    const off = cam.front ? () => $('camera').classList.remove('lit') : () => setTorch(cam.track, false);
    if (cam.front) $('camera').classList.add('lit');
    else if (full && await stillFlash(cam.track)) return { still: true, off() {} };
    else await setTorch(cam.track, true);
    await wait(LIT_MS);
    return { off };
  }

  // ---------- one photo ----------
  /** Take one. @param {object|null} run the series it belongs to */
  async shoot(run = null) {
    const cam = this.grabbing ? null : this.seeing();
    if (!cam) return;
    this.grabbing = true;
    this.h.hands().taken();
    if (run) { run.n++; run.left++; this.paint(); }
    const burst = run?.kind === 'burst', full = this.photo.full && !burst && this.missed !== cam.track;
    let shot = null, light = null;
    try {
      if (!burst) light = await this.flash(cam, full);
      if (!full) this.wink(burst && run.n > 1);
      shot = this.grab(cam, run, !!light && !cam.front);
      if (full) {
        $('camera').classList.add('taking');
        shot.still = await takeStill(cam.track, { flash: !!light?.still });
        this.wink(); // from now on the phone may move
        if (shot.still) this.misses = 0; else if (++this.misses > 1) { this.missed = cam.track; this.misses = 0; shot.note = '这台相机没给出全分辨率照片，改用取景画面的大小'; }
      }
    } catch (e) { console.error(e); this.h.toast('没拍成，再按一次'); }
    light?.off();
    $('camera').classList.remove('taking');
    this.grabbing = false;
    if (shot) await this.keep(shot, run); else this.less(run);
  }
  /**
   * A photo put together out of many frames (web/scenes.js), in place of the camera's picture.
   * @param {object} cam the camera as `camera` tells it, with {pile: the canvas, turn: how the phone was held when it began, secs: how long it took}
   * @returns {Promise<void>} once the original is in the album
   */
  async pile(cam) { this.wink(); await this.keep(this.grab(cam, null, false), null); }
  /** The sound and the flicker of a shutter. */
  wink(quiet = false) {
    click();
    if (quiet) return;
    const f = $('flash'); f.classList.add('on'); setTimeout(() => f.classList.remove('on'), 60);
  }
  /** What is in the viewfinder now, as the photo it becomes, with all that is known about it. */
  grab(cam, run, flash) {
    const v = cam.pile || cam.video, w = v.videoWidth || v.width, h = v.videoHeight || v.height;
    const now = new Date(), { preset, shot } = this.h.look(); // as they are now, whatever is touched while the photo is being made
    const mirror = cam.front && this.photo.mirror, turn = cam.turn ?? shotTurn(readHold()?.turn || 0, cam.front, mirror);
    const canvas = cutOut(document.createElement('canvas'), v, cutOf(cam.rect, w, h, { digital: cam.digital, turn, mirror }));
    const small = smallView($('view'), turn); // with the filter on it, until the photo is finished
    const name = `paidao-${stamp()}`;
    this.last = { name, n: this.last.name === name ? this.last.n + 1 : 1 }; // several in one second
    return {
      canvas, small,
      want: { rect: { ...cam.rect }, live: w / h, digital: cam.digital, turn, mirror, least: { w, h } },
      item: {
        type: 'photo', created: now.getTime(), preset, ...(shot ? { shot } : {}), mime: 'image/jpeg', name: `${name}${this.last.n > 1 ? `-${this.last.n}` : ''}.jpg`,
        ...(run ? run.meta : this.h.meta()), exif: keptExif({ ...exifDate(now), model, ...this.exposure(cam), ...(cam.secs ? { exposureTime: cam.secs } : {}), focalLength35: cam.mm, ...(flash ? { flash } : {}) }),
      },
    };
  }
  /** What the camera used for this picture. A browser only knows for certain what was set by hand; the app's own camera says it all the time. */
  exposure(cam) {
    let s = {};
    try { s = cam.pro?.getSettings?.() || {}; } catch { /* closed meanwhile */ }
    if (!tellsExposure(cam.track) && (!s.exposureMode || s.exposureMode === 'continuous')) return {};
    return { exposureTime: s.exposureTime > 0 ? s.exposureTime / 1e4 : null, iso: s.iso, fNumber: s.aperture, focalLength: s.focalLength };
  }

  /** The original into the album; the finished photo follows (work). */
  async keep({ canvas, small, still, want, item, note }, run) {
    this.unkept++;
    let cut = null;
    try {
      if (still) {
        try {
          cut = await this.room.cut({ still, ...want });
          Object.assign(item.exif, keptExif({ ...readExif(new Uint8Array(await still.slice(0, 256 * 1024).arrayBuffer())), date: item.exif.date, offset: item.exif.offset }));
        } catch (e) { console.warn('the full-size photo is of no use here', e); }
      }
      cut ||= await this.room.cut(canvas);
      // stale: the finished JPEG is still to be made (the editor's word for it too); until then the original stands in for it
      Object.assign(item, { raw: cut.raw, blob: cut.raw, thumb: await canvasBlob(small, 'image/jpeg', 0.8), w: cut.w, h: cut.h, stale: true });
      item.id = await addItem(item);
      this.h.fresh(item);
      this.queue(item, { run, no: cut.no, note });
      if (!run) this.h.done(item);
    } catch (e) {
      console.error(e);
      if (run && this.run === run) this.stop();
      this.h.toast('保存失败：手机空间可能不够了');
      this.less(run);
    }
    this.unkept--;
  }

  // ---------- finishing ----------
  /** @param {{run?:object|null, no?:number, note?:string, asked?:boolean, old?:boolean}} o no: of its cut in the darkroom; note: what to say about it when it is saved; asked: somebody waits for it; old: from the last time the app ran */
  queue(item, o) {
    const job = { item, run: null, ...o };
    job.over = new Promise((ok) => { job.ok = ok; });
    this.jobs.push(job);
    this.work();
    return job;
  }
  /** Finish what waits, one after another: first what somebody wants to see. While 连拍 goes on its photos wait: first all pictures, then the work. */
  async work() {
    if (this.job) return;
    for (;;) {
      let at = this.jobs.findIndex((j) => j.asked);
      if (at < 0) at = this.jobs.findIndex((j) => j.run?.kind !== 'burst' || j.run !== this.run);
      if (at < 0) return;
      const job = this.job = this.jobs.splice(at, 1)[0], { item, run, old } = job, alone = !old && (!run || (run.kind === 'burst' && run.n === 1));
      try {
        if (await this.finish(item, job.no)) {
          const said = await this.h.out(item);
          if (run) { run.saved++; run.id = item.id; }
          if (alone) this.h.toast(job.note || said, job.note ? 3600 : 2200);
        }
      } catch (e) { console.error(e); if (!old) this.h.toast('保存失败：手机空间可能不够了'); }
      this.job = null;
      job.ok();
      this.less(run);
      if (old && !this.jobs.length) this.h.fresh();
    }
  }
  /** One photo of a series less to wait for. After the last one of a 连拍: say that all of them are there. */
  less(run) { if (run) { run.left--; this.whole(run); } }
  whole(run) { if (run.kind === 'burst' && this.run !== run && !run.left && run.saved > 1) this.h.toast(`连拍 ${run.saved} 张，都存好了`, 6000, run.saved >= LEAST ? ['去挑', () => this.h.choose(run.id)] : null); }

  /** Make the finished JPEG and put it with the original. @returns {Promise<boolean>} false: the photo was deleted meanwhile */
  async finish(item, no) {
    const made = await this.room.finish(item, no);
    item.blob = await stampExif(made.blob, item); item.thumb = made.thumb;
    delete item.stale; delete item.tries;
    return !!await patchItem(item.id, (it) => { if (it.stale && !it.edit) { it.blob = item.blob; it.thumb = item.thumb; delete it.stale; delete it.tries; } }); // unless the editor has made one of its own
  }
  /** Resolves when the originals of all photos taken so far are in the album. */
  async kept() { while (this.grabbing || this.unkept) await wait(30); }
  /** A photo that is to be looked at: when it still waits it is finished now, before all others. @returns {Promise<object>} the album's item as it is then */
  async ready(item) {
    if (item.type !== 'photo' || !item.stale || item.edit || !item.raw) return item;
    const job = this.waits(item.id) || this.queue(item, { asked: true, old: true });
    job.asked = true;
    let told = false;
    const slow = setTimeout(() => { told = true; this.h.toast('正在处理这张照片…', 60000); }, 250);
    await job.over;
    clearTimeout(slow); if (told) this.h.toast('');
    return (await getItem(item.id)) || item;
  }
  waits(id) { return [this.job, ...this.jobs].find((j) => j?.item.id === id); }
  /** Photos the app was closed on before they were finished. */
  async catchUp() {
    for (const item of await listItems()) {
      if (item.type !== 'photo' || !item.stale || item.edit || !item.raw || item.tries >= TRIES || this.waits(item.id)) continue;
      await patchItem(item.id, (it) => { it.tries = (it.tries || 0) + 1; }); // one that brings the app down is not tried for ever
      this.queue(item, { old: true });
    }
  }
}

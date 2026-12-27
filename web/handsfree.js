// 快门: take a photo by a sound, a hand sign, a smile, or by itself when everyone looks at the
// camera; the countdown (定时 too); and which shutter sound to make.
// The deciding is core/handsfree.js; this file has the microphone, the two models, the countdown
// and the sheet with the switches. Sound and pictures are looked at on the phone, moment by
// moment: nothing is recorded, kept or sent.
import { SoundTrigger, GestureHold, FaceAuto, GESTURES, FACE_ZONES, tooClose, loudness, readFace } from './core/index.js';
import { createFaceWatcher, createHandWatcher } from './detector.js';
import { makingSound, tick, click, setShutter } from './speech.js';
import { SHUTTERS, SILENT } from './shutter.js';

const $ = (id) => document.getElementById(id);
const LOOK = { gesture: 640, face: 480 }; // long side of the small picture each model gets
const EVERY = { gesture: 170, face: 130 }; // ms between two looks
const SAY = {
  sound: '声音拍照已打开：拍一下手，或大声喊一声',
  gesture: '手势拍照已打开：张开手掌或比耶',
  smile: '笑容拍照已打开：看着镜头笑一下',
  auto: '自动拍照已打开：看着镜头别动，笑一下拍得更快',
};

export class HandsFree {
  /**
   * @param {{prefs:object, save:()=>void, toast:(t:string, ms?:number)=>void, shoot:()=>void,
   *   live:()=>boolean, busy:()=>boolean, posing:()=>boolean, drive:()=>boolean}} h
   *   live: the camera is on, for photos; busy: a photo is being taken; posing: the pose coach has its own automatic shutter;
   *   drive: 定时 or 间隔拍摄 is on (web/shoot.js)
   */
  constructor(h) {
    this.h = h;
    this.on = h.prefs.hands = { sound: false, gesture: false, smile: false, auto: false, ...h.prefs.hands };
    this.models = {}; // gesture / face: {watcher} once loaded, {loading:true} before
    this.next = { gesture: 0, face: 0 };
    this.zone = 0;
    this.ear = new SoundTrigger(); this.hand = new GestureHold(); this.face = new FaceAuto();
    this.faces = [];
    this.small = document.createElement('canvas');
    this.pen = this.small.getContext('2d');
    this.count = null;
    this.boxes = [...document.querySelectorAll('[data-hands]')];
    for (const b of this.boxes) b.onchange = () => this.toggle(b.dataset.hands, b.checked);
    $('cam-hands').onclick = () => this.open();
    $('hands-close').onclick = () => this.close();
    $('hands').addEventListener('click', (e) => { if (e.target === $('hands')) this.close(); });
    this.sounds();
    this.paint();
  }

  // ---------- the sheet ----------
  open() { this.cancel(); this.note(''); this.paint(); $('hands').hidden = false; }
  /** @returns {boolean} whether it was open */
  close() { const was = !$('hands').hidden; $('hands').hidden = true; this.paint(); return was; }
  note(text) { $('hands-note').textContent = text; $('hands-note').hidden = !text; }
  tell(text) { if ($('hands').hidden) this.h.toast(text, 3200); else this.note(text); }
  paint() {
    const posing = this.h.posing();
    for (const b of this.boxes) b.checked = b.dataset.hands === 'auto' && posing ? this.h.prefs.auto : this.on[b.dataset.hands];
    $('hands-auto').textContent = posing ? '姿势摆对了，站稳就拍' : '人看着镜头站稳就拍，笑一下拍得更快';
    $('cam-hands').classList.toggle('on', this.boxes.some((b) => b.checked) || this.h.drive());
  }
  toggle(what, on) {
    if (what === 'auto' && this.h.posing()) { this.h.prefs.auto = on; this.note(on ? '姿势摆对了会自动拍' : ''); }
    else {
      this.on[what] = on;
      if (on) this.note(SAY[what]); else { this.note(''); this.drop(what); }
    }
    this.h.save();
    this.paint();
  }

  /** 快门声: a tap chooses it and plays it. */
  sounds() {
    const box = $('hands-sounds'), prefs = this.h.prefs;
    if (prefs.shutter !== SILENT && !SHUTTERS[prefs.shutter]) prefs.shutter = Object.keys(SHUTTERS)[0];
    setShutter(prefs.shutter);
    for (const [id, name] of [...Object.entries(SHUTTERS).map(([k, v]) => [k, v.name]), [SILENT, '静音']]) {
      const b = document.createElement('button');
      b.textContent = name; b.dataset.shutter = id;
      b.setAttribute('role', 'radio');
      b.onclick = () => { prefs.shutter = id; this.h.save(); setShutter(id); mark(); click(); this.note(id === SILENT ? '静音拍：快门和倒数都不出声' : ''); };
      box.append(b);
    }
    const mark = () => { for (const b of box.children) { const on = b.dataset.shutter === prefs.shutter; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); } };
    mark();
  }

  // ---------- every frame of the camera ----------
  /** @param {HTMLVideoElement} v @param {{x:number,y:number,w:number,h:number}} rect the part of it that is the picture (0..1) */
  frame(v, rect) {
    if (!this.h.live()) { if (this.running) this.stop(); return; }
    if (!this.running) { this.running = true; this.paint(); }
    const now = performance.now(), posing = this.h.posing();
    if (posing !== this.wasPosing) { this.wasPosing = posing; this.paint(); }
    if (this.count) this.countdown(now);
    if (this.on.sound && !this.mic) this.listen();
    if (v.readyState < 2) return;
    const ready = !this.count && !this.h.busy() && $('hands').hidden;
    // one model a frame at most, so the viewfinder stays smooth
    if (this.on.gesture && now >= this.next.gesture) {
      const w = this.model('gesture');
      if (w) {
        this.next.gesture = now + EVERY.gesture;
        const up = w.read(this.look(v, rect, LOOK.gesture), this.stampFor('gesture', now)).length > 0;
        if (this.hand.update(up, now) && ready) this.start(3);
        return;
      }
    }
    const auto = this.on.auto && !posing;
    if ((auto || this.on.smile) && now >= this.next.face) {
      const w = this.model('face');
      if (w) {
        this.next.face = now + EVERY.face;
        const z = FACE_ZONES[this.zone], shape = (rect.w * v.videoWidth) / (rect.h * v.videoHeight);
        const part = { x: rect.x + z.x * rect.w, y: rect.y + z.y * rect.h, w: z.w * rect.w, h: z.h * rect.h };
        const found = w.read(this.look(v, part, LOOK.face), this.stampFor('face', now));
        if (this.zone && found.some((f) => tooClose(f.points))) { this.zone = 0; this.next.face = now; return; }
        this.faces = found.map((f) => readFace(f.points.map((p) => ({ x: z.x + p.x * z.w, y: z.y + p.y * z.h })), f.shapes, shape));
        if (!found.length) this.zone = (this.zone + 1) % FACE_ZONES.length;
        if (ready && this.face.update(this.faces, now, !auto)) this.h.shoot();
      }
    }
  }
  /** The picture as it will be taken (cropped and zoomed), small. */
  look(v, r, long) {
    const w = r.w * v.videoWidth, h = r.h * v.videoHeight, k = Math.min(1, long / Math.max(w, h));
    const c = this.small, cw = Math.round(w * k), ch = Math.round(h * k);
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
    this.pen.drawImage(v, r.x * v.videoWidth, r.y * v.videoHeight, w, h, 0, 0, cw, ch);
    return c;
  }
  /** Each model wants its times to go up by at least 1. */
  stampFor(what, now) { const m = this.models[what]; m.t = Math.max(Math.round(now), (m.t ?? 0) + 1); return m.t; }

  /** The model behind a switch: null while it is loading or when it cannot be loaded. */
  model(what) {
    const m = this.models[what];
    if (m) return m.watcher || null;
    const slot = this.models[what] = { loading: true };
    const say = () => this.tell(SAY[what === 'gesture' ? what : this.on.smile ? 'smile' : 'auto']);
    this.tell('第一次使用要加载识别模型，稍等几秒…');
    (what === 'gesture' ? createHandWatcher(GESTURES) : createFaceWatcher()).then((watcher) => {
      if (this.models[what] !== slot) { watcher.close(); return; } // switched off meanwhile
      this.models[what] = { watcher };
      say();
    }, (e) => {
      console.error(e);
      if (this.models[what] !== slot) return;
      delete this.models[what]; // switched on again: another try
      for (const k of what === 'face' ? ['smile', 'auto'] : [what]) this.on[k] = false;
      this.h.save(); this.paint();
      this.tell('识别模型加载失败，连上网再打开一次');
    });
    return null;
  }
  drop(what) {
    if (what === 'sound') this.unlisten();
    else {
      const m = what === 'gesture' ? what : 'face';
      if (m === 'gesture' || (!this.on.smile && !this.on.auto)) { this.models[m]?.watcher?.close(); delete this.models[m]; }
    }
    this.hand.reset(); this.face.reset();
  }

  // ---------- sound ----------
  async listen() {
    const mic = this.mic = { stream: null };
    try {
      // as the room really sounds: the clean-up meant for phone calls removes claps
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      if (this.mic !== mic) { for (const t of stream.getTracks()) t.stop(); return; }
      mic.stream = stream;
      const ctx = mic.ctx = new (window.AudioContext || window.webkitAudioContext)();
      const ear = ctx.createAnalyser();
      ear.fftSize = 2048;
      (mic.source = ctx.createMediaStreamSource(stream)).connect(ear);
      const buf = new Float32Array(ear.fftSize);
      this.ear.reset();
      mic.timer = setInterval(() => {
        if (ctx.state !== 'running') { ctx.resume().catch(() => {}); return; }
        ear.getFloatTimeDomainData(buf);
        const heard = this.ear.update(loudness(buf), performance.now(), makingSound());
        if (heard && !this.count && !this.h.busy() && $('hands').hidden) this.start(2);
      }, 35);
    } catch (e) {
      console.error(e);
      if (this.mic !== mic) return;
      this.unlisten();
      this.on.sound = false; this.h.save(); this.paint();
      this.tell('用不了麦克风，声音拍照没有打开。请允许使用麦克风后再试');
    }
  }
  unlisten() {
    const mic = this.mic;
    this.mic = null;
    if (!mic) return;
    clearInterval(mic.timer);
    for (const t of mic.stream?.getTracks() || []) t.stop();
    mic.ctx?.close().catch(() => {});
  }

  // ---------- countdown ----------
  get waiting() { return !!this.count; }
  /** Is it the countdown of 定时? Pressing the shutter again calls that off. */
  get timing() { return !!this.count?.timer; }
  start(secs, timer = false) { this.count = { end: performance.now() + secs * 1000, shown: null, timer }; navigator.vibrate?.(20); }
  countdown(now) {
    const left = Math.ceil((this.count.end - now) / 1000);
    if (left <= 0) { this.cancel(); this.h.shoot(); return; }
    if (left === this.count.shown) return;
    this.count.shown = left;
    $('count').textContent = left; $('count').hidden = false;
    tick();
  }
  cancel() { this.count = null; $('count').hidden = true; }

  /** A photo is being taken, whoever asked for it. */
  taken() { this.cancel(); this.face.taken(this.faces, performance.now()); }
  /** The camera closes, or goes to video: let go of the microphone; the models stay for the next time. */
  stop() {
    this.running = false;
    this.cancel(); this.unlisten();
    this.hand.reset(); this.face.reset(); this.faces = []; this.zone = 0;
  }
}

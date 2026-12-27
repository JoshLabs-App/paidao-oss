// 视频修图 in the editor (rules: core/lrvideo.js). The clip plays in a <video> that is never on
// the page: it is the editor's picture, and every frame goes through the same drawing as a photo
// (web/editor-view.js), so presets and sliders show while it plays. Under the picture sits one
// row: play / pause, the timeline, the time. With 剪辑 open the timeline gets a handle at each
// end of the part that is kept. Exporting plays that part once, at its own speed, and records
// the picture with the clip's sound.
import { el, icon } from './editor-panels.js';
import { Recorder, videoSupported } from './recorder.js';
import { trimRange, moveTrim, timeText, recordedSeconds } from './core/lrvideo.js';
import { withTrim } from './core/lredit.js';

const GRAB = 22; // px: how close to a handle a touch takes it
const AHEAD = 0.12; // s: how far the recorder may run ahead of the clip while exporting, before it waits
const STUCK = 20000; // ms without the clip moving on: the export gives up (a phone that is busy takes 10 s and more to go on)
const GAP = 0.12; // s of the clip between two pictures that were shown: more than this is a picture that stood still
const ROUGH = 0.25; // this share of an export standing still: the app says so
/** The first of these events, or nothing after `ms`. */
const once = (target, names, ms = 8000) => new Promise((ok) => {
  const done = (e) => { clearTimeout(timer); for (const n of names) target.removeEventListener(n, done); ok(e?.type || ''); };
  const timer = setTimeout(done, ms);
  for (const n of names) target.addEventListener(n, done);
});

export class VideoTool {
  /** @param ctx the editor's {edit, set(edit, {label, done})}; hooks {toast} */
  constructor(view, ctx, hooks) {
    this.view = view; this.ctx = ctx; this.hooks = hooks;
    this.video = null; this.duration = 0; this.trimming = false; this.job = null; this.drag = null; this.audio = null;
    this.raf = 0; this.heard = false; this.playedAt = 0; this.pending = null; this.lastWhy = '';
    this.playBtn = el('button', { class: 'glyph', 'aria-label': '播放', onclick: () => this.toggle() }, icon('play'));
    this.kept = el('i', { class: 'ed-vkept' });
    this.head = el('i', { class: 'ed-vhead' });
    this.ends = { from: el('i', { class: 'ed-vend from' }), to: el('i', { class: 'ed-vend to' }) };
    // the line is what the times are measured on; the track around it is what a finger can touch (a little past both ends)
    this.line = el('div', { class: 'ed-vline' }, el('i', { class: 'ed-vrail' }), this.kept, this.ends.from, this.ends.to, this.head);
    this.track = el('div', { class: 'ed-vtrack', role: 'slider', tabindex: '0', 'aria-label': '播放位置', 'aria-valuemin': '0' }, this.line);
    this.time = el('span', { class: 'ed-vtime' });
    this.bar = el('div', { class: 'ed-vbar', hidden: true }, this.playBtn, this.track, this.time);
    this.track.addEventListener('pointerdown', (e) => this.down(e));
    this.track.addEventListener('pointermove', (e) => this.move(e));
    for (const n of ['pointerup', 'pointercancel']) this.track.addEventListener(n, (e) => this.up(e));
    this.track.addEventListener('keydown', (e) => {
      if (!/^Arrow(Left|Right)$/.test(e.key) || !this.video || this.job) return;
      e.preventDefault(); e.stopPropagation(); // not the next photo
      this.seek(this.video.currentTime + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 1 : 0.1));
    });
    this.loop = this.loop.bind(this);
    this.panel = this.buildPanel();
  }

  // ---------- the clip ----------
  /** Read a video item's recording. @returns the <video> (with .width / .height, at the start of the kept part), or null */
  async load(item) {
    this.close();
    const v = this.video = document.createElement('video'), url = URL.createObjectURL(item.raw || item.blob);
    const mine = () => this.video === v, drop = () => { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); if (mine()) this.video = null; return null; };
    v.playsInline = true; v.setAttribute('playsinline', ''); v.preload = 'auto';
    v.src = url;
    if ((await once(v, ['loadedmetadata', 'error'])) !== 'loadedmetadata' || !mine() || !v.videoWidth) return drop();
    // a clip recorded in the browser often does not say how long it is until its end has been looked at
    if (!Number.isFinite(v.duration)) { v.currentTime = 1e7; await once(v, ['seeked', 'durationchange', 'error'], 4000); }
    if (!mine()) return drop();
    this.duration = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : (v.currentTime > 0.2 ? v.currentTime : recordedSeconds(item));
    if (!(this.duration > 0)) return drop();
    v.width = v.videoWidth; v.height = v.videoHeight; // what a picture has, for the editor's drawing
    const [from] = trimRange(item.edit, this.duration);
    await this.still(from);
    if (v.readyState < 2) await once(v, ['loadeddata', 'canplay', 'error'], 4000);
    if (!mine() || v.readyState < 2) return drop();
    this.url = url;
    v.addEventListener('play', () => { this.heard = false; this.playedAt = performance.now(); this.showPlaying(); if (!this.raf) this.raf = requestAnimationFrame(this.loop); });
    v.addEventListener('pause', () => { this.showPlaying(); this.place(); this.view.frame(false); });
    v.addEventListener('seeked', () => {
      if (this.pending != null) { const t = this.pending; this.pending = null; if (Math.abs(t - v.currentTime) > 0.02) v.currentTime = t; }
      this.view.frame(!v.paused); this.place();
    });
    v.addEventListener('ended', () => { if (!this.job) this.play(); });
    if (v.requestVideoFrameCallback) {
      const next = (now, about) => { if (!mine()) return; this.heard = true; this.job?.shown(about?.mediaTime ?? v.currentTime); this.view.frame(!v.paused); v.requestVideoFrameCallback(next); };
      v.requestVideoFrameCallback(next);
    }
    this.bar.hidden = false;
    this.showPlaying(); this.place();
    return v;
  }
  close() {
    const v = this.video;
    this.cancel();
    cancelAnimationFrame(this.raf); this.raf = 0;
    this.video = null; this.drag = null; this.pending = null; this.bar.hidden = true;
    if (this.audio) { this.audio.ac.close().catch(() => {}); this.audio = null; }
    if (!v) return;
    v.pause(); v.removeAttribute('src'); v.load();
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = '';
  }
  range() { return trimRange(this.ctx.edit, this.duration); }
  get playing() { return !!this.video && !this.video.paused; }

  // ---------- playing ----------
  toggle() { if (this.job) return; if (this.playing) this.pause(); else this.play(); }
  /** Play the kept part, round and round. */
  play() {
    const v = this.video;
    if (!v || this.job) return;
    const [from, to] = this.range();
    if (v.currentTime < from - 0.05 || v.currentTime > to - 0.08 || v.ended) v.currentTime = from;
    v.play().catch(() => {});
  }
  pause() { this.video?.pause(); }
  /** Go to a time (calls while the last one is still being looked up are merged). */
  seek(t) {
    const v = this.video;
    if (!v) return;
    t = Math.min(Math.max(t, 0), this.duration);
    if (v.seeking) this.pending = t; else v.currentTime = t;
    this.place(t);
  }
  /** Stand still on one frame, and wait until it is there. */
  async still(t) {
    const v = this.video;
    if (!v) return;
    v.pause(); this.pending = null;
    if (Math.abs(v.currentTime - t) < 0.005 && !v.seeking && v.readyState >= 2) return;
    const there = once(v, ['seeked', 'error'], 4000);
    v.currentTime = t;
    await there;
  }
  loop() {
    const v = this.video;
    this.raf = 0;
    if (!v) return;
    this.place();
    if (v.paused) return;
    if (!this.job && v.currentTime >= this.range()[1]) v.currentTime = this.range()[0];
    // Browsers that do not say when a new frame is there: every screen frame is drawn. Only those: a
    // browser that has said so once since the clip started is trusted, also when it then says nothing
    // for a while. That silence is a phone that cannot keep up, and drawing the same frame again and
    // again (and, while exporting, recording it again and again) made it fall behind for good.
    if (!v.requestVideoFrameCallback || (!this.heard && performance.now() - this.playedAt > 250)) { this.job?.shown(v.currentTime); this.view.frame(true); }
    this.raf = requestAnimationFrame(this.loop);
  }
  /** The edit changed (撤销, a preset, the handles): the row follows, and the picture stays inside the kept part. */
  sync() {
    const v = this.video;
    if (!v) return;
    const [from, to] = this.range();
    if (!this.drag && !this.trimming && !v.seeking && (v.currentTime < from - 0.05 || v.currentTime > to + 0.05)) this.seek(from);
    this.place();
  }

  // ---------- the row under the picture ----------
  showPlaying() {
    const on = this.playing;
    this.playBtn.replaceChildren(icon(on ? 'pause' : 'play'));
    this.playBtn.setAttribute('aria-label', on ? '暂停' : '播放');
  }
  place(at = null) {
    const v = this.video;
    if (!v || !this.duration) return;
    const d = this.duration, [from, to] = this.range(), t = at ?? (v.seeking && this.pending != null ? this.pending : v.currentTime), pc = (x) => `${Math.min(Math.max(x / d, 0), 1) * 100}%`;
    this.kept.style.left = pc(from); this.kept.style.width = pc(to - from);
    this.ends.from.style.left = pc(from); this.ends.to.style.left = pc(to);
    this.head.style.left = pc(t);
    // while cutting: where in the recording; otherwise: where in the part that is kept
    const text = this.trimming ? `${timeText(t, true)} / ${timeText(d, true)}` : `${timeText(Math.min(Math.max(t - from, 0), to - from))} / ${timeText(to - from)}`;
    if (this.time.textContent !== text) this.time.textContent = text;
    this.track.setAttribute('aria-valuemax', d.toFixed(1)); this.track.setAttribute('aria-valuenow', t.toFixed(1)); this.track.setAttribute('aria-valuetext', text);
  }
  /** 剪辑 opened or closed: the handles at both ends of the kept part come and go. */
  setTrim(on) {
    this.trimming = !!on;
    this.track.classList.toggle('trim', this.trimming);
    this.sync();
  }
  timeAt(e) { const r = this.line.getBoundingClientRect(); return Math.min(Math.max((e.clientX - r.left) / Math.max(1, r.width), 0), 1) * this.duration; }
  down(e) {
    if (!this.video || this.job || this.drag) return;
    const r = this.line.getBoundingClientRect(), [from, to] = this.range(), px = (t) => r.left + t / this.duration * r.width;
    let end = null;
    if (this.trimming) {
      const dFrom = Math.abs(e.clientX - px(from)), dTo = Math.abs(e.clientX - px(to));
      if (Math.min(dFrom, dTo) <= GRAB) end = dFrom < dTo || (dFrom === dTo && e.clientX < px(from)) ? 'from' : 'to';
    }
    this.drag = { id: e.pointerId, end, was: this.playing, moved: false };
    this.track.setPointerCapture?.(e.pointerId);
    this.pause();
    e.preventDefault();
    if (!end) this.seek(this.clampView(this.timeAt(e)));
    else this.track.classList.add(`drag-${end}`);
  }
  /** Outside 剪辑 the picture only goes where the kept part is. */
  clampView(t) { const [from, to] = this.range(); return this.trimming ? t : Math.min(Math.max(t, from), to); }
  move(e) {
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    if (!d.end) return this.seek(this.clampView(this.timeAt(e)));
    d.moved = true;
    const edit = moveTrim(this.ctx.edit, this.duration, d.end, this.timeAt(e));
    this.ctx.set(edit, { label: '剪辑', done: false });
    this.seek(trimRange(edit, this.duration)[d.end === 'from' ? 0 : 1]); // the frame the clip now starts or ends with
  }
  up(e) {
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    this.drag = null;
    this.track.classList.remove('drag-from', 'drag-to');
    if (d.end && d.moved) this.ctx.set(this.ctx.edit, { label: d.end === 'from' ? '剪辑：开头' : '剪辑：结尾', done: true });
    if (d.was && !d.end) this.play();
  }

  // ---------- 剪辑 ----------
  buildPanel() {
    const setEnd = (end, label) => () => {
      const v = this.video;
      if (!v) return;
      const edit = moveTrim(this.ctx.edit, this.duration, end, v.currentTime);
      this.pause();
      this.ctx.set(edit, { label, done: true });
    };
    const from = el('button', { onclick: setEnd('from', '剪辑：开头') }, '设为开头'), to = el('button', { onclick: setEnd('to', '剪辑：结尾') }, '设为结尾');
    const reset = el('button', { class: 'ed-text', onclick: () => this.ctx.set(withTrim(this.ctx.edit, null), { label: '复位剪辑', done: true }) }, '复位');
    const kept = el('p', { class: 'ed-vkeptline' });
    const box = el('div', { class: 'ed-trim' },
      el('div', { class: 'ed-row' }, el('div', { class: 'ed-chips', role: 'group', 'aria-label': '剪辑' }, from, to), reset),
      kept,
      el('p', { class: 'ed-note' }, '拖时间条两头的把手，或者先停在想要的画面，再点「设为开头」或「设为结尾」。原视频不会被改动。'));
    const refresh = () => {
      const edit = this.ctx.edit;
      if (!edit || !this.video) return;
      const [a, b] = this.range();
      kept.textContent = edit.trim
        ? `保留 ${timeText(a, true)} – ${timeText(b, true)}，共 ${(b - a).toFixed(1)} 秒（整段 ${this.duration.toFixed(1)} 秒）`
        : `保留整段，共 ${this.duration.toFixed(1)} 秒`;
      reset.disabled = !edit.trim;
    };
    return { el: box, refresh, live: refresh };
  }

  // ---------- 导出 ----------
  /** Stop an export that is running (its promise then gives null). */
  cancel(why = '') { if (this.job) { this.job.cancelled = true; this.job.why = why; this.job.wake?.(); } }
  /** The clip's sound as tracks to record. Nothing comes out of the speaker meanwhile. */
  soundTracks() {
    const AC = window.AudioContext || window['webkitAudioContext'];
    if (!this.audio) {
      const ac = new AC(), src = ac.createMediaElementSource(this.video), gain = ac.createGain();
      src.connect(gain); gain.connect(ac.destination);
      this.audio = { ac, src, gain, out: null };
    }
    const a = this.audio;
    a.ac.resume?.().catch(() => {});
    a.out = a.ac.createMediaStreamDestination();
    a.src.connect(a.out);
    a.gain.gain.value = 0;
    return a.out.stream.getAudioTracks();
  }
  soundBack() {
    const a = this.audio;
    if (!a) return;
    if (a.out) { try { a.src.disconnect(a.out); } catch { /* was never connected */ } a.out = null; }
    a.gain.gain.value = 1;
  }
  /**
   * Play the kept part once and record the picture as it is drawn, with the clip's sound.
   * It takes as long as the part is, longer on a phone that cannot play and record at once; the
   * file is as long as the part either way. @param progress (0..1) => void
   * @returns {Promise<{blob:Blob, mime:string, seconds:number, silent:boolean, rough:boolean}|null>} null = cancelled
   *   (lastWhy says why); rough = the phone could not keep up, the picture stands still in places
   */
  async export(edit, progress = () => {}) {
    const v = this.video;
    if (!v || this.job || !videoSupported()) return null;
    const [from, to] = trimRange(edit, this.duration), job = this.job = { cancelled: false, why: '', wake: null, last: from, still: 0 };
    // how much of the clip went by without its picture being shown (a phone that cannot keep up leaves frames out)
    job.shown = (t) => { if (t > job.last) { job.still += Math.max(0, t - job.last - GAP); job.last = t; } };
    this.lastWhy = '';
    const hidden = () => { if (document.hidden) this.cancel('hidden'); };
    document.addEventListener('visibilitychange', hidden);
    const rec = new Recorder();
    let out = null, silent = false;
    try {
      await this.still(from);
      this.view.frame(false);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); // the first frame is on the canvas
      let sound = null;
      try { sound = this.soundTracks(); } catch (e) { console.error(e); silent = true; }
      await rec.start(this.view.canvas, { audio: false, sound });
      rec.hold(); // nothing goes into the file before the clip runs
      await v.play();
      let last = v.currentTime, moved = performance.now();
      await new Promise((done) => {
        job.wake = done;
        const tick = () => {
          if (job.cancelled) return done();
          if (rec.broken) { job.cancelled = true; return done(); }
          if (v.currentTime >= to - 0.02 || v.ended) return done();
          const now = performance.now();
          if (v.currentTime !== last) { last = v.currentTime; moved = now; }
          else if (now - moved > STUCK) { job.cancelled = true; job.why = 'stuck'; return done(); }
          if (v.paused && !v.seeking) v.play().catch(() => {});
          // The file grows with the clock, the clip only as fast as the phone manages to play it while it
          // also records. A phone that cannot keep up would write a file longer (and slower) than the
          // clip: so the recorder waits whenever it is ahead of the clip. (Pixel XL: 6 s came out as 15 s.)
          const ahead = rec.seconds - (v.currentTime - from);
          if (ahead > AHEAD) rec.hold(); else if (ahead < AHEAD / 3) rec.go();
          progress(Math.min(1, Math.max(0, (v.currentTime - from) / (to - from))));
          setTimeout(tick, 40); // not requestAnimationFrame: this has to notice a page that went to the background
        };
        tick();
      });
      v.pause();
      if (!job.cancelled) { // the last frames reach the file
        progress(1);
        const missing = to - from - rec.seconds;
        if (missing > -0.05) { rec.go(); await new Promise((r) => setTimeout(r, Math.min(400, Math.max(80, missing * 1000 + 80)))); }
      }
      out = await rec.stop();
    } catch (e) {
      console.error(e);
      await rec.stop().catch(() => null);
      job.cancelled = true; job.why ||= 'failed';
    } finally {
      document.removeEventListener('visibilitychange', hidden);
      this.soundBack();
      this.job = null;
      if (this.video === v) await this.still(from);
    }
    if (job.cancelled || !out) { this.lastWhy = job.why || 'failed'; return null; }
    job.shown(to);
    return { ...out, silent, rough: job.still > (to - from) * ROUGH };
  }
}

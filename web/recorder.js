// Video: records the viewfinder canvas (filter, zoom and mirror included) plus the microphone.
import { mp4WithLengths } from './core/mp4fix.js';
const TYPES = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];

export function videoSupported() {
  return typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function';
}
function pickType() {
  for (const t of TYPES) if (MediaRecorder.isTypeSupported?.(t)) return t;
  return '';
}

export class Recorder {
  kept = 0; since = 0; // ms in the file up to the last wait; when it went on (0: it does not run)
  /** It ended by itself: the encoder gave up, or the phone took something away. What was recorded until then is there all the same (stop). */
  broken = false;
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{audio?:boolean, sound?:MediaStreamTrack[]|null, fps?:number, rate?:number, ended?:()=>void}} [o] sound = the tracks to record in
   *   place of the microphone (a video being exported with its own sound, web/editor-video.js); they are stopped with the
   *   recording; fps = pictures a second at most; rate = bits a second for the picture;
   *   ended = called when it is broken
   */
  async start(canvas, { audio = true, sound = null, fps = 30, rate = 6_000_000, ended = null } = {}) {
    this.chunks = [];
    this.mic = null;
    this.turn = 0; // degrees clockwise the video is to be shown turned (0, 90, 270): only an MP4 can say so
    if (audio && !sound) {
      try { this.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
      catch { this.mic = null; } // no microphone permission: record without sound
    }
    const stream = canvas.captureStream(fps);
    for (const t of sound || this.mic?.getAudioTracks() || []) stream.addTrack(t);
    this.stream = stream;
    const mimeType = pickType();
    this.rec = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: rate });
    this.mime = (this.rec.mimeType || mimeType || 'video/webm').split(';')[0];
    this.rec.ondataavailable = (e) => { if (e.data?.size) this.chunks.push(e.data); };
    this.rec.onerror = (e) => console.error('recording:', e.error || e);
    this.done = new Promise((ok) => { this.rec.onstop = () => { this.rest(); this.broken = !this.asked; ok(); if (this.broken) ended?.(); }; });
    this.rec.start(1000);
    this.since = performance.now();
    return { withSound: !!(sound?.length || this.mic) };
  }

  get recording() { return this.rec?.state === 'recording'; }
  /** Seconds in the file so far: the time the recorder waited (hold) is not in it. */
  get seconds() { return (this.kept + (this.since ? performance.now() - this.since : 0)) / 1000; }
  rest() { this.kept = this.seconds * 1000; this.since = 0; }
  /** Wait: nothing goes into the file until go(). (An export whose clip plays slower than the clock, web/editor-video.js.) */
  hold() { if (this.recording) { this.rest(); this.rec.pause(); } }
  go() { if (this.rec?.state === 'paused') { this.since = performance.now(); this.rec.resume(); } }

  /** @returns {Promise<{blob:Blob, mime:string, seconds:number}|null>} */
  async stop() {
    if (!this.rec) return null;
    const seconds = this.seconds;
    this.asked = true;
    if (this.rec.state !== 'inactive') this.rec.stop();
    await this.done;
    for (const t of this.stream.getTracks()) t.stop();
    for (const t of this.mic?.getTracks() || []) t.stop();
    let blob = new Blob(this.chunks, { type: this.mime });
    // Chrome writes how long each track is in the wrong unit, and the phone's gallery then lists a video of 0.1 s
    if (this.mime === 'video/mp4') blob = await mp4WithLengths(blob, this.turn).catch(() => blob);
    this.rec = null; this.chunks = [];
    return blob.size ? { blob, mime: this.mime, seconds } : null;
  }
}

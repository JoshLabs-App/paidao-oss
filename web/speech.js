// Spoken tips in Mandarin: the Android app's own voice (TextToSpeech) when running inside
// the app, else the browser's voice.
import { shutterSound, SHUTTERS, SILENT } from './shutter.js';
import { hasNativeSpeech, nativeSpeak, nativeStopSpeaking } from './native.js';
let voice = null, enabled = true, unlocked = false;
let loudUntil = 0;
/** The phone is (probably) making a sound of its own: 声音拍照 must not hear it. */
export const makingSound = () => performance.now() < loudUntil || (typeof speechSynthesis !== 'undefined' && speechSynthesis.speaking);
const willSound = (ms) => { loudUntil = Math.max(loudUntil, performance.now() + ms); };

function pickVoice() {
  const vs = speechSynthesis.getVoices();
  voice = vs.find((v) => /zh[-_]CN/i.test(v.lang)) || vs.find((v) => /^zh/i.test(v.lang)) || null;
}
if ('speechSynthesis' in window) {
  pickVoice();
  speechSynthesis.addEventListener?.('voiceschanged', pickVoice);
}

/** Call from a tap: phones only allow speech that starts from a user gesture. */
export function unlockSpeech() {
  if (unlocked || !('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(' ');
  u.volume = 0;
  speechSynthesis.speak(u);
  unlocked = true;
}

export function setVoice(on) { enabled = on; if (!on) hush(); }
/** Stop talking now. */
export function hush() {
  nativeStopSpeaking();
  if ('speechSynthesis' in window) speechSynthesis.cancel();
}
export function voiceOn() { return enabled; }

export function say(text) {
  if (!enabled || !text) return;
  willSound(700 + text.length * 260);
  if (hasNativeSpeech()) { nativeSpeak(text); return; }
  if (!('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'zh-CN';
  if (voice) u.voice = voice;
  u.rate = 1.08;
  speechSynthesis.speak(u);
}

let audio, shutter = null, kind = SILENT;
/** Which shutter sound (a key of SHUTTERS), or SILENT: then the countdown is silent too. */
export function setShutter(id) { if (id !== kind) { kind = id; shutter = null; } }
export const silent = () => kind === SILENT;
const AFTER = 650; // ms the phone's speaker may lag behind, plus the echo of the room
const player = () => (audio ||= new (window.AudioContext || window.webkitAudioContext)());
/** One soft beep of the countdown. */
export function tick() {
  if (silent()) return;
  const secs = 0.12;
  willSound(secs * 1000 + AFTER);
  try {
    player();
    const t = audio.currentTime, o = audio.createOscillator(), g = audio.createGain();
    o.type = 'sine'; o.frequency.value = 880;
    g.gain.setValueAtTime(0.2, t); g.gain.exponentialRampToValueAtTime(0.001, t + secs);
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + secs + 0.01);
  } catch { /* no sound */ }
}
/** The shutter (web/shutter.js). */
export function click() {
  if (silent()) return;
  willSound(SHUTTERS[kind].secs * 1000 + AFTER);
  try {
    player();
    if (!shutter) {
      const s = shutterSound(kind, audio.sampleRate);
      shutter = audio.createBuffer(1, s.length, audio.sampleRate);
      shutter.getChannelData(0).set(s);
    }
    const n = audio.createBufferSource();
    n.buffer = shutter; n.connect(audio.destination); n.start();
  } catch { /* no sound */ }
}

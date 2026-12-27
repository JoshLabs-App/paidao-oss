// Shutter sounds, made from numbers (no recording of a real camera). A sound is a few blows (mirror,
// shutter curtains, levers) and, for some cameras, a little motor or the ratchet of a film lever.
//   blow: at (s), vol, ring [[Hz, share, seconds to fade]], noise, fade (s) of the noise, bright 0..1
const curtain = (at, vol, hz = 1) => ({ at, vol, ring: [[920 * hz, 0.3, 0.007], [2450 * hz, 0.4, 0.006], [4100 * hz, 0.25, 0.004]], noise: 0.8, fade: 0.0038, bright: 0.82 });
const mirror = (at, vol, hz = 1, long = 1) => ({ at, vol, ring: [[150 * hz, 0.9, 0.024 * long], [470 * hz, 0.48, 0.015 * long], [1450 * hz, 0.28, 0.008]], noise: 0.65, fade: 0.008 * long, bright: 0.48 });
const tooth = (at, vol) => ({ at, vol, ring: [[1700, 0.4, 0.004], [3300, 0.3, 0.003]], noise: 0.5, fade: 0.002, bright: 0.75 });

export const SILENT = 'silent';
export const SHUTTERS = {
  slr: { name: '单反', secs: 0.3, peak: 0.9, motor: { from: 0.135, to: 0.255, vol: 0.075 },
    blows: [mirror(0, 0.62, 0.9), curtain(0.046, 0.55, 1.05), curtain(0.082, 0.6, 0.95), mirror(0.118, 1, 1.1), { ...mirror(0.131, 0.35, 2), bright: 0.6 }] },
  pro: { name: '专业单反', secs: 0.22, peak: 0.95, // everything heavier and closer together
    blows: [mirror(0, 0.8, 0.72, 1.2), curtain(0.03, 0.6, 0.85), curtain(0.05, 0.6, 0.8), mirror(0.072, 1, 0.8, 1.3)] },
  mirrorless: { name: '微单', secs: 0.16, peak: 0.6, blows: [curtain(0, 0.7, 1.15), curtain(0.052, 1, 1), curtain(0.06, 0.4, 1.4)] },
  film: { name: '胶片机', secs: 0.85, peak: 0.9, // then the thumb winds the film on
    blows: [mirror(0, 0.7, 1.05, 1.3), curtain(0.05, 0.6, 0.75), mirror(0.1, 1, 0.95, 1.5),
      ...Array.from({ length: 15 }, (_, i) => tooth(0.38 + i * 0.025 - i * i * 0.0002, 0.14 + 0.05 * (i % 3))), mirror(0.74, 0.32, 1.8)] },
  soft: { name: '轻声', secs: 0.12, peak: 0.25, blows: [{ at: 0, vol: 1, ring: [[620, 0.5, 0.009], [1500, 0.25, 0.005]], noise: 0.4, fade: 0.004, bright: 0.3 }, { at: 0.03, vol: 0.5, ring: [[820, 0.5, 0.007]], noise: 0.3, fade: 0.003, bright: 0.3 }] },
  rangefinder: { name: '旁轴', secs: 0.14, peak: 0.5, blows: [{ ...curtain(0, 1, 0.6), bright: 0.5 }, { ...curtain(0.034, 0.55, 0.75), bright: 0.5 }] },
  medium: { name: '中画幅', secs: 0.42, peak: 0.95, // a big slow mirror
    blows: [mirror(0, 0.85, 0.55, 2), curtain(0.075, 0.5, 0.6), curtain(0.13, 0.45, 0.6), mirror(0.19, 1, 0.5, 2.4), mirror(0.225, 0.3, 1.1)] },
  instant: { name: '拍立得', secs: 1.25, peak: 0.8, motor: { from: 0.12, to: 1.2, vol: 0.3, hz: 210 }, // the motor pushes the picture out
    blows: [curtain(0, 0.9, 0.7), mirror(0.05, 0.8, 1.3), mirror(1.17, 0.25, 1.8)] },
  beep: { name: '电子音', secs: 0.24, peak: 0.45, tones: [[0, 0.07, 1760], [0.1, 0.12, 2350]], blows: [] },
  bell: { name: '铃声', secs: 0.9, peak: 0.5, tones: [[0, 0.88, 1568, 0.16], [0, 0.6, 4100, 0.05], [0.09, 0.8, 2093, 0.16]], blows: [] },
  drop: { name: '水滴', secs: 0.16, peak: 0.6, tones: [[0, 0.15, 520, 0.035, 1500]], blows: [] },
  wood: { name: '木鱼', secs: 0.2, peak: 0.8, blows: [{ at: 0, vol: 1, ring: [[780, 1, 0.03], [1170, 0.4, 0.016], [2050, 0.2, 0.007]], noise: 0.2, fade: 0.003, bright: 0.4 }] },
};

/** @param {string} kind a key of SHUTTERS @param {number} rate samples a second @returns {Float32Array} the same every time */
export function shutterSound(kind, rate) {
  const { secs, peak, blows, motor, tones = [] } = SHUTTERS[kind];
  const out = new Float32Array(Math.round(rate * secs));
  let seed = 20261222;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return seed / 2147483648; };
  for (const b of blows) {
    let low = 0;
    for (let i = Math.round(b.at * rate), k = 0; i < out.length && k < 0.2 * rate; i++, k++) {
      const t = k / rate, n = rnd();
      low += (n - low) * 0.22; // dull part of the noise; `bright` mixes the sharp part back in
      let v = b.noise * (low * (1 - b.bright) * 2.2 + (n - low) * b.bright) * Math.exp(-t / b.fade);
      for (const [hz, share, fade] of b.ring) v += share * Math.sin(2 * Math.PI * hz * t) * Math.exp(-t / fade);
      out[i] += v * b.vol * Math.min(1, t / 0.0004);
    }
  }
  if (motor) {
    const hum = motor.hz ?? 310;
    let low = 0, slow = 0;
    for (let i = Math.round(motor.from * rate); i < motor.to * rate; i++) {
      const t = i / rate - motor.from, p = t / (motor.to - motor.from), n = rnd();
      low += (n - low) * 0.35; slow += (low - slow) * 0.06;
      const teeth = 0.6 + 0.4 * Math.sin(2 * Math.PI * hum * t);
      out[i] += motor.vol * Math.sin(Math.PI * p) * teeth * ((low - slow) * 1.6 + 0.5 * Math.sin(4 * Math.PI * hum * t));
    }
  }
  // a tone: at (s), seconds, Hz; `fade` (s) lets it die away, `to` slides it to another pitch
  for (const [at, long, hz, fade = Infinity, to = hz] of tones) {
    const n = Math.floor(long * rate);
    for (let k = 0, turn = 0; k < n; k++) {
      out[Math.round(at * rate) + k] += Math.sin(turn) * Math.exp(-k / rate / fade) * Math.min(1, k / (0.004 * rate), (n - k) / (0.02 * rate));
      turn += (2 * Math.PI * (hz + (to - hz) * (k / n))) / rate;
    }
  }
  const tail = 0.006 * rate; // never end on a step
  for (let k = 0; k < tail; k++) out[out.length - 1 - k] *= k / tail;
  const top = out.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  return out.map((v) => (v / top) * peak);
}

// Puts camera frames on top of each other on the graphics card (core/scenes.js says how).
// Three pictures in half floats, all in linear light:
//   A the mean of the frames of the current batch · B the mean of all batches · M the brightest each point has been
// Two steps of averaging, because a half float cannot take in one frame in a thousand; no picture is
// read back from the card, except a 16 × 16 one to see how bright it is.
import { skyLift } from './core/scenes.js';

const VS = `#version 300 es
in vec2 p; out vec2 uv;
void main() { uv = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }`;
const HEAD = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D a, b, m;
`;
const IN = `${HEAD}uniform float k; // a camera frame, sRGB → linear
void main() { vec3 c = texture(a, vec2(uv.x, 1. - uv.y)).rgb; o = vec4(mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(.04045, c)), k); }`;
const COPY = `${HEAD}uniform float k;
void main() { o = vec4(texture(a, uv).rgb, k); }`;
// w: share of the running batch in the mean; trail: 1 = keep what was bright; near: from which difference on
const OUT = `${HEAD}uniform float w, trail, near, black, gain;
void main() {
  vec3 base = mix(texture(b, uv).rgb, texture(a, uv).rgb, w), c = base;
  if (trail > .5) {
    vec3 top = max(texture(m, uv).rgb, base);
    float d = sqrt(max(max(top.r, top.g), top.b)) - sqrt(max(max(base.r, base.g), base.b));
    c = mix(base, top, smoothstep(near * .5, near, d));
  }
  c = max(c - black, 0.) * gain;
  c = c * (1. + c / (gain * gain)) / (1. + c); // bright spots roll off instead of clipping; nothing changes at gain 1
  c = clamp(c, 0., 1.);
  o = vec4(mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c)), 1.);
}`;
const BATCH = 16, OLDEST = 64, SMALL = 16;

export class Stacker {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.w = this.h = 0; this.ok = false;
    this.reset();
    this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.ok = false; this.lost = true; });
    try { this.setup(); } catch (e) { console.warn('stacking unavailable', e); this.ok = false; }
  }
  setup() {
    const gl = this.gl = this.canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, preserveDrawingBuffer: true });
    if (!gl || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) return;
    const make = (fs) => {
      const p = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, fs]]) {
        const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        gl.attachShader(p, s);
      }
      gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
      const at = {}; for (const n of ['a', 'b', 'm', 'k', 'w', 'trail', 'near', 'black', 'gain']) at[n] = gl.getUniformLocation(p, n);
      return { p, at };
    };
    this.prog = { in: make(IN), copy: make(COPY), out: make(OUT) };
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.frame = this.texture();
    this.small = this.target(SMALL, SMALL, gl.RGBA8, gl.UNSIGNED_BYTE);
    this.ok = true;
  }
  texture() {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  }
  target(w, h, format, type) {
    const gl = this.gl, tex = this.texture(), fb = gl.createFramebuffer();
    gl.texImage2D(gl.TEXTURE_2D, 0, format, w, h, 0, gl.RGBA, type, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('no float pictures');
    return { tex, fb, w, h };
  }
  /** Start afresh. `trail`: keep what was bright; `batch`: seconds averaged before that (0 = every frame counts by itself). */
  reset({ trail = false, batch = 0, near = 0.12 } = {}) { this.how = { trail, batch, near }; this.k = 0; this.n = 0; this.frames = 0; this.since = 0; }

  size(w, h) {
    if (this.w === w && this.h === h) return;
    const gl = this.gl;
    for (const t of [this.A, this.B, this.M]) if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); }
    this.canvas.width = this.w = w; this.canvas.height = this.h = h;
    [this.A, this.B, this.M] = [0, 1, 2].map(() => this.target(w, h, gl.RGBA16F, gl.HALF_FLOAT));
    this.reset(this.how);
  }
  pass(prog, to, inputs, uniforms = {}) {
    const gl = this.gl, { p, at } = this.prog[prog];
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.fb ?? null);
    gl.viewport(0, 0, to?.w ?? this.w, to?.h ?? this.h);
    gl.useProgram(p);
    Object.entries(inputs).forEach(([n, tex], i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(at[n], i); });
    for (const [n, v] of Object.entries(uniforms)) gl.uniform1f(at[n], v);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  blend(mode) {
    const gl = this.gl;
    if (!mode) { gl.disable(gl.BLEND); return; }
    gl.enable(gl.BLEND);
    gl.blendEquation(mode === 'max' ? gl.MAX : gl.FUNC_ADD);
    gl.blendFunc(mode === 'max' ? gl.ONE : gl.SRC_ALPHA, mode === 'max' ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
  }
  upload(v) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.frame);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, v);
  }
  /** One more frame on the pile. @param {HTMLVideoElement} v @param {number} t ms */
  add(v, t) {
    this.size(v.videoWidth, v.videoHeight);
    this.upload(v);
    if (!this.k) this.since = t;
    this.k++; this.frames++;
    this.blend(this.k > 1 ? 'mix' : null);
    this.pass('in', this.A, { a: this.frame }, { k: 1 / this.k });
    const { trail, batch } = this.how;
    if (trail ? t - this.since >= batch * 1000 : this.k >= BATCH) this.flush();
  }
  flush() {
    if (!this.k) return;
    const last = this.k;
    this.n++;
    this.blend(this.n > 1 ? 'mix' : null);
    this.pass('copy', this.B, { a: this.A.tex }, { k: Math.max(1 / this.n, 1 / OLDEST) });
    if (this.how.trail) { this.blend(this.n > 1 ? 'max' : null); this.pass('copy', this.M, { a: this.A.tex }, { k: 1 }); }
    this.k = 0; this.full = last;
  }
  /** The viewfinder in the dark: the last few frames averaged, not a pile that grows. */
  glance(v) {
    this.size(v.videoWidth, v.videoHeight);
    this.upload(v);
    this.frames = Math.min(this.frames + 1, 6); this.k = this.frames; this.n = 0;
    this.blend(this.frames > 1 ? 'mix' : null);
    this.pass('in', this.A, { a: this.frame }, { k: 1 / this.frames });
  }
  /**
   * How bright the picture is, linear: {mid, high} = the middle and the brightest tenth of 256 spots.
   * Waits for the graphics card a moment: about once a second is enough.
   */
  level() {
    if (!this.frames) return null;
    const gl = this.gl, px = new Uint8Array(SMALL * SMALL * 4);
    this.blend(null);
    this.pass('out', this.small, { b: (this.n ? this.B : this.A).tex, a: this.A.tex, m: this.M.tex }, { w: this.n ? 0 : 1, trail: 0, near: 1, black: 0, gain: 1 });
    gl.readPixels(0, 0, SMALL, SMALL, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const l = [];
    for (let i = 0; i < px.length; i += 4) l.push((0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255);
    l.sort((a, b) => a - b);
    return { mid: l[l.length >> 1], high: l[Math.floor(l.length * 0.9)] }; // as seen (sRGB)
  }
  /** Draw what there is into `canvas`. @param {number} [lift] most a dark sky is brightened @param {{mid:number}|null} [level] */
  render(lift = 1, level = null) {
    if (!this.frames) return;
    const full = this.how.trail ? this.full || 1 : BATCH;
    const w = !this.n ? 1 : this.k / (this.k + this.n * full);
    const { black, gain } = level ? skyLift(Math.pow(level.mid, 2.2), this.frames, lift) : { black: 0, gain: 1 };
    this.blend(null);
    this.pass('out', null, { a: this.A.tex, b: (this.n ? this.B : this.A).tex, m: (this.n ? this.M : this.A).tex },
      { w, trail: this.how.trail && this.n ? 1 : 0, near: this.how.near, black, gain });
  }
  /** Let go of the graphics memory (about 70 MB). */
  close() { this.ok = false; this.gl?.getExtension('WEBGL_lose_context')?.loseContext(); }
}

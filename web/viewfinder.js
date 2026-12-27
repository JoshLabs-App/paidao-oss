// Live viewfinder: draws the camera into a canvas with the chosen filter, the zoom crop
// and the selfie mirror already applied. The shader is the same maths as applyColor
// (core/color.js colorParams), so the preview, the photo and the video all match.
// Lightroom presets are drawn by a second shader built from core/lrlook.js (LOOK_GLSL): the
// same colour table as the saved photo, with the local part read from a small blurred copy
// of the frame, so there the preview is close to the photo rather than identical.
// Presets whose sliders bend to the picture (Contrast, Highlights, Shadows...) get their table baked
// again for the frame in view, a few milliseconds per frame (core/lrfollow.js), because the saved
// photo gets a table baked for itself.
// 调色 (web/tune.js) gives a whole edit instead of a filter: 拍到's own filter is then drawn first, into
// a texture and as much of it as its 数量 says, and the look with every slider, curve and LUT goes over
// that, in the order the saved photo has (core/lrextra.js renderEdit). Its table comes from
// core/lrtune.js, which keeps up with a finger on a slider.
// The same canvas is what the video recorder records.
import { colorParams, cssFilter, grainNoise, lookOf, LOOK_GLSL, lookLutTexture, lookUniforms, lookBaseSize, LookFollower, STAT_SIDE } from './core/index.js';
import { LiveEdit } from './core/lrtune.js';
import { profileOf, profileAmount } from './core/lrextra.js';

const VS = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const PRECISION = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif`;

const FS = `${PRECISION}
uniform sampler2D u_tex;
uniform vec4 u_src;
uniform float u_mirror;
uniform vec2 u_size;
uniform float u_ex, u_c, u_s, u_wr, u_ti, u_fade, u_vig, u_mono, u_grain, u_tone_on, u_amount;
uniform vec3 u_mix, u_tone;
uniform sampler2D u_noise;
varying vec2 v_uv;
void main() {
  vec2 uv = v_uv;
  if (u_mirror > 0.5) uv.x = 1.0 - uv.x;
  vec3 was = floor(texture2D(u_tex, u_src.xy + uv * u_src.zw).rgb * 255.0 + 0.5);
  vec3 c = was * u_ex;
  if (u_mono > 0.5) c = vec3(dot(c, u_mix));
  c = (c - 128.0) * u_c + 128.0;
  if (u_mono < 0.5) {
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = vec3(l) + (c - vec3(l)) * u_s;
  }
  c.r += u_wr; c.b -= u_wr; c.g += u_ti; c.r -= u_ti * 0.3; c.b -= u_ti * 0.3;
  if (u_fade > 0.0) c += u_fade * (1.0 - clamp(c, 0.0, 255.0) / 255.0) * 0.5;
  if (u_vig > 0.0) {
    float d = length((v_uv - 0.5) * u_size) / length(u_size * 0.5);
    c *= 1.0 - u_vig * max(0.0, d - 0.45) * 1.6;
  }
  if (u_tone_on > 0.5) {
    float m = clamp(c.r, 0.0, 255.0) / 255.0;
    c += u_tone * (4.0 * m * (1.0 - m));
  }
  if (u_grain > 0.0) {
    float n = texture2D(u_noise, vec2(gl_FragCoord.x, u_size.y - gl_FragCoord.y) / 256.0).r - 0.5;
    c += n * u_grain * 70.0;
  }
  c = clamp(c, 0.0, 255.0);
  if (u_amount != 1.0) c = clamp(was + (floor(c + 0.5) - was) * u_amount, 0.0, 255.0); // 数量 (core/lrextra.js applyProfile)
  gl_FragColor = vec4(c / 255.0, 1.0);
}`;

// Lightroom preset: the frame goes through lrLook() from core/lrlook.js.
const FS_LOOK = `${PRECISION}
${LOOK_GLSL}
uniform sampler2D u_tex;
uniform vec4 u_src;
uniform float u_mirror;
uniform vec2 u_size;
uniform sampler2D u_noise;
varying vec2 v_uv;
void main() {
  vec2 uv = v_uv;
  if (u_mirror > 0.5) uv.x = 1.0 - uv.x;
  vec3 c = floor(texture2D(u_tex, u_src.xy + uv * u_src.zw).rgb * 255.0 + 0.5) / 255.0;
  float n = texture2D(u_noise, vec2(gl_FragCoord.x, u_size.y - gl_FragCoord.y) / 256.0).r - 0.5;
  gl_FragColor = vec4(lrLook(c, v_uv, u_size, n), 1.0);
}`;

// The small blurred copy the local part reads: the cropped, mirrored frame averaged down
// (8×8 samples per output pixel). Drawn upside down because it lands in a texture.
// lrLook() only reads its brightness (0.2126 r + 0.7152 g + 0.0722 b), and 256 steps of
// brightness are too coarse for the shadow lift (it shows as bands in smooth skies). So the
// three channels are nudged apart by a step or two: their weighted sum then lands within
// 1/14 of a step of the true brightness. The copy is therefore grey, not a small colour picture.
const FS_BASE = `${PRECISION}
uniform sampler2D u_tex;
uniform vec4 u_src;
uniform float u_mirror;
uniform vec2 u_px;
varying vec2 v_uv;
void main() {
  vec2 uv = vec2(v_uv.x, 1.0 - v_uv.y);
  if (u_mirror > 0.5) uv.x = 1.0 - uv.x;
  vec3 acc = vec3(0.0);
  for (int j = 0; j < 8; j++) {
    for (int i = 0; i < 8; i++) {
      vec2 o = ((vec2(float(i), float(j)) + 0.5) / 8.0 - 0.5) * u_px;
      acc += texture2D(u_tex, u_src.xy + clamp(uv + o, 0.0, 1.0) * u_src.zw).rgb;
    }
  }
  float l = dot(acc / 64.0, vec3(0.2126, 0.7152, 0.0722)) * 255.0;
  float g = floor(l + 0.5);
  float dr = floor((l - g) / 0.2126 + 0.5);
  float db = floor((l - g - dr * 0.2126) / 0.0722 + 0.5);
  gl_FragColor = vec4(vec3(g + dr, g, g + db) / 255.0, 1.0);
}`;

// What a preset that bends to the picture reads the picture's brightness from: the part of the
// frame that will be saved, averaged down (4×4 samples per output pixel, each the mean of 2×2 pixels
// of the frame; lookStats then averages 4×4 of these). It is drawn
// into a corner of the canvas and read back before the frame itself is drawn over it in the same
// turn, so it needs no texture of its own and is never seen. It is made from the frame before the
// one being drawn (still in texture 0), before the new frame is sent to the GPU. With WebGL 2 the
// pixels are asked for on one frame and taken on a later one, when the GPU has them ready, so the
// page never waits for the GPU (waiting cost 1 to 25 ms a time in Chrome, now and then 100).
// With WebGL 1 they are read on the spot.
// A small 2D-canvas copy was tried
// first: the browser's own scaling blurs across the cells lookStats averages, and the table baked
// from it came out 2 levels away (up to 6) from the one the saved photo gets.
const FS_SMALL = `${PRECISION}
uniform sampler2D u_tex;
uniform vec4 u_src;
uniform vec2 u_px;
varying vec2 v_uv;
void main() {
  vec3 acc = vec3(0.0);
  for (int j = 0; j < 4; j++) {
    for (int i = 0; i < 4; i++) {
      vec2 o = ((vec2(float(i), float(j)) + 0.5) / 4.0 - 0.5) * u_px;
      acc += texture2D(u_tex, u_src.xy + clamp(v_uv + o, 0.0, 1.0) * u_src.zw).rgb;
    }
  }
  gl_FragColor = vec4(acc / 16.0, 1.0);
}`;
/** Long side of that copy: lookStats averages it down to STAT_SIDE cells itself, 4×4 pixels each. */
const SMALL_LONG = 4 * STAT_SIDE;

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}

export class Viewfinder {
  /** @param {HTMLCanvasElement} canvas */
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = null;
    this.follow = new LookFollower(); // keeps a preset's table in step with the picture in view
    this.live = new LiveEdit();       // the same for an edit, and in step with the finger that makes it
    this.framedAt = -Infinity;        // when a frame was last put into texture 0
    try { this._initGl(); } catch (e) { console.warn('WebGL viewfinder unavailable, using 2D', e); this.gl = null; }
    if (!this.gl) this.ctx = canvas.getContext('2d');
  }

  get webgl() { return !!this.gl; }

  _initGl() {
    // WebGL 2 where there is one (same shaders; it can hand pixels back without making the page wait, see FS_SMALL)
    const opts = { alpha: false, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: true };
    const gl = this.canvas.getContext('webgl2', opts) || this.canvas.getContext('webgl', opts);
    if (!gl) return;
    const { p, u } = this._program(gl, FS, ['u_tex', 'u_noise', 'u_src', 'u_mirror', 'u_size', 'u_ex', 'u_c', 'u_s', 'u_wr', 'u_ti', 'u_fade', 'u_vig', 'u_mono', 'u_mix', 'u_tone', 'u_tone_on', 'u_grain', 'u_amount']);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    // film grain: 256×256 tile of the same per-pixel noise the saved photo uses (unit 1)
    const noise = new Uint8Array(256 * 256);
    for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) noise[y * 256 + x] = Math.round((grainNoise(x, y) + 0.5) * 255);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 256, 256, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, noise);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.activeTexture(gl.TEXTURE0);
    this.prog = p; this.u = u;
    gl.uniform1i(this.u.u_tex, 0);
    gl.uniform1i(this.u.u_noise, 1);
    this.gl = gl;
  }

  /** Link a program (a_pos is always attribute 0) and look its uniforms up. Leaves it in use. */
  _program(gl, fs, names) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VS));
    gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'a_pos');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    gl.useProgram(p);
    const u = {};
    for (const n of names) u[n] = gl.getUniformLocation(p, n);
    return { p, u };
  }

  /** The Lightroom-preset shaders and textures, made the first time one is drawn. False if this phone cannot. */
  _initLook() {
    if (this.lk !== undefined) return !!this.lk;
    const gl = this.gl;
    this.lk = null;
    try {
      const main = this._program(gl, FS_LOOK, ['u_tex', 'u_noise', 'u_src', 'u_mirror', 'u_size', 'u_lr_lut', 'u_lr_base', 'u_lr_n', 'u_lr_p']);
      gl.uniform1i(main.u.u_tex, 0); gl.uniform1i(main.u.u_noise, 1); gl.uniform1i(main.u.u_lr_lut, 2); gl.uniform1i(main.u.u_lr_base, 3);
      const base = this._program(gl, FS_BASE, ['u_tex', 'u_src', 'u_mirror', 'u_px']);
      gl.uniform1i(base.u.u_tex, 0);
      const small = this._program(gl, FS_SMALL, ['u_tex', 'u_src', 'u_px']);
      gl.uniform1i(small.u.u_tex, 0);
      const smooth = (unit) => {
        const t = gl.createTexture();
        gl.activeTexture(unit);
        gl.bindTexture(gl.TEXTURE_2D, t);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        return t;
      };
      const lutTex = smooth(gl.TEXTURE2), baseTex = smooth(gl.TEXTURE3);
      gl.activeTexture(gl.TEXTURE0);
      const two = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
      this.lk = { main, base, small, lutTex, baseTex, fbo: gl.createFramebuffer(), unit: 0, look: null, bw: 0, bh: 0, px: null, pbo: two ? gl.createBuffer() : null, pboSize: 0, wait: null };
    } catch (e) { console.warn('Lightroom preset preview unavailable on this device', e); }
    return !!this.lk;
  }

  /**
   * A small copy (long side SMALL_LONG) of the part of the frame that will be saved, as RGBA pixels:
   * what a preset that bends to the picture reads the picture's brightness from (see FS_SMALL).
   * It reads the frame that is in texture 0. Null = nothing yet, ask again on the next frame: the
   * camera has only just started, or (WebGL 2) the copy was asked for just now and is on its way.
   * Rows come bottom first, which the brightness spread does not mind.
   */
  _small(rect, sw, sh, W, H, now) {
    const gl = this.gl, lk = this.lk;
    if (lk.wait) { // a copy asked for on an earlier frame
      const r = lk.wait, state = now - r.at > 250 ? gl.WAIT_FAILED : gl.clientWaitSync(r.sync, 0, 0); // an old one is of another picture: drop it
      if (state === gl.TIMEOUT_EXPIRED) return null;
      this._dropWait();
      if (state !== gl.WAIT_FAILED) {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, lk.pbo);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, lk.px, 0, r.w * r.h * 4);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        return { data: lk.px, width: r.w, height: r.h };
      }
    }
    if (now - this.framedAt > 250) return null;
    const w = rect.w * sw, h = rect.h * sh;
    const k = Math.min(1, SMALL_LONG / Math.max(w, h), W / w, H / h); // no larger than the crop itself, or than the canvas
    const cw = Math.max(1, Math.round(w * k)), ch = Math.max(1, Math.round(h * k)), n = cw * ch * 4;
    if (!lk.px || lk.px.length !== n) lk.px = new Uint8Array(n);
    gl.useProgram(lk.small.p);
    gl.uniform4f(lk.small.u.u_src, rect.x, rect.y, rect.w, rect.h);
    gl.uniform2f(lk.small.u.u_px, 1 / cw, 1 / ch);
    gl.viewport(0, 0, cw, ch);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (lk.pbo) {
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, lk.pbo);
      if (lk.pboSize !== n) { gl.bufferData(gl.PIXEL_PACK_BUFFER, n, gl.STREAM_READ); lk.pboSize = n; }
      gl.readPixels(0, 0, cw, ch, gl.RGBA, gl.UNSIGNED_BYTE, 0);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      lk.wait = { sync: gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0), w: cw, h: ch, at: now };
      gl.flush();
    } else gl.readPixels(0, 0, cw, ch, gl.RGBA, gl.UNSIGNED_BYTE, lk.px);
    gl.viewport(0, 0, W, H);
    return lk.pbo ? null : { data: lk.px, width: cw, height: ch };
  }

  /** Forget a copy that was asked for and not taken yet. */
  _dropWait() {
    if (this.lk?.wait) { this.gl.deleteSync(this.lk.wait.sync); this.lk.wait = null; }
  }

  /** Draw the frame through one of 拍到's own filters; k = how much of it (1 = as it is). */
  _drawFilter(preset, rect, mirror, W, H, k = 1) {
    const gl = this.gl, u = this.u, p = colorParams(preset);
    gl.useProgram(this.prog);
    gl.uniform4f(u.u_src, rect.x, rect.y, rect.w, rect.h);
    gl.uniform1f(u.u_mirror, mirror ? 1 : 0);
    gl.uniform2f(u.u_size, W, H);
    gl.uniform1f(u.u_ex, p.ex); gl.uniform1f(u.u_c, p.c); gl.uniform1f(u.u_s, p.s);
    gl.uniform1f(u.u_wr, p.wr); gl.uniform1f(u.u_ti, p.ti);
    gl.uniform1f(u.u_fade, p.fade); gl.uniform1f(u.u_vig, p.vig);
    gl.uniform1f(u.u_mono, p.mono); gl.uniform3fv(u.u_mix, p.mix);
    gl.uniform1f(u.u_tone_on, p.tone ? 1 : 0); gl.uniform3fv(u.u_tone, p.tone || [0, 0, 0]);
    gl.uniform1f(u.u_grain, p.grain);
    gl.uniform1f(u.u_amount, k);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** The same, into a texture (unit 4) for the look to go over: the cropped, mirrored picture as large as the canvas, last row first. */
  _drawUnder(preset, rect, mirror, W, H, k) {
    const gl = this.gl;
    let un = this.under;
    if (!un) {
      un = this.under = { tex: gl.createTexture(), fbo: gl.createFramebuffer(), w: 0, h: 0 };
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, un.tex);
      for (const [a, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, a, v);
      gl.activeTexture(gl.TEXTURE0);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, un.fbo);
    if (un.w !== W || un.h !== H) {
      gl.activeTexture(gl.TEXTURE4);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.activeTexture(gl.TEXTURE0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, un.tex, 0);
      un.w = W; un.h = H;
    }
    this._drawFilter(preset, rect, mirror, W, H, k);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Draw the frame through a Lightroom look. `unit` = the texture the picture is in: 0 the camera's frame, 4 what _drawUnder made of it. */
  _drawLook(look, rect, mirror, W, H, unit = 0) {
    const gl = this.gl, lk = this.lk;
    if (lk.unit !== unit) { for (const p of [lk.main, lk.base]) { gl.useProgram(p.p); gl.uniform1i(p.u.u_tex, unit); } lk.unit = unit; }
    if (lk.look !== look) { // a new preset, or a table baked again for the picture in view: upload it
      const t = lookLutTexture(look);
      gl.activeTexture(gl.TEXTURE2);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, t.width, t.height, 0, gl.RGB, gl.UNSIGNED_BYTE, t.data);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.activeTexture(gl.TEXTURE0);
      lk.look = look;
    }
    const bs = lookBaseSize(look, W, H);
    if (bs) {
      if (lk.bw !== bs.w || lk.bh !== bs.h) {
        gl.activeTexture(gl.TEXTURE3);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, bs.w, bs.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, lk.fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, lk.baseTex, 0);
        lk.bw = bs.w; lk.bh = bs.h;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, lk.fbo);
      gl.viewport(0, 0, bs.w, bs.h);
      gl.useProgram(lk.base.p);
      gl.uniform4f(lk.base.u.u_src, rect.x, rect.y, rect.w, rect.h);
      gl.uniform1f(lk.base.u.u_mirror, mirror ? 1 : 0);
      gl.uniform2f(lk.base.u.u_px, 1 / bs.w, 1 / bs.h);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, W, H);
    }
    const u = lk.main.u, v = lookUniforms(look);
    gl.useProgram(lk.main.p);
    gl.uniform4f(u.u_src, rect.x, rect.y, rect.w, rect.h);
    gl.uniform1f(u.u_mirror, mirror ? 1 : 0);
    gl.uniform2f(u.u_size, W, H);
    gl.uniform1f(u.u_lr_n, v.u_lr_n);
    gl.uniform4fv(u.u_lr_p, v.u_lr_p);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** Output size; kept fixed while recording so the video keeps one size. */
  resize(w, h) {
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
  }

  /**
   * @param {HTMLVideoElement|HTMLCanvasElement|HTMLImageElement} src
   * @param {number} sw source width
   * @param {number} sh source height
   * @param {{rect:{x:number,y:number,w:number,h:number}, mirror:boolean, preset:string, edit?:object|null}} o
   *   edit = a whole edit (core/lredit.js) to draw instead of the filter `preset`
   */
  draw(src, sw, sh, { rect, mirror, preset, edit = null }) {
    const { width: W, height: H } = this.canvas;
    const gl = this.gl;
    if (gl) {
      gl.viewport(0, 0, W, H);
      const now = performance.now(), read = () => this._small(rect, sw, sh, W, H, now);
      let look = edit ? null : lookOf(preset);
      if ((look || edit) && !this._initLook()) { look = null; preset = edit ? edit.profile : preset; edit = null; }
      // a preset that bends to the picture: the follower hands back the table baked for the picture in view
      // (it reads the frame before this one, see FS_SMALL, so it runs before the new frame goes in)
      const drawn = edit ? this.live.step(edit, now, read, preset, now - this.follow.seen < 1000 ? this.follow.q : null) : look && this.follow.step(look, now, read);
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src); } catch { return; }
      this.framedAt = now;
      const under = edit && profileOf(edit);
      if (under) {
        this._drawUnder(under, rect, mirror, W, H, profileAmount(edit));
        this._drawLook(drawn, { x: 0, y: 1, w: 1, h: -1 }, false, W, H, 4);
      } else if (drawn) this._drawLook(drawn, rect, mirror, W, H);
      else this._drawFilter(preset, rect, mirror, W, H);
      return;
    }
    const ctx = this.ctx;
    ctx.save();
    ctx.filter = cssFilter(edit ? edit.profile : preset);
    if (mirror) { ctx.translate(W, 0); ctx.scale(-1, 1); }
    ctx.drawImage(src, rect.x * sw, rect.y * sh, rect.w * sw, rect.h * sh, 0, 0, W, H);
    ctx.restore();
  }

  /** Called when the camera is opened: blank the canvas and forget the picture the last table was baked for. */
  clear() {
    this.follow.reset(); this.live.reset();
    this.framedAt = -Infinity;
    this._dropWait();
    if (this.gl) { this.gl.clearColor(0.07, 0.07, 0.09, 1); this.gl.clear(this.gl.COLOR_BUFFER_BIT); }
    else this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }
}

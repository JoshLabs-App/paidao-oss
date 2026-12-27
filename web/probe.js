// Reads the finished picture back from the viewfinder a few times a second, small: the histogram,
// 过曝提示 and 对焦提示 (web/aids.js) are worked out from it. The canvas is copied into a texture, that
// is drawn into a small one, and its pixels are fetched. Every cell of the small one holds the colour of
// one real pixel (an average would hide what is blown out) and the finest detail anywhere in the cell,
// found at full size: a small copy of the picture looks sharp whether the picture is or not.
// It shares the viewfinder's WebGL context and leaves it as draw() expects it: the camera's frame in
// texture unit 0, nothing bound as the target. With WebGL 2 the page does not wait for the pixels: they
// are asked for on one frame and taken on a later one.
const FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D u_tex;
uniform vec2 u_px, u_cell;
uniform float u_detail;
varying vec2 v_uv;
float bright(vec2 p) { return dot(texture2D(u_tex, p).rgb, vec3(0.2126, 0.7152, 0.0722)); }
void main() {
  vec2 uv = vec2(v_uv.x, 1.0 - v_uv.y); // both the canvas and this copy begin at the bottom
  float best = 0.0;
  if (u_detail > 0.5) for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
    vec2 p = (floor((uv + ((vec2(float(i), float(j)) + 0.5) / 4.0 - 0.5) * u_cell) / u_px) + 0.5) * u_px;
    float c = bright(p), l = bright(p - vec2(u_px.x, 0.0)), r = bright(p + vec2(u_px.x, 0.0)), d = bright(p - vec2(0.0, u_px.y)), u = bright(p + vec2(0.0, u_px.y));
    // a slope and a bend at once: noise has bends without slopes, a blurred edge slopes without bends
    best = max(best, min(abs(l - r) + abs(u - d), abs(4.0 * c - l - r - u - d)));
  }
  gl_FragColor = vec4(texture2D(u_tex, (floor(uv / u_px) + 0.5) * u_px).rgb, min(best, 1.0));
}`;
/** Cells along the long side. */
const LONG = 256;

export class Probe {
  /** @param {import('./viewfinder.js').Viewfinder} vf one that has a WebGL context */
  constructor(vf) {
    this.vf = vf;
    const gl = this.gl = vf.gl, { p, u } = vf._program(gl, FS, ['u_tex', 'u_px', 'u_cell', 'u_detail']);
    gl.uniform1i(u.u_tex, 5);
    this.p = p; this.u = u;
    const texture = () => {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D, t);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      return t;
    };
    this.small = texture(); this.copy = texture();
    gl.activeTexture(gl.TEXTURE0);
    this.fbo = gl.createFramebuffer();
    const two = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    this.pbo = two ? gl.createBuffer() : null;
    this.W = this.H = this.w = this.h = 0;
    this.wait = this.got = null;
  }

  /** Ask for the picture that is on the canvas now. `detail`: also look for what is sharp. */
  ask(detail, now) {
    const gl = this.gl, { width: W, height: H } = this.vf.canvas, k = Math.min(1, LONG / Math.max(W, H));
    const w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k));
    this.drop();
    gl.activeTexture(gl.TEXTURE5);
    if (this.w !== w || this.h !== h) {
      gl.bindTexture(gl.TEXTURE_2D, this.small);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.small, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.w = w; this.h = h; this.px = new Uint8Array(w * h * 4);
      if (this.pbo) { gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo); gl.bufferData(gl.PIXEL_PACK_BUFFER, this.px.length, gl.STREAM_READ); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); }
    }
    gl.bindTexture(gl.TEXTURE_2D, this.copy);
    if (this.W !== W || this.H !== H) { gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGB, 0, 0, W, H, 0); this.W = W; this.H = H; } else gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, W, H);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.p);
    gl.uniform2f(this.u.u_px, 1 / W, 1 / H);
    gl.uniform2f(this.u.u_cell, 1 / w, 1 / h);
    gl.uniform1f(this.u.u_detail, detail ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (this.pbo) {
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, 0);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      this.wait = { sync: gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0), at: now };
      gl.flush();
    } else { gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, this.px); this.got = true; }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
  }

  /** The cells that were asked for, once they are there: {px: RGBA with the detail as A, last row first, w, h}, else null. */
  take(now) {
    const gl = this.gl, r = this.wait;
    if (r) {
      const state = now - r.at > 1000 ? gl.WAIT_FAILED : gl.clientWaitSync(r.sync, 0, 0);
      if (state === gl.TIMEOUT_EXPIRED) return null;
      this.drop();
      if (state === gl.WAIT_FAILED) return null;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.px);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    } else if (!this.got) return null;
    this.got = null;
    return { px: this.px, w: this.w, h: this.h };
  }
  get waiting() { return !!this.wait || !!this.got; }
  drop() { if (this.wait) this.gl.deleteSync(this.wait.sync); this.wait = this.got = null; }
}

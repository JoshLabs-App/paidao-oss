// 几何 on screen: the photo pulled straight (core/lrwarp.js) and cropped, drawn into a canvas.
// It does for a straightened photo what drawCrop in editor-view.js does for a plain one, and
// it is where 移除色差 puts red and blue back in line with green. With
// WebGL when there is one, fast enough to follow a slider; without, core/lrwarp.js warpPixels
// draws the same picture with plain arithmetic.
import { cropTransform, cropMatrix } from './core/lrgeom.js';
import { WARP_GLSL, warpUniforms, warpPixels } from './core/lrwarp.js';

const TEX_LONG = 4096; // the photo is kept at most this big on the graphics card
const VERT = 'attribute vec2 a; varying vec2 v_uv; void main() { v_uv = vec2((a.x + 1.0) / 2.0, (1.0 - a.y) / 2.0); gl_Position = vec4(a, 0.0, 1.0); }';
const FRAG = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 v_uv;
uniform sampler2D u_tex;
uniform vec2 u_size;
uniform vec3 u_mx;
uniform vec3 u_my;
uniform vec2 u_ca;
${WARP_GLSL}
void main() {
  vec2 p = wpPoint(vec2(dot(u_mx, vec3(v_uv, 1.0)), dot(u_my, vec3(v_uv, 1.0))));
  vec2 e = min(p, 1.0 - p) * u_size;
  float a = clamp(min(e.x, e.y) + 0.5, 0.0, 1.0);
  vec3 c = texture2D(u_tex, clamp(p, 0.0, 1.0)).rgb;
  // 移除色差: red and blue from where a picture that much bigger has them
  if (u_ca.x != 0.0) c.r = texture2D(u_tex, clamp(0.5 + (p - 0.5) * (1.0 + u_ca.x), 0.0, 1.0)).r;
  if (u_ca.y != 0.0) c.b = texture2D(u_tex, clamp(0.5 + (p - 0.5) * (1.0 + u_ca.y), 0.0, 1.0)).b;
  gl_FragColor = vec4(mix(vec3(1.0), c, a), 1.0);
}`;

let G; // undefined = not tried yet, null = this device cannot
function warper() {
  if (G !== undefined && !(G && G.gl.isContextLost())) return G;
  G = null;
  try {
    const canvas = document.createElement('canvas'), gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, preserveDrawingBuffer: true });
    if (!gl) return G;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null; };
    const vs = sh(gl.VERTEX_SHADER, VERT), fs = sh(gl.FRAGMENT_SHADER, FRAG), prog = gl.createProgram();
    if (!vs || !fs) return G;
    gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return G;
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(prog, 'a');
    gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const u = {};
    for (const n of ['u_tex', 'u_size', 'u_mx', 'u_my', 'u_ca', 'u_wp_m', 'u_wp_k']) u[n] = gl.getUniformLocation(prog, n);
    gl.uniform1i(u.u_tex, 0);
    const dims = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
    G = { canvas, gl, u, slots: [], maxTex: gl.getParameter(gl.MAX_TEXTURE_SIZE), max: Math.min(dims[0], dims[1], gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) };
  } catch { G = null; }
  return G;
}
/** The photo on the graphics card. Two are kept (the photo and its mended copy), each sent again only when `key` changes. */
function texture(g, source, key) {
  const gl = g.gl;
  let s = g.slots.find((x) => x.source === source);
  if (!s) {
    if (g.slots.length >= 2) gl.deleteTexture(g.slots.shift().tex);
    s = { source, key: null, tex: gl.createTexture(), w: 1, h: 1 };
    gl.bindTexture(gl.TEXTURE_2D, s.tex);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.LINEAR);
    g.slots.push(s);
  }
  gl.bindTexture(gl.TEXTURE_2D, s.tex);
  if (s.key !== key) {
    const k = Math.min(1, Math.min(TEX_LONG, g.maxTex) / Math.max(source.width, source.height));
    let img = source;
    if (k < 1) {
      img = document.createElement('canvas');
      img.width = Math.max(1, Math.round(source.width * k)); img.height = Math.max(1, Math.round(source.height * k));
      const x = img.getContext('2d');
      x.imageSmoothingQuality = 'high';
      x.drawImage(source, 0, 0, img.width, img.height);
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
    s.key = key; s.w = img.width; s.h = img.height;
  }
  return s;
}
/** Let go of the photos kept on the graphics card (when the editor closes a photo). */
export function releaseWarp() {
  if (!G) return;
  for (const s of G.slots) G.gl.deleteTexture(s.tex);
  G.slots = [];
  G.canvas.width = G.canvas.height = 1;
}

/**
 * Draw the straightened, cropped, turned picture into a canvas. Returns its scale, as drawCrop does.
 * @param source the photo, or its mended copy (an ImageBitmap or a canvas)
 * @param {string} key changes whenever `source` shows something else
 * @param wp core/lrwarp.js warpOf: what 几何 does to this photo (null: nothing)
 * @param [ca] 移除色差: core/lroptics.js measureFringe's answer for this photo
 */
export function drawWarped(canvas, source, key, crop, maxLong, wp, ca = null) {
  const sw = source.width, sh = source.height, { w, h, k } = cropTransform(crop, sw, sh, maxLong), m = cropMatrix(crop, sw, sh, maxLong);
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true }), g = warper();
  ctx.imageSmoothingQuality = 'high';
  if (g) {
    const s = texture(g, source, key), gl = g.gl;
    // the card halves a picture well and no further: when the finished picture is smaller than
    // that, draw it bigger here and let the canvas bring it down
    const f = Math.min(4, Math.max(1, 0.5 * (s.w / sw) / k)), rw = Math.round(w * f), rh = Math.round(h * f);
    if (rw <= g.max && rh <= g.max) {
      if (g.canvas.width !== rw || g.canvas.height !== rh) { g.canvas.width = rw; g.canvas.height = rh; }
      const wu = warpUniforms(wp);
      gl.viewport(0, 0, rw, rh);
      gl.uniform2f(g.u.u_size, s.w, s.h);
      gl.uniform3f(g.u.u_mx, m[0], m[2], m[4]); gl.uniform3f(g.u.u_my, m[1], m[3], m[5]);
      gl.uniform2f(g.u.u_ca, ca ? ca.r : 0, ca ? ca.b : 0);
      gl.uniformMatrix3fv(g.u.u_wp_m, false, wu.m); gl.uniform3f(g.u.u_wp_k, wu.k[0], wu.k[1], wu.k[2]);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      ctx.drawImage(g.canvas, 0, 0, rw, rh, 0, 0, w, h);
      return k;
    }
  }
  const f = Math.min(1, Math.max(w, h) * 2 / Math.max(sw, sh)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(sw * f)); c.height = Math.max(1, Math.round(sh * f));
  const x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high';
  x.drawImage(source, 0, 0, c.width, c.height);
  ctx.putImageData(new ImageData(warpPixels(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height, w, h, m, wp, ca), w, h), 0, 0);
  return k;
}

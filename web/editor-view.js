// The picture in the editor. Draws an edit live: the crop with a canvas, the step before the
// colour table on the CPU (only when it is needed, and kept until it changes), then the look in
// WebGL with the same shader text the camera uses (core/lrlook.js LOOK_GLSL). Without WebGL it
// draws a smaller picture with the plain-JS renderer. Also: pinch and double-tap to zoom, drag
// to move, press and hold to see the picture before the edit, swipe sideways for the next photo.
// 移除 comes first: the mended spots are put on a full-size copy of the photo (editor-heal.js),
// and everything else reads that copy. 人像 is laid over the crop next (editor-portrait.js). 蒙版 sits between the picture and the look, drawn by
// core/lrmask.js MASK_GLSL from small pictures of the masks' shapes (four of them, two to a
// texture) and, when a mask asks for 纹理, 锐化 or 减少杂色, a picture of the fine detail.
// WebGL promises eight textures at a time and all eight are in use: the picture before the edit
// takes turns with the picture itself.
// Sliders that bend to the picture read the photo's brightness spread, taken once from the whole
// photo as it was loaded (photoStats): the live view and the saved photo are given the same numbers.
import { LOOK_GLSL, lookLutTexture, lookBaseSize, lookStats } from './core/lrlook.js';
import { grainNoise } from './core/color.js';
import { newEdit, editKey } from './core/lredit.js';
import { compileEdit, prepKey, prepPixels, applyProfile, renderEdit, histogramOf, localBands } from './core/lrextra.js';
import { cropPixels, cropTransform, cropMatrix, applyAffine, invertAffine, cropEdited, DEFAULT_CROP } from './core/lrgeom.js';
import { MASK_GLSL, maskPlan, maskTexture, maskTextureKey, atlasSize } from './core/lrmask.js';
import { healCanvas, spotsKey } from './editor-heal.js';
import { spotPiece } from './core/lrheal.js';
import { shapeOf } from './core/lrshape.js';
import { warpOf, warpPoint, unwarpPoint, warpUniforms } from './core/lrwarp.js';
import { measureFringe } from './core/lroptics.js';
import { lensBlur, blurKey } from './core/lrblur.js';
import { drawWarped, releaseWarp } from './editor-warp.js';
import { retouch, portraitKey } from './editor-portrait.js';
import { Zoomable } from './zoom.js';
import { Dress, dressed } from './editor-dress.js';
import { frameLayout } from './core/lrframe.js';

const VIEW_LONG = 2048, PLAIN_LONG = 720;
const BASE_EVERY = 160; // ms between two small copies of a playing video (see paint)
const SETTLE = 260; // ms after the last change of a spot: then the whole picture is sent again (see paint)
const REST = 160; // ms a finger on a slider of a spot has to rest before a picture that must be worked out whole follows (see paint)

/**
 * The brightness spread of the whole photo (core/lrstats.js). Read from the photo's own pixels, not
 * from a small copy: the browser's scaling blurs across the cells lookStats averages, which moves the
 * colour table by a level or two. So a photo the camera saved with a preset comes out the same here
 * (the camera's photos are under VIEW_LONG; only larger ones are scaled down first).
 */
function photoStats(bmp) {
  const k = Math.min(1, VIEW_LONG / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, 0, 0, c.width, c.height);
  return lookStats(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
}

/**
 * Draw the cropped, turned, straightened picture into a canvas (see core/lrgeom.js). Returns its scale.
 * @param [wp] 几何 (core/lrwarp.js warpOf); key = a text that changes whenever `bmp` shows something else
 * @param [ca] 移除色差 (core/lroptics.js measureFringe)
 */
export function drawCrop(canvas, bmp, crop, maxLong, wp = null, key = '', ca = null) {
  if (wp || ca) return drawWarped(canvas, bmp, key, crop, maxLong, wp, ca);
  const { m, w, h, k } = cropTransform(crop, bmp.width, bmp.height, maxLong);
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
  ctx.drawImage(bmp, 0, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return k;
}

/** drawCrop for a picture that only changed inside `rects` (pixels of the canvas): only they are drawn again. m = cropTransform's. */
function patchCrop(canvas, bmp, m, rects) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.save();
  ctx.beginPath();
  for (const r of rects) ctx.rect(r.x, r.y, r.w, r.h);
  ctx.clip();
  ctx.imageSmoothingQuality = 'high';
  ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
  ctx.drawImage(bmp, 0, 0);
  ctx.restore();
}
/** Where the picture differs between two lists of 移除's spots: the pieces of the spots that came, went or changed, in the pixels of the cropped canvas. */
function spotRects(was, now, pw, ph, { m, w, h }) {
  const out = [];
  for (const s of [...was.filter((x) => !now.includes(x)), ...now.filter((x) => !was.includes(x))]) {
    const p = spotPiece(s, pw, ph), xs = [], ys = [];
    for (const [x, y] of [[p.x0, p.y0], [p.x0 + p.pw, p.y0], [p.x0, p.y0 + p.ph], [p.x0 + p.pw, p.y0 + p.ph]]) { xs.push(m[0] * x + m[2] * y + m[4]); ys.push(m[1] * x + m[3] * y + m[5]); }
    const x0 = Math.max(0, Math.floor(Math.min(...xs)) - 2), y0 = Math.max(0, Math.floor(Math.min(...ys)) - 2), x1 = Math.min(w, Math.ceil(Math.max(...xs)) + 2), y1 = Math.min(h, Math.ceil(Math.max(...ys)) + 2);
    if (x1 > x0 && y1 > y0) out.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }
  return out;
}

const VERT = 'attribute vec2 a; varying vec2 v_uv; void main() { v_uv = vec2((a.x + 1.0) / 2.0, (1.0 - a.y) / 2.0); gl_Position = vec4(a, 0.0, 1.0); }';
const FRAG = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 v_uv;
uniform sampler2D u_tex;
uniform sampler2D u_noise;
uniform vec2 u_size;
uniform float u_before;
uniform sampler2D u_mk_base;
uniform float u_mk_tint;
${LOOK_GLSL}
${MASK_GLSL}
void main() {
  vec3 c = texture2D(u_tex, v_uv).rgb;
  if (u_before < 0.5) {
    c = lrMasks(c, v_uv, dot(texture2D(u_mk_base, v_uv).rgb, MK_Y));
    float n = texture2D(u_noise, vec2(gl_FragCoord.x, u_size.y - gl_FragCoord.y) / 256.0).r - 0.5;
    c = lrLook(c, v_uv, u_size, n);
    c = mix(c, vec3(0.93, 0.17, 0.22), mk_shown * u_mk_tint); // where the chosen mask is
  }
  gl_FragColor = vec4(c, 1.0);
}`;

export class EditorView extends Zoomable {
  /** @param {HTMLElement} stage the area the picture sits in  @param {{hold?:(on:boolean)=>void, placed?:()=>void, swipe?:Pager|null}} [on] placed = the picture moved or changed size on screen;
   *   swipe = web/pager.js, or null while a sideways drag must not turn to another photo */
  constructor(stage, on = {}) {
    super(stage, on);
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'ed-canvas';
    stage.append(this.canvas);
    this.geo = document.createElement('canvas');   // the cropped picture
    this.small = document.createElement('canvas'); // a tiny copy, for the histogram and thumbnails
    this.baseC = document.createElement('canvas'); // the blurred copy the look reads
    this.healed = document.createElement('canvas'); // the photo with its spots mended (full size, made when needed)
    this.keys = {}; // this.tool = 蒙版 / 移除 while open
    this.initGl();
    this.dress = new Dress(this.canvas); // 文字 and 边框, over and under the canvas
    this.bindGestures();
    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe(stage);
  }

  initGl() {
    let gl = null;
    try { gl = this.canvas.getContext('webgl', { alpha: false, antialias: false, preserveDrawingBuffer: true }); } catch { /* no WebGL */ }
    if (gl) {
      const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null; };
      const vs = sh(gl.VERTEX_SHADER, VERT), fs = sh(gl.FRAGMENT_SHADER, FRAG), prog = gl.createProgram();
      if (vs && fs) { gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog); }
      if (!vs || !fs || !gl.getProgramParameter(prog, gl.LINK_STATUS)) gl = null;
      else {
        gl.useProgram(prog);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const a = gl.getAttribLocation(prog, 'a');
        gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        this.u = {};
        for (const n of ['u_tex', 'u_noise', 'u_size', 'u_before', 'u_lr_lut', 'u_lr_base', 'u_lr_n', 'u_lr_p', 'u_mk_a1', 'u_mk_a2', 'u_mk_det', 'u_mk_e', 'u_mk_base', 'u_mk_n', 'u_mk_show', 'u_mk_tint', 'u_mk_mx', 'u_mk_my', 'u_mk_v', 'u_mk_r', 'u_wp_m', 'u_wp_k']) this.u[n] = gl.getUniformLocation(prog, n);
        const tex = (unit, repeat) => {
          const t = gl.createTexture();
          gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
          for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
          for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, repeat ? gl.NEAREST : gl.LINEAR);
          return t;
        };
        this.tex = { raw: tex(0), src: tex(0), noise: tex(1, true), lut: tex(2), base: tex(3), det: tex(4), mk1: tex(5), mk2: tex(6), mkBase: tex(7) };
        for (const unit of [4, 5, 6, 7]) { gl.activeTexture(gl.TEXTURE0 + unit); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(unit === 4 ? [128, 128, 128, 255] : [255, 255, 255, 255])); }
        gl.uniform1i(this.u.u_tex, 0); gl.uniform1i(this.u.u_mk_det, 4); gl.uniform1i(this.u.u_mk_a1, 5); gl.uniform1i(this.u.u_mk_a2, 6); gl.uniform1i(this.u.u_mk_base, 7);
        const noise = new Uint8Array(256 * 256);
        for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) noise[y * 256 + x] = Math.round((grainNoise(x, y) + 0.5) * 255);
        gl.activeTexture(gl.TEXTURE1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 256, 256, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, noise);
        gl.uniform1i(this.u.u_noise, 1); gl.uniform1i(this.u.u_lr_lut, 2); gl.uniform1i(this.u.u_lr_base, 3);
        this.maxLong = Math.min(VIEW_LONG, gl.getParameter(gl.MAX_TEXTURE_SIZE));
      }
    }
    this.gl = gl;
    if (!gl) { // a canvas that was asked for WebGL cannot draw in 2D: take a fresh one
      const c = document.createElement('canvas');
      c.className = 'ed-canvas';
      this.canvas.replaceWith(c); this.canvas = c; this.maxLong = PLAIN_LONG;
    }
  }

  /** @param {ImageBitmap|HTMLCanvasElement} bmp the photo as it was shot */
  /** @param out {w, h}: draw it at this size instead of its own (a video: videoSize in core/lrvideo.js) */
  setPicture(bmp, out = null) { releaseWarp(); this.bmp = bmp; this.out = bmp && this.gl ? out : null; this.live = ''; this.lookOf = null; this.baseAt = 0; this.ca = undefined; this.soft = null; this.stats = bmp ? photoStats(bmp) : null; this.keys = {}; this.healed.width = this.healed.height = 0; this.healedSpots = []; this.shown = []; this.stale = this.moving = false; clearTimeout(this.settle); this.resetZoom(); }
  /** 移除色差: how far red and blue are off in this photo (measured once), or null when it is off or there is nothing to put right. */
  fringe(edit) {
    if (!this.bmp || !edit?.s?.AutoLateralCA) return null;
    if (this.ca === undefined) {
      const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
      this.ca = measureFringe(this.bmp.width, this.bmp.height, (x, y, side) => {
        if (c.width !== side) c.width = c.height = side;
        g.drawImage(this.bmp, x, y, side, side, 0, 0, side, side);
        return g.getImageData(0, 0, side, side).data;
      });
    }
    return this.ca;
  }
  /** The picture everything is drawn from: the photo, or its copy with these spots mended. */
  source(spots) {
    if (!spots?.length) return this.bmp;
    const key = spotsKey(spots);
    if (this.keys.heal !== key) { healCanvas(this.healed, this.bmp, spots, this.healedSpots); this.healedSpots = spots; this.keys.heal = key; }
    return this.healed;
  }

  /**
   * Draw an edit (on the next frame; calls in between are merged).
   * @param {{before?:boolean, whole?:boolean, mask?:string|null}} [o] before = the picture without the edit;
   *   whole = the whole turned picture, not cropped (while 裁剪 is open); mask = the id of a mask to show in red
   */
  draw(edit, o = {}) {
    this.want = { edit, before: !!o.before, whole: !!o.whole, mask: o.mask || null };
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.paint(); this.paintDress(); });
  }

  /** 文字 and 边框 (not while 裁剪 shows the whole picture). */
  paintDress() {
    if (!this.bmp || !this.want) return;
    const { edit, before, whole } = this.want, f = edit.frame;
    this.dress.draw(this.canvas, edit, { off: whole, before, drawn: f?.colour === 'photo' ? `${editKey(newEdit({ ...edit, texts: [], frame: null }))}|${before}` : '' });
    const key = !whole && f ? JSON.stringify(f) : '';
    if (key !== this.keys.dress) { this.keys.dress = key; this.layout(); }
    this.on.placed?.();
  }
  /** The picture with its border, in the canvas's pixels: W × H, the picture's corner at x, y. */
  outer() { return frameLayout(this.want && !this.want.whole ? this.want.edit.frame : null, this.canvas.width, this.canvas.height); }
  /**
   * The picture itself shows something new: a video's next frame (web/editor-video.js; the picture is
   * the <video> then). Draw it with the edit that is on. `playing` = more frames follow at once: the
   * frame goes straight to the graphics card, and the copy the processor reads (for the histogram, the
   * small pictures, the 吸管) is only made again by the next frame that stands still.
   */
  frame(playing = false) {
    if (!this.bmp || !this.want) return;
    this.live = playing ? 'play' : 'still';
    if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.paint(); });
  }

  cropFor({ edit, whole }) { return whole ? { ...DEFAULT_CROP, rot: edit.crop.rot, flipH: edit.crop.flipH } : edit.crop; }

  paint() {
    const want = this.want;
    if (!this.bmp || !want) return;
    const { edit, before } = want, crop = this.cropFor(want), k = this.keys;
    const spots = before ? [] : edit.spots, photo = [this.bmp.width, this.bmp.height], wp = warpOf(edit, photo[0], photo[1]);
    const ca = before ? null : this.fringe(edit);
    const geoKey = `${JSON.stringify(crop)}|${spotsKey(spots)}|${wp ? wp.key : ''}|${ca ? `${ca.r},${ca.b}` : ''}`;
    const faces = before ? [] : edit.portrait, skinKey = portraitKey(faces);
    const live = this.live; this.live = '';
    // between two frames of a video the edit is the same one: its colour table is not worked out again
    const lk = live && this.lookOf?.edit === edit && this.lookOf.whole === want.whole ? this.lookOf
      : (this.lookOf = { edit, whole: want.whole, look: compileEdit(edit, this.stats), pk: prepKey(edit), bk: blurKey(edit) });
    const quick = live === 'play' && !!this.gl && !before && k.geo === geoKey && !lk.pk && !lk.bk && !skinKey && !wp && !ca && !spots.length && !cropEdited(crop);
    // 移除: when nothing but the spots changed, only their pieces are drawn again and sent to the graphics card.
    // (Sending the whole picture takes 50–100 ms on a phone: a slider of a spot moved in ten steps a second.)
    const rest = `${JSON.stringify(crop)}|${wp ? wp.key : ''}|${ca ? `${ca.r},${ca.b}` : ''}`;
    const spotsOnly = !live && !before && !!this.gl && !this.stale && k.geo !== geoKey && k.rest === rest;
    const mend = spotsOnly && !wp && !ca && !lk.pk && !lk.bk && !skinKey && k.prep === `${lk.pk}|${skinKey}|${lk.bk}`;
    if (mend) {
      const t = cropTransform(crop, photo[0], photo[1], this.maxLong), rects = spotRects(this.shown, spots, photo[0], photo[1], t);
      patchCrop(this.geo, this.source(spots), t.m, rects);
      const gl = this.gl, g2 = this.geo.getContext('2d', { willReadFrequently: true });
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex.src);
      for (const r of rects) gl.texSubImage2D(gl.TEXTURE_2D, 0, r.x, r.y, gl.RGB, gl.UNSIGNED_BYTE, g2.getImageData(r.x, r.y, r.w, r.h));
      k.geo = geoKey; this.shown = spots;
      // what is made from the whole picture (its small blurred copies, the picture for 修改前) follows when the finger rests
      clearTimeout(this.settle);
      this.settle = setTimeout(() => { this.stale = true; this.paint(); }, SETTLE);
    } else if (spotsOnly && this.moving) {
      // 配置文件, 细节, 去边, 模糊, 几何 or 人像 are on: the whole picture has to be worked out again, 100 ms and more on a phone.
      // While a slider of a spot is dragged (this.moving, set by web/editor.js) the picture waits until the finger rests or lifts;
      // the spot's circle on the photo follows at once.
      clearTimeout(this.settle);
      this.settle = setTimeout(() => { this.moving = false; this.paint(); }, REST);
    } else if (k.geo !== geoKey || this.stale || (live && !quick)) {
      const moved = k.geo !== geoKey;
      this.scale = drawCrop(this.geo, this.source(spots), crop, this.maxLong, wp, spotsKey(spots), ca);
      k.geo = geoKey; k.rest = rest; this.shown = spots; this.stale = false; clearTimeout(this.settle);
      k.skin = ''; this.bare = []; k.prep = k.raw = k.small = k.soft = null;
      const cw = this.out ? this.out.w : this.geo.width, ch = this.out ? this.out.h : this.geo.height;
      if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }
      if (moved) this.layout();
    }
    if (k.skin !== skinKey) { // 人像: only the faces' own pixels change
      this.bare = retouch(this.geo, cropTransform(crop, photo[0], photo[1], this.maxLong).m, this.source(edit.spots), spotsKey(edit.spots), faces, this.bare, wp);
      k.skin = skinKey;
    }
    const w = this.geo.width, h = this.geo.height, shape = shapeOf(faces, photo[0], photo[1]);
    const look = lk.look;
    if (want.whole) look.p[8] = 0; // 晕影 belongs to the finished crop, not to the whole picture
    if (!this.gl) {
      const img = this.geo.getContext('2d').getImageData(0, 0, w, h);
      if (!before) renderEdit(img.data, w, h, edit, { scale: this.scale, look, photo, crop });
      this.canvas.getContext('2d').putImageData(img, 0, 0);
      return;
    }
    const gl = this.gl;
    const upload = (unit, source) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, source); };
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, before ? this.tex.raw : this.tex.src);
    if (before) {
      if (k.raw !== geoKey) { upload(0, this.geo); k.raw = geoKey; }
    } else {
      const { pk, bk } = lk, prepAt = `${pk}|${skinKey}|${bk}`;
      if (quick) { // a playing video: the frame as it comes
        upload(0, this.bmp);
        // Its very small copy for 高光 / 阴影 has to come back from the graphics card: on a slow phone that
        // takes longer than the frame itself (Pixel XL, 1440 × 1920: 60 ms). So only when the edit reads
        // it, and a few times a second: what it holds (the picture, very blurred) changes slowly.
        const now = performance.now();
        if (look.base && !(now - this.baseAt < BASE_EVERY)) {
          const bc = this.baseC;
          bc.width = 64; bc.height = 64;
          const bx = bc.getContext('2d');
          bx.imageSmoothingQuality = 'high';
          bx.drawImage(this.bmp, 0, 0, 64, 64);
          upload(7, bc);
          k.baseSize = ''; this.baseAt = now;
        }
        k.prep = prepAt;
      } else if (k.prep !== prepAt) {
        let source = this.geo;
        if (pk || bk) {
          const img = this.geo.getContext('2d').getImageData(0, 0, w, h);
          if (bk) { // 模糊 is kept, so that a 细节 slider does not have to wait for it
            const softAt = `${bk}|${skinKey}`;
            if (k.soft === softAt && this.soft) img.data.set(this.soft);
            else { lensBlur(img.data, w, h, edit, { scale: this.scale, photo, crop }); this.soft = new Uint8ClampedArray(img.data); k.soft = softAt; }
          }
          if (pk) prepPixels(img.data, w, h, edit, { scale: this.scale });
          source = img;
        }
        upload(0, source);
        // the blurred copy for 高光 / 阴影: the same picture, very small
        const bc = this.baseC;
        bc.width = 64; bc.height = 64;
        const bx = bc.getContext('2d');
        bx.imageSmoothingQuality = 'high';
        if (pk) { const t = document.createElement('canvas'); t.width = w; t.height = h; t.getContext('2d').putImageData(source, 0, 0); bx.drawImage(t, 0, 0, 64, 64); } else bx.drawImage(this.geo, 0, 0, 64, 64);
        upload(7, bc); // 蒙版's 清晰度 reads it too
        k.prep = prepAt; k.baseSize = '';
      }
      const bs = lookBaseSize(look, w, h), bsKey = bs ? `${bs.w}x${bs.h}` : '';
      if (bs && k.baseSize !== bsKey) {
        const t = document.createElement('canvas');
        t.width = bs.w; t.height = bs.h;
        const tx = t.getContext('2d');
        tx.imageSmoothingQuality = 'high';
        tx.drawImage(this.baseC, 0, 0, bs.w, bs.h);
        upload(3, t);
        k.baseSize = bsKey;
      }
      if (k.lut !== lk) {
        const lut = lookLutTexture(look);
        gl.activeTexture(gl.TEXTURE2);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, lut.width, lut.height, 0, gl.RGB, gl.UNSIGNED_BYTE, lut.data);
        k.lut = lk;
      }
      gl.uniform1f(this.u.u_lr_n, look.n);
      gl.uniform4fv(this.u.u_lr_p, look.p);
      // 蒙版: the shapes as small pictures (each made again only when a shape in it changes), the sliders as numbers
      const plan = maskPlan(edit.masks);
      if (plan) {
        const at = atlasSize(photo[0], photo[1]), size = `${at.w}x${at.h}`;
        if (k.mkSize !== size) { // room for four pictures: two in each texture, one above the other
          for (const unit of [5, 6]) { gl.activeTexture(gl.TEXTURE0 + unit); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, at.w, at.h * 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); }
          k.mkSize = size; k.mk0 = k.mk1 = k.mk2 = k.mk3 = null;
        }
        for (let tile = 0; tile * 2 < plan.n; tile++) {
          const key = maskTextureKey(plan, tile, shape);
          if (k[`mk${tile}`] === key) continue;
          const t = maskTexture(plan, tile, photo[0], photo[1], shape);
          gl.activeTexture(gl.TEXTURE5 + (tile >> 1));
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, (tile & 1) * t.h, t.w, t.h, gl.RGBA, gl.UNSIGNED_BYTE, t.data);
          k[`mk${tile}`] = key;
        }
        gl.uniform1f(this.u.u_mk_e, 0.5 / at.h);
        const detKey = plan.det.some(Boolean) ? `${plan.det}|${prepAt}|${geoKey}` : k.det;
        if (k.det !== detKey) { // 纹理, 锐化, 减少杂色 in a mask: the fine detail of the picture, as a picture
          const img = this.geo.getContext('2d').getImageData(0, 0, w, h), d = img.data;
          if (pk) prepPixels(d, w, h, edit, { scale: this.scale });
          const b = localBands(d, w, h, this.scale, plan.det);
          for (let i = 0, j = 0; i < w * h; i++, j += 4) { d[j] = b.tex ? b.tex[i] : 128; d[j + 1] = b.sharp ? b.sharp[i] : 128; d[j + 2] = b.noise ? b.noise[i] : 128; }
          gl.activeTexture(gl.TEXTURE4);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(d.buffer, d.byteOffset, d.length));
          k.det = detKey;
        }
        const m = cropMatrix(crop, photo[0], photo[1], this.maxLong);
        const wu = warpUniforms(wp);
        gl.uniform3f(this.u.u_mk_mx, m[0], m[2], m[4]); gl.uniform3f(this.u.u_mk_my, m[1], m[3], m[5]);
        gl.uniformMatrix3fv(this.u.u_wp_m, false, wu.m); gl.uniform3f(this.u.u_wp_k, wu.k[0], wu.k[1], wu.k[2]);
        gl.uniform4fv(this.u.u_mk_v, plan.v); gl.uniform4fv(this.u.u_mk_r, plan.r);
      }
      const shown = plan && want.mask ? plan.list.findIndex((x) => x.id === want.mask) : -1;
      gl.uniform1i(this.u.u_mk_n, plan ? plan.n : 0);
      gl.uniform1i(this.u.u_mk_show, shown);
      gl.uniform1f(this.u.u_mk_tint, shown < 0 ? 0 : 0.55);
    }
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.uniform1f(this.u.u_before, before ? 1 : 0);
    gl.uniform2f(this.u.u_size, this.canvas.width, this.canvas.height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** A small copy of the cropped picture, unedited: RGBA pixels, long side `long`. */
  smallPixels(edit, long = 120, square = false) {
    if (!this.bmp) return null;
    const wp = warpOf(edit, this.bmp.width, this.bmp.height), sk = spotsKey(edit.spots);
    const c = this.small, key = `${JSON.stringify(edit.crop)}|${long}|${square}|${sk}|${wp ? wp.key : ''}`, bmp = this.source(edit.spots);
    if (this.keys.small !== key) {
      if (square) {
        const t = document.createElement('canvas');
        drawCrop(t, bmp, edit.crop, long * 2, wp, sk);
        const side = Math.min(t.width, t.height);
        c.width = c.height = long;
        c.getContext('2d', { willReadFrequently: true }).drawImage(t, (t.width - side) / 2, (t.height - side) / 2, side, side, 0, 0, long, long);
      } else drawCrop(c, bmp, edit.crop, long, wp, sk);
      this.keys.small = key;
    }
    return c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height);
  }
  /** Counts per brightness level of the edited picture (r, g, b) and of the unedited one (l0, for 自动). */
  histogram(edit) {
    const img = this.smallPixels(edit, 120);
    if (!img) return null;
    const l0 = histogramOf(img.data).l;
    renderEdit(img.data, img.width, img.height, edit, { scale: img.width / (this.geo.width || img.width) * (this.scale || 1), stats: this.stats, photo: [this.bmp.width, this.bmp.height] });
    return { ...histogramOf(img.data), l0 };
  }
  /** A square thumbnail of the picture with some edit on it, as a canvas. */
  thumb(edit, size = 96) {
    const img = this.smallPixels(edit, size, true);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    if (!img) return c;
    const p = cropPixels(edit.crop, this.bmp.width, this.bmp.height), side = Math.min(p.W, p.H); // the middle square of the crop, for the masks
    renderEdit(img.data, size, size, edit, { scale: size / Math.max(this.bmp.width, this.bmp.height), stats: this.stats, photo: [this.bmp.width, this.bmp.height], crop: { ...edit.crop, w: side / p.ow, h: side / p.oh } });
    c.getContext('2d').putImageData(img, 0, 0);
    return c;
  }
  /** The finished photo at full size, drawn the way the saved file is (plain JS, exact), with the live view's stats. */
  finished(edit, maxLong = 4096) {
    const c = document.createElement('canvas');
    const wp = warpOf(edit, this.bmp.width, this.bmp.height), scale = drawCrop(c, this.source(edit.spots), edit.crop, maxLong, wp, spotsKey(edit.spots), this.fringe(edit)), ctx = c.getContext('2d');
    if (edit.portrait.length) retouch(c, cropTransform(edit.crop, this.bmp.width, this.bmp.height, maxLong).m, this.source(edit.spots), spotsKey(edit.spots), edit.portrait, [], wp, true);
    const img = ctx.getImageData(0, 0, c.width, c.height);
    renderEdit(img.data, c.width, c.height, edit, { scale, stats: this.stats, photo: [this.bmp.width, this.bmp.height] });
    ctx.putImageData(img, 0, 0);
    return dressed(c, edit);
  }

  // ---------- where the picture sits on screen ----------
  /** Fit the picture in the stage. While 裁剪 is open (free), the crop tool places the canvas itself. */
  layout() {
    if (this.free || !this.canvas.width) return;
    const sw = this.stage.clientWidth, sh = this.stage.clientHeight, o = this.outer(), f = Math.min(sw / o.W, sh / o.H) || 1, left = (sw - o.W * f) / 2, top = (sh - o.H * f) / 2;
    this.fit = f;
    const put = (el, x, y, w, h) => { const s = el.style; s.width = `${w * f}px`; s.height = `${h * f}px`; s.left = `${left + x * f}px`; s.top = `${top + y * f}px`; s.transformOrigin = `${(o.W / 2 - x) * f}px ${(o.H / 2 - y) * f}px`; };
    put(this.dress.back, 0, 0, o.W, o.H);
    for (const el of [this.canvas, this.dress.words]) put(el, o.x, o.y, this.canvas.width, this.canvas.height);
    this.applyZoom();
  }
  setFree(on) { this.free = on; this.locked = on; if (!on) { this.resetZoom(); this.layout(); } }
  /** Everything that is moved and enlarged as one. */
  get layers() { return [this.dress.back, this.canvas, this.dress.words]; }

  // ---------- between the screen and the photo (for 蒙版 and 移除) ----------
  /** From a place in the picture on screen (fractions) to the place in the photo (fractions). */
  placeMatrix() { return cropMatrix(this.cropFor(this.want), this.bmp.width, this.bmp.height, this.maxLong); }
  /** A point on screen → its place in the photo, as fractions (may lie outside 0..1). */
  toPhoto(x, y) {
    const r = this.canvas.getBoundingClientRect(), p = warpPoint(this.warp(), ...applyAffine(this.placeMatrix(), (x - r.left) / r.width, (y - r.top) / r.height)), shape = this.shape();
    return shape ? shape.at(...p) : p;
  }
  /** 几何 as it is drawn now (the photo is pulled straight before it is cropped). */
  warp() { return warpOf(this.want.edit, this.bmp.width, this.bmp.height); }
  /** 瘦脸 and 大眼 as they are drawn now. */
  shape() { return shapeOf(this.want.edit.portrait, this.bmp.width, this.bmp.height); }
  /** A place in the photo → the point in the stage, in its own pixels. */
  toStage(u, v) {
    const shape = this.shape();
    if (shape) [u, v] = shape.back(u, v);
    const r = this.canvas.getBoundingClientRect(), s = this.stage.getBoundingClientRect(), [a, b] = applyAffine(invertAffine(this.placeMatrix()), ...unwarpPoint(this.warp(), u, v));
    return [r.left - s.left + a * r.width, r.top - s.top + b * r.height];
  }
  /** Screen pixels a pixel of the photo. */
  photoScale() { return this.canvas.getBoundingClientRect().width / (this.geo.width || 1) * (this.scale || 1); }
  /** The colour of the picture at a point on screen, before the look (0..255), or null outside it. */
  sample(x, y, edit) {
    const r = this.canvas.getBoundingClientRect(), w = this.geo.width, h = this.geo.height;
    const px = Math.floor((x - r.left) / r.width * w), py = Math.floor((y - r.top) / r.height * h);
    if (px < 0 || py < 0 || px >= w || py >= h) return null;
    const x0 = Math.min(w - 5, Math.max(0, px - 2)), y0 = Math.min(h - 5, Math.max(0, py - 2)), n = Math.min(5, w), m = Math.min(5, h);
    const img = this.geo.getContext('2d').getImageData(x0, y0, n, m), c = [0, 0, 0];
    applyProfile(img.data, n, m, edit); // the filter under the sliders comes first; the masks see its colours
    for (let j = 0; j < img.data.length; j += 4) for (let i = 0; i < 3; i++) c[i] += img.data[j + i];
    return c.map((v) => Math.round(v / (n * m)));
  }
  /** The whole photo, small, with its spots mended: RGBA pixels (for finding where to copy from). */
  photoSmall(spots, long = 320) {
    const key = `${spotsKey(spots)}|${long}`;
    if (this.keys.photoSmall !== key) {
      const k = Math.min(1, long / Math.max(this.bmp.width, this.bmp.height)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(this.bmp.width * k)); c.height = Math.max(1, Math.round(this.bmp.height * k));
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(this.source(spots), 0, 0, c.width, c.height);
      this.smallPhoto = g.getImageData(0, 0, c.width, c.height); this.keys.photoSmall = key;
    }
    return this.smallPhoto;
  }
  dispose() { cancelAnimationFrame(this.raf); clearTimeout(this.settle); this.ro.disconnect(); this.bmp = null; this.stats = null; this.want = null; this.keys = {}; }
}

/**
 * The finished photo of an edit, for a photo that is not the one on the page: 批量 (web/batch.js) makes one
 * after another. What finished() reads of a view, and no more: nothing is put on screen.
 */
export function printPhoto(bmp, edit) {
  releaseWarp(); // it keeps the last photo it has straightened
  const one = Object.assign(Object.create(EditorView.prototype), { bmp, stats: photoStats(bmp), healed: document.createElement('canvas'), keys: {} });
  try { return one.finished(edit); } finally { releaseWarp(); }
}

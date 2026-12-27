// 证件照: where to crop, how to cut the person out, and what is wrong with the picture. Everything is
// worked out on the phone from the photo itself; no pixel of the face is drawn anew.
// The sizes and rules are core/idspecs.js. Lengths there are millimetres.

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const at = (p, w, h) => ({ x: p.x * w, y: p.y * h });

/** MediaPipe's 478 face points → what an ID photo needs, in pixels of a w×h picture. */
export function readIdFace({ points, shapes = [] }, w, h) {
  const p = (i) => at(points[i], w, h), eyeA = p(33), eyeB = p(263), chin = p(152), top = p(10), nose = p(1), left = p(234), right = p(454);
  const roll = Math.atan2(eyeB.y - eyeA.y, eyeB.x - eyeA.x), c = Math.cos(-roll), s = Math.sin(-roll);
  const flat = (q) => q.x * c - q.y * s; // along the line of the eyes
  const a = Math.abs(flat(nose) - flat(left)), b = Math.abs(flat(right) - flat(nose));
  const shape = (n) => shapes.find((x) => x.categoryName === n)?.score ?? 0;
  return {
    roll, chin, top, eyes: { x: (eyeA.x + eyeB.x) / 2, y: (eyeA.y + eyeB.y) / 2 }, centre: { x: (left.x + right.x) / 2, y: (top.y + chin.y) / 2 },
    size: Math.hypot(chin.x - top.x, chin.y - top.y), width: Math.hypot(right.x - left.x, right.y - left.y),
    turn: (b - a) / (a + b || 1), // 0 = straight at the camera
    closed: Math.max(shape('eyeBlinkLeft'), shape('eyeBlinkRight')), smile: Math.max(shape('mouthSmileLeft'), shape('mouthSmileRight')), open: shape('jawOpen'),
  };
}

/** The top of the head, hair included: the first row over the face where the person begins. */
export function crownOf(alpha, w, h, face) {
  const x0 = Math.max(0, Math.round(face.centre.x - face.width * 0.3)), x1 = Math.min(w, Math.round(face.centre.x + face.width * 0.3)), need = Math.max(2, (x1 - x0) * 0.12);
  let y = clamp(Math.round(face.top.y), 0, h - 1);
  for (; y > 0; y--) { // upwards from the forehead, so something above the head does not count
    let n = 0;
    for (let x = x0; x < x1; x++) if (alpha[(y - 1) * w + x] > 0.5) n++;
    if (n < need) break;
  }
  return Math.min(y, face.top.y);
}

/** The crop for a size: {x, y, w, h, scale} in pixels of the picture; scale = pixels a millimetre. */
export function idCrop(spec, crown, chin, centreX) {
  const scale = (chin - crown) / spec.head, w = spec.w * scale, h = spec.h * scale;
  return { x: centreX - w / 2, y: crown - spec.top * scale, w, h, scale };
}

function boxBlur(src, w, h, r) { // mean over (2r+1)², edges repeat what there is
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  const line = (from, to, start, step, n) => {
    let sum = 0, count = 0;
    for (let i = 0; i <= Math.min(r, n - 1); i++) { sum += from[start + i * step]; count++; }
    for (let i = 0; i < n; i++) {
      to[start + i * step] = sum / count;
      if (i + r + 1 < n) { sum += from[start + (i + r + 1) * step]; count++; }
      if (i - r >= 0) { sum -= from[start + (i - r) * step]; count--; }
    }
  };
  for (let y = 0; y < h; y++) line(src, tmp, y * w, 1, w);
  for (let x = 0; x < w; x++) line(tmp, out, x, w, h);
  return out;
}

/**
 * The model's edge is coarse (256 pixels across). A guided filter pulls it onto the edges that are in
 * the photo, so hair and shoulders are cut where they really end. rgba: w×h pixels; alpha: 0..1.
 */
export function refineAlpha(rgba, alpha, w, h, r = Math.max(3, Math.round(Math.max(w, h) / 160)), eps = 0.002) {
  const out = new Float32Array(w * h), near = nearColours(rgba, alpha, w, h, r * 3);
  // in strips, each with the rows around it that its two blurs reach: a phone has no room for ten copies of the picture
  for (let y0 = 0; y0 < h; y0 += STRIP) {
    const from = Math.max(0, y0 - 2 * r - 1), to = Math.min(h, y0 + STRIP + 2 * r + 1), n = w * (to - from), at = from * w, H = to - from;
    const g = new Float32Array(n), gg = new Float32Array(n), ga = new Float32Array(n), al = alpha.subarray(at, at + n);
    for (let i = 0, j = at * 4; i < n; i++, j += 4) { const v = (rgba[j] * 0.299 + rgba[j + 1] * 0.587 + rgba[j + 2] * 0.114) / 255; g[i] = v; gg[i] = v * v; ga[i] = v * al[i]; }
    const mg = boxBlur(g, w, H, r), ma = boxBlur(al, w, H, r), mgg = boxBlur(gg, w, H, r), mga = boxBlur(ga, w, H, r);
    for (let i = 0; i < n; i++) { const k = (mga[i] - mg[i] * ma[i]) / (mgg[i] - mg[i] * mg[i] + eps); gg[i] = k; ga[i] = ma[i] - k * mg[i]; }
    const mk = boxBlur(gg, w, H, r), mb = boxBlur(ga, w, H, r);
    for (let y = y0; y < Math.min(h, y0 + STRIP); y++) for (let x = 0; x < w; x++) {
      const o = y * w + x, i = o - at;
      let v = clamp((mk[i] * g[i] + mb[i] - 0.22) / 0.62, 0, 1); // a faint haze is background, nearly solid is solid
      if (alpha[o] >= 0.03 && alpha[o] <= 0.97) v = byColour(near, rgba, x, y, o * 4, v);
      // never far from what the model says: dark things behind dark hair would come along otherwise
      out[o] = clamp(v, clamp((alpha[o] - 0.8) * 5, 0, 1), clamp((alpha[o] - 0.1) * 2.6, 0, 1));
    }
  }
  return out;
}
const STRIP = 160, SMALL = 4; // rows at a time; colours of a neighbourhood are worked out on a picture this many times smaller

/**
 * Mean colour around each place, counting only what `weight(i)` says (0..1), on a picture SMALL times smaller.
 * @returns {(x:number, y:number, to:number[]) => number} fills `to` with r, g, b and answers how much there was to count (0..1)
 */
function coloursAround(rgba, weight, w, h, r) {
  const sw = Math.ceil(w / SMALL), sh = Math.ceil(h / SMALL), raw = [0, 1, 2, 3].map(() => new Float32Array(sw * sh));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, a = weight(i);
    if (!a) continue;
    const q = (y / SMALL | 0) * sw + (x / SMALL | 0);
    for (let c = 0; c < 3; c++) raw[c][q] += rgba[i * 4 + c] * a;
    raw[3][q] += a;
  }
  const mean = raw.map((v) => boxBlur(v, sw, sh, Math.max(1, Math.round(r / SMALL)))), got = [0, 0, 0, 0];
  return (x, y, to) => {
    const u = clamp((x + 0.5) / SMALL - 0.5, 0, sw - 1), v = clamp((y + 0.5) / SMALL - 0.5, 0, sh - 1), a = u | 0, b = v | 0, fu = u - a, fv = v - b, q = b * sw + a, dx = a < sw - 1 ? 1 : 0, dy = b < sh - 1 ? sw : 0;
    for (let c = 0; c < 4; c++) { const m = mean[c]; got[c] = (m[q] * (1 - fu) + m[q + dx] * fu) * (1 - fv) + (m[q + dy] * (1 - fu) + m[q + dy + dx] * fu) * fv; }
    for (let c = 0; c < 3; c++) to[c] = got[3] > 0 ? got[c] / got[3] : 0;
    return got[3] / (SMALL * SMALL);
  };
}
const nearColours = (rgba, alpha, w, h, r) => [(a) => a > 0.95, (a) => a < 0.05].map((is) => coloursAround(rgba, (i) => (rgba[i * 4 + 3] >= 250 && is(alpha[i]) ? 1 : 0), w, h, r));

/** Along the edge: v, moved towards what the pixel's colour says, as the person's and the background's are close by. Not where the two look alike. */
const front = [0, 0, 0], back = [0, 0, 0];
function byColour([person, behind], rgba, x, y, j, v) {
  if (person(x, y, front) < 0.02 || behind(x, y, back) < 0.02) return v;
  let dot = 0, len = 0;
  for (let c = 0; c < 3; c++) { const d = front[c] - back[c]; dot += (rgba[j + c] - back[c]) * d; len += d * d; }
  return v + (clamp((dot / (len || 1) - 0.15) / 0.7, 0, 1) - v) * 0.75 * len / (len + 2500);
}

/** Only the person whose face it is: whatever is not joined to them (someone behind) becomes background, in place. */
export function onlyThisPerson(alpha, w, h, face) {
  const seen = new Uint8Array(w * h), todo = [Math.round(face.centre.y) * w + Math.round(face.centre.x)];
  seen[todo[0]] = 1;
  while (todo.length) {
    const i = todo.pop(), x = i % w;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < seen.length && !seen[j] && alpha[j] > 0.02) { seen[j] = 1; todo.push(j); }
  }
  for (let i = 0; i < seen.length; i++) if (!seen[i]) alpha[i] = 0;
}

/** Puts a plain colour behind the person, in place. The old background's tint is taken out of half-covered pixels (hair). */
export function changeBackground(rgba, alpha, w, h, [br, bg, bb]) {
  const old = coloursAround(rgba, (i) => 1 - alpha[i], w, h, Math.max(4, Math.round(Math.max(w, h) / 60))), was = [0, 0, 0], next = [br, bg, bb];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, a = alpha[i], clean = a > 0.02 && a < 0.98 && old(x, y, was) > 0.01;
    for (let c = 0; c < 3; c++) {
      const v = rgba[i * 4 + c], own = clean ? clamp((v - (1 - a) * was[c]) / Math.max(a, 0.25), 0, 255) : v;
      rgba[i * 4 + c] = Math.round(own * a + next[c] * (1 - a));
    }
    rgba[i * 4 + 3] = 255;
  }
}

/** How uneven the background is around the head (spread of brightness, 0 = one plain wall). */
export function backgroundNoise(rgba, alpha, w, h, face) {
  let n = 0, sum = 0, sq = 0;
  const r = face.size * 1.2;
  for (let y = Math.max(0, Math.round(face.centre.y - r)); y < Math.min(h, face.centre.y + r * 0.5); y += 2) for (let x = Math.max(0, Math.round(face.centre.x - r)); x < Math.min(w, face.centre.x + r); x += 2) {
    const i = y * w + x;
    if (alpha[i] > 0.01 || rgba[i * 4 + 3] < 250) continue;
    const v = rgba[i * 4] * 0.299 + rgba[i * 4 + 1] * 0.587 + rgba[i * 4 + 2] * 0.114;
    n++; sum += v; sq += v * v;
  }
  return n > 50 ? Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2)) : 0;
}

/** Mean brightness (0..255) of the left and the right cheek. */
export function cheekLight(rgba, w, h, face) {
  const mean = (cx) => {
    const r = Math.max(2, Math.round(face.width * 0.08)), cy = face.eyes.y + face.size * 0.28;
    let sum = 0, n = 0;
    for (let y = Math.round(cy - r); y <= cy + r; y++) for (let x = Math.round(cx - r); x <= cx + r; x++) if (x >= 0 && y >= 0 && x < w && y < h) { const i = (y * w + x) * 4; sum += rgba[i] * 0.299 + rgba[i + 1] * 0.587 + rgba[i + 2] * 0.114; n++; }
    return n ? sum / n : 0;
  };
  return [mean(face.centre.x - face.width * 0.27), mean(face.centre.x + face.width * 0.27)];
}

/**
 * What should be better, most important first. Empty = nothing found (this is no promise that an office accepts it).
 * @param {{face:object, faces?:number, light?:[number,number], headPx:number, needPx:number, cut:{sides:boolean,bottom:boolean,top:boolean}, noise?:number, keepBackground?:boolean, outside?:boolean}} o
 */
export function idProblems({ face, faces = 1, light = null, headPx, needPx, cut, noise = 0, keepBackground = false, outside = false }) {
  const out = [];
  if (cut.top) out.push('头顶没拍全，离远一点重拍');
  if (cut.bottom || cut.sides) out.push('肩膀没拍全，离远一点、露出两边肩膀重拍');
  if (keepBackground && outside && !cut.top && !cut.bottom && !cut.sides) out.push('四周留的背景不够，离远一点重拍');
  if (Math.abs(face.turn) > 0.22) out.push('脸没有正对镜头');
  if (face.closed > 0.5) out.push('眼睛没睁开');
  if (face.open > 0.2) out.push('嘴张开了，要自然闭上');
  else if (face.smile > 0.5) out.push('笑得有点多，表情自然一点');
  if (light) {
    const [a, b] = light;
    if (Math.min(a, b) < 65) out.push('脸太暗，对着窗户拍');
    else if (Math.abs(a - b) / Math.max(a, b, 1) > 0.28) out.push('脸上一边亮一边暗，正对着光拍');
  }
  if (noise > 22) out.push(keepBackground ? '背景太花，站到干净的墙前拍' : '背景太花，头发边会抠不干净，站到干净的墙前拍');
  if (headPx < needPx * 0.85) out.push('脸在照片里太小，成片会有点糊，靠近一点拍');
  if (faces > 1) out.push('照片里不止一个人，用的是最大的那张脸');
  return out;
}

/** Copies on one 6-inch print (152×102 mm), as many as fit, turned if that fits more. All in pixels at `dpi`. */
export function printSheet(spec, dpi = 300) {
  const px = (mm) => Math.round(mm / 25.4 * dpi), W = px(152.4), H = px(101.6), gap = px(2), edge = px(3);
  const fit = (w, h) => { const cols = Math.floor((W - 2 * edge + gap) / (w + gap)), rows = Math.floor((H - 2 * edge + gap) / (h + gap)); return { cols, rows, w, h, n: Math.max(0, cols) * Math.max(0, rows) }; };
  const a = fit(px(spec.w), px(spec.h)), b = fit(px(spec.h), px(spec.w)), turned = b.n > a.n, best = turned ? b : a;
  const x0 = Math.round((W - best.cols * best.w - (best.cols - 1) * gap) / 2), y0 = Math.round((H - best.rows * best.h - (best.rows - 1) * gap) / 2), cells = [];
  for (let r = 0; r < best.rows; r++) for (let c = 0; c < best.cols; c++) cells.push({ x: x0 + c * (best.w + gap), y: y0 + r * (best.h + gap), w: best.w, h: best.h });
  return { W, H, turned, cells };
}

/** Writes the print resolution into a JPEG (canvas always leaves it out), so it prints at its real size. */
export function withDpi(jpeg, dpi) {
  const b = new Uint8Array(jpeg);
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff && b[3] === 0xe0 && b[6] === 0x4a && b[7] === 0x46) { b[13] = 1; b[14] = b[16] = dpi >> 8; b[15] = b[17] = dpi & 255; }
  return b;
}

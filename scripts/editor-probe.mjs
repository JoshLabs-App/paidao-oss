// 用途：真机上核对修图页时，在页面里跑的几段：造一张测试照片、从修图画面上量东西。device-editor.mjs 用。
// Each function runs inside the page (it is sent there as text), so it only uses what the page has.

/**
 * A drawn building for the test, 1500 × 2000: a facade seen from below (its sides lean in: at the
 * top it is 40 % of the width, at the bottom 60 %), the whole scene turned 2.5° clockwise, on a
 * flat blue sky. Two dark marks in the sky, at 27 % and 73 % of the width, 7 % down, for 移除:
 * 24 pixels across, well inside the spot 移除 makes by itself (58 across; a spot no larger than the
 * mark takes its colour from the mark's own rim and stays dark, as in Lightroom).
 */
export async function makeBuilding({ name = 'building', w = 1500, h = 2000, turn = 2.5 } = {}) {
  const { addItem } = await import('./album.js'), { canvasBlob, thumbOf } = await import('./files.js');
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = '#9cc4e8'; g.fillRect(0, 0, w, h);
  g.save(); g.translate(w / 2, h / 2); g.rotate(turn * Math.PI / 180); g.translate(-w / 2, -h / 2);
  const top = h * 0.175, bottom = h * 0.875;
  g.fillStyle = '#4a4a48'; g.fillRect(-w, bottom, w * 3, h); // the ground
  const at = (u, v) => [w * (0.2 + 0.1 * (1 - v)) + u * w * (0.6 - 0.2 * (1 - v)), top + v * (bottom - top)];
  g.fillStyle = '#c8a070'; g.beginPath(); for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) g.lineTo(...at(u, v)); g.closePath(); g.fill();
  g.strokeStyle = '#3a2a20'; g.lineWidth = w / 150;
  for (let i = 0; i <= 6; i++) { g.beginPath(); g.moveTo(...at(i / 6, 0)); g.lineTo(...at(i / 6, 1)); g.stroke(); }
  for (let j = 0; j <= 8; j++) { g.beginPath(); g.moveTo(...at(0, j / 8)); g.lineTo(...at(1, j / 8)); g.stroke(); }
  g.restore();
  g.fillStyle = '#402020'; for (const x of [0.27, 0.73]) { g.beginPath(); g.arc(w * x, h * 0.07, w * 0.008, 0, 7); g.fill(); }
  const jpg = await canvasBlob(c), file = `${name}.jpg`;
  const id = await addItem({ type: 'photo', created: Date.now(), raw: jpg, blob: jpg, thumb: await thumbOf(c, w, h), preset: 'natural', mime: 'image/jpeg', name: file });
  return { id, name: file, size: jpg.size, w, h };
}

/**
 * Where the building's sides are in the editor's picture, at these heights (fractions of the
 * picture's height): l and r, fractions of its width (-1 = no sky beside it there). The side is
 * the first thing that is not sky, coming from the sky.
 */
export function edges(rows = [0.35, 0.65]) {
  const c = document.querySelector('.ed-canvas'), W = 400, H = Math.max(1, Math.round(W * c.height / c.width)), t = document.createElement('canvas');
  t.width = W; t.height = H;
  const g = t.getContext('2d', { willReadFrequently: true }); g.drawImage(c, 0, 0, W, H);
  const sky = (d, i) => d[i + 2] - d[i] > 40 && d[i + 2] > 150;
  return rows.map((v) => {
    const d = g.getImageData(0, Math.min(H - 1, Math.round(v * H)), W, 1).data;
    let l = -1, r = -1, seen = false;
    for (let x = 0; x < W; x++) { if (sky(d, x * 4)) seen = true; else if (seen) { l = x / W; break; } }
    seen = false;
    for (let x = W - 1; x >= 0; x--) { if (sky(d, x * 4)) seen = true; else if (seen) { r = (x + 1) / W; break; } }
    return { v, l, r };
  });
}

/** The colour of the editor's picture at a place (fractions of its width and height), the mean of 3 × 3 pixels. */
export function pixelAt(fx, fy) {
  const c = document.querySelector('.ed-canvas'), t = document.createElement('canvas'); t.width = 3; t.height = 3;
  const g = t.getContext('2d', { willReadFrequently: true });
  g.drawImage(c, Math.round(fx * c.width) - 1, Math.round(fy * c.height) - 1, 3, 3, 0, 0, 3, 3);
  const d = g.getImageData(0, 0, 3, 3).data, s = [0, 0, 0];
  for (let i = 0; i < 36; i += 4) for (let k = 0; k < 3; k++) s[k] += d[i + k] / 9;
  return { r: Math.round(s[0]), g: Math.round(s[1]), b: Math.round(s[2]) };
}

/** The editor's picture around a place: n × n pixels as numbers (r, g, b, …), to compare two moments. */
export function patchAt(fx, fy, n = 32) {
  const c = document.querySelector('.ed-canvas'), t = document.createElement('canvas'); t.width = n; t.height = n;
  const g = t.getContext('2d', { willReadFrequently: true });
  g.drawImage(c, Math.round(fx * c.width - n / 2), Math.round(fy * c.height - n / 2), n, n, 0, 0, n, n);
  return Array.from(g.getImageData(0, 0, n, n).data.filter((_, i) => i % 4 < 3));
}

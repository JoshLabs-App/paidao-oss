// 拍到 core — colour spaces shared by the Lightroom engine (lrmodel.js and the lr*.js operator files).
// Every operator works on one colour in linear ProPhoto RGB (D50), the space Lightroom itself works in.

export const srgbToLin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
export const linToSrgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** linear sRGB -> linear ProPhoto (Bradford to D50), row-major 3x3, and back. */
export const S2P = [0.5293459, 0.3300728, 0.1405813, 0.0983663, 0.8734610, 0.0281727, 0.0168753, 0.1176790, 0.8654457];
export const P2S = (() => {
  const [a, b, c, d, e, f, g, h, i] = S2P, det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det, (f * g - d * i) / det, (a * i - c * g) / det,
    (c * d - a * f) / det, (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det];
})();
/** Luminance weights of linear ProPhoto. */
export const YPP = [0.2880402, 0.7118741, 0.0000857];

/** sRGB-encoded 0..1 -> linear ProPhoto, written into c. */
export function srgbToPp(r, g, b, c) {
  const lr = srgbToLin(r), lg = srgbToLin(g), lb = srgbToLin(b);
  c[0] = S2P[0] * lr + S2P[1] * lg + S2P[2] * lb; c[1] = S2P[3] * lr + S2P[4] * lg + S2P[5] * lb; c[2] = S2P[6] * lr + S2P[7] * lg + S2P[8] * lb;
}

/** linear ProPhoto c -> sRGB-encoded 0..1 (clipped to the sRGB gamut), written into out. */
export function ppToSrgb(c, out) {
  out[0] = linToSrgb(clamp01(P2S[0] * c[0] + P2S[1] * c[1] + P2S[2] * c[2]));
  out[1] = linToSrgb(clamp01(P2S[3] * c[0] + P2S[4] * c[1] + P2S[5] * c[2]));
  out[2] = linToSrgb(clamp01(P2S[6] * c[0] + P2S[7] * c[1] + P2S[8] * c[2]));
}

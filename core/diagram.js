// 拍到 core — camera position and camera move drawn from the shot's own data, as a
// single-colour SVG string (everything is currentColor, so the page decides the ink).
//
// Moves along or across the line of sight are drawn from the side (the phone, what it
// looks at, the ground). Moves around are drawn from above.

import { ANGLES, MOVES } from './templates/guides.js';

const W = 60, H = 80, GROUND = 66;
const f = (n) => (Math.round(n * 10) / 10).toString();
const pt = (p) => `${f(p[0])} ${f(p[1])}`;
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const rad = (deg) => (deg * Math.PI) / 180;
const polar = (c, r, deg) => [c[0] + r * Math.cos(rad(deg)), c[1] + r * Math.sin(rad(deg))];

/** The phone seen edge-on at c, its camera facing along d (a unit vector). */
function phone(c, d) {
  const rot = (Math.atan2(d[1], d[0]) * 180) / Math.PI - 90;
  const lens = add(c, mul(d, 2.9));
  return `<g fill="currentColor" stroke="none"><rect x="${f(c[0] - 8)}" y="${f(c[1] - 1.8)}" width="16" height="3.6" rx="1.8" transform="rotate(${f(rot)} ${pt(c)})"/><circle cx="${f(lens[0])}" cy="${f(lens[1])}" r="1.5"/></g>`;
}

const head = (tip, d) => {
  const n = [-d[1], d[0]], back = add(tip, mul(d, -4));
  return `M${pt(add(back, mul(n, 2.4)))} L${pt(tip)} L${pt(add(back, mul(n, -2.4)))}`;
};
/** A straight arrow from a to b. */
function arrow(a, b) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const d = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  return `<path class="mv" d="M${pt(a)} L${pt(b)} ${head(b, d)}" stroke-width="1.8"/>`;
}
/** An arrow along a circle round c, from angle a0 to a1 (degrees, clockwise on screen when rising). */
function arcArrow(c, r, a0, a1, both = false) {
  const s = polar(c, r, a0), e = polar(c, r, a1);
  const dir = a1 > a0 ? 1 : -1;
  const tangent = (deg, k) => [-Math.sin(rad(deg)) * k, Math.cos(rad(deg)) * k];
  const d = `M${pt(s)} A${r} ${r} 0 ${Math.abs(a1 - a0) > 180 ? 1 : 0} ${dir > 0 ? 1 : 0} ${pt(e)} ${head(e, tangent(a1, dir))}`
    + (both ? ` ${head(s, tangent(a0, -dir))}` : '');
  return `<path class="mv" d="${d}" stroke-width="1.8"/>`;
}
const sight = (a, b) => `<path d="M${pt(a)} L${pt(b)}" stroke-dasharray="2 2.6" opacity=".5"/>`;

/**
 * What is being shot, seen from the side, standing on the ground line around x = 18.
 * One small drawing per subject so the cards do not all look alike; `plain` is the default.
 */
export const SUBJECTS = {
  plain: '<circle cx="18" cy="57.5" r="8" fill="currentColor" fill-opacity=".16"/>',
  bowl: '<path d="M9.5 55.5H26.5A8.5 8.5 0 0 1 9.5 55.5Z" fill="currentColor" fill-opacity=".16"/><path d="M15 65.5H21"/>',
  box: '<rect x="10.5" y="51" width="15" height="14.5" rx="1" fill="currentColor" fill-opacity=".16"/><path d="M10.5 55.5H25.5M18 51V55.5"/>',
  person: '<circle cx="18" cy="45.5" r="3.4" fill="currentColor" fill-opacity=".16"/><rect x="14.5" y="50" width="7" height="15.5" rx="3.5" fill="currentColor" fill-opacity=".16"/>',
  cup: '<path d="M11.5 54H23V60.5A4.5 4.5 0 0 1 18.5 65H16A4.5 4.5 0 0 1 11.5 60.5Z" fill="currentColor" fill-opacity=".16"/><path d="M23 56H24.5A2.4 2.4 0 0 1 24.5 60.8H23"/>',
  pet: '<ellipse cx="17" cy="60" rx="6.5" ry="4.2" fill="currentColor" fill-opacity=".16"/><circle cx="24.5" cy="55" r="3.1" fill="currentColor" fill-opacity=".16"/><path d="M23.4 52.2L24.2 49.6L25.8 52M10.6 58.6Q8 56.6 9 53M13.5 63.8V65.5M20.5 63.8V65.5"/>',
  hill: '<path d="M7 65.5L14 51L19 58L22.5 54L29 65.5Z" fill="currentColor" fill-opacity=".16"/>',
  bag: '<rect x="11" y="52.5" width="14" height="13" rx="1.6" fill="currentColor" fill-opacity=".16"/><path d="M15 52.5V49H21V52.5M15.5 56.5V61.5M20.5 56.5V61.5"/>',
  family: '<circle cx="14.5" cy="45.5" r="3.2" fill="currentColor" fill-opacity=".16"/><rect x="11.2" y="49.8" width="6.6" height="15.7" rx="3.3" fill="currentColor" fill-opacity=".16"/><circle cx="23.5" cy="54.5" r="2.7" fill="currentColor" fill-opacity=".16"/><rect x="20.8" y="58" width="5.4" height="7.5" rx="2.7" fill="currentColor" fill-opacity=".16"/>',
  stand: '<rect x="11.5" y="56.5" width="13" height="9" fill="currentColor" fill-opacity=".16"/><circle cx="18" cy="51.5" r="3.6" fill="currentColor" fill-opacity=".16"/><path d="M10 56.5H26"/>',
  sofa: '<path d="M8 65.5V57H11.5V60.5H24.5V57H28V65.5Z" fill="currentColor" fill-opacity=".16"/><path d="M11.5 60.5V53H24.5V60.5"/>',
  house: '<path d="M9.5 65.5V55.5L18 48L26.5 55.5V65.5Z" fill="currentColor" fill-opacity=".16"/><path d="M15.8 65.5V59.5H20.2V65.5"/>',
  talk: '<circle cx="18" cy="47.5" r="3.4" fill="currentColor" fill-opacity=".16"/><rect x="14.5" y="52" width="7" height="9" rx="3.5" fill="currentColor" fill-opacity=".16"/><path d="M12 61H24.5V53.5M13.5 61V65.5M23 61V65.5"/>',
  rings: '<circle cx="14.6" cy="59.5" r="5.4" fill="currentColor" fill-opacity=".16"/><circle cx="21.6" cy="59.5" r="5.4"/>',
};
// looking up needs something tall to look up at
const TALL = '<rect x="13" y="30" width="10" height="35.5" rx="5" fill="currentColor" fill-opacity=".16"/>';
const TALL_PERSON = '<circle cx="18" cy="33.5" r="4" fill="currentColor" fill-opacity=".16"/><rect x="13.5" y="39" width="9" height="26.5" rx="4.5" fill="currentColor" fill-opacity=".16"/>';

// where the phone sits relative to what it looks at: unit vector from the subject to the phone
const FROM = { top: [0, -1], high45: [0.707, -0.707], eye: [1, 0], level: [1, 0], low: [0.848, 0.53] };
const REACH = { top: 33, high45: 27, eye: 28, level: 28, low: 29 };
const PEOPLE = new Set(['person', 'family', 'talk']);

function sideView(angle, move, subject) {
  const tall = angle === 'low';
  const T = tall ? [18, 42] : [18, 57.5];
  const u = FROM[angle], d = mul(u, -1);
  const P = add(T, mul(u, REACH[angle] - (move === 'pull' ? 6 : 0)));
  const drawn = tall ? (PEOPLE.has(subject) ? TALL_PERSON : TALL) : SUBJECTS[subject];
  let out = `<path d="M6 ${GROUND} H${W - 6}" stroke-width="1" opacity=".35"/>${drawn}`
    + sight(add(P, mul(d, 5)), add(T, mul(u, tall ? 7.5 : 10.5))) + phone(P, d);
  // held level: a right-angle mark between the line of sight and the phone
  if (angle === 'level') out += `<path d="M${f(P[0] - 7.5)} ${f(P[1])} V${f(P[1] - 4.5)} H${f(P[0] - 3)}" stroke-width="1"/>`;
  const x = P[0] + (angle === 'top' ? 14 : 8.5);
  if (move === 'push') out += arrow(add(P, mul(d, 6)), add(P, mul(d, 17)));
  else if (move === 'pull') out += arrow(add(P, mul(u, 5)), add(P, mul(u, 16)));
  else if (move === 'rise') out += arrow([x, Math.min(P[1] + 7, GROUND - 3)], [x, P[1] - 9]);
  else if (move === 'drop') out += arrow([x, P[1] - 9], [x, Math.min(P[1] + 7, GROUND - 3)]);
  else if (move === 'tilt') {
    // a double arrow swinging round the phone, kept clear of the ground
    const a = (Math.atan2(d[1], d[0]) * 180) / Math.PI;
    const clear = (sign) => { let k = 32; while (k > 8 && polar(P, 17, a + sign * k)[1] > GROUND - 6) k -= 4; return k; };
    out += arcArrow(P, 17, a - clear(-1), a + clear(1), true);
  }
  return out;
}

function topView(move) {
  const up = [0, -1];
  const dot = (c) => `<circle cx="${f(c[0])}" cy="${f(c[1])}" r="7" fill="currentColor" fill-opacity=".16"/>`;
  if (move === 'orbit') {
    const T = [30, 26], P = polar(T, 30, 122);
    const d = [(T[0] - P[0]) / 30, (T[1] - P[1]) / 30];
    return dot(T) + sight(add(P, mul(d, 5)), add(T, mul(d, -9.5))) + phone(P, d) + arcArrow(T, 30, 100, 52);
  }
  if (move === 'follow') {
    const T = [19, 26], P = [19, 56];
    return dot(T) + sight([19, 51], [19, 35.5]) + phone(P, up) + arrow([29, 26], [45, 26]) + arrow([31, 56], [47, 56]);
  }
  if (move === 'spin') {
    // from above, the phone lying flat over its subject, turning round its own lens
    const C = [30, 40];
    return dot(C) + `<rect x="${f(C[0] - 7)}" y="${f(C[1] - 13)}" width="14" height="26" rx="3" transform="rotate(-18 ${pt(C)})"/>`
      + `<circle cx="${f(C[0])}" cy="${f(C[1])}" r="1.6" fill="currentColor" stroke="none"/>` + arcArrow(C, 22, -150, -30);
  }
  if (move === 'reveal') {
    // something in the way between the phone and the view; the phone slides out from behind it
    const T = [36, 22], P = [22, 58];
    return dot(T) + `<rect x="10" y="38" width="20" height="6" rx="1.5" fill="currentColor" fill-opacity=".16"/>`
      + phone(P, up) + arrow([32, 58], [50, 58]) + sight([44, 53], [38.5, 32]);
  }
  const T = [30, 26], P = [30, move === 'pan' ? 60 : 56];
  const base = dot(T) + sight(add(P, mul(up, 5)), [30, 35.5]) + phone(P, up);
  if (move === 'pan') return base + arcArrow(P, 22, -125, -55);
  return base + arrow([18, 66], [42, 66]); // slide
}

const SIDE = new Set(['still', 'push', 'pull', 'rise', 'drop', 'tilt']);

/**
 * @param {{angle:string, move?:string}} shot
 * @param {{subject?:string}} [opt] subject = key of SUBJECTS (a guide's `subject`)
 * @returns {string} SVG markup, 3:4, strokes and fills in currentColor
 */
export function shotSvg(shot, opt = {}) {
  const angle = Object.hasOwn(ANGLES, shot.angle) ? shot.angle : 'eye';
  const move = Object.hasOwn(MOVES, shot.move) ? shot.move : 'still';
  const label = [ANGLES[angle].name, move === 'still' ? null : MOVES[move].name].filter(Boolean).join('，');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="${label}">${SIDE.has(move) ? sideView(angle, move, Object.hasOwn(SUBJECTS, opt.subject) ? opt.subject : 'plain') : topView(move)}</svg>`;
}

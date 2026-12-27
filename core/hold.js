// How the phone is held, from where "down" is. Pure arithmetic: the browser's sensor events
// are turned into a "down" direction in web/sensors.js and read here.
//
// The phone's own directions: x to the right of its screen, y to the top of its screen,
// z out of the screen towards the user.

const R2D = 180 / Math.PI, D2R = Math.PI / 180;

/**
 * "Down" in the phone's own directions, from the angles a browser reports with its
 * orientation events (beta: tipping the top edge towards or away from the user, 90 = held
 * upright; gamma: tipping to a side, + = right edge lower). These angles mean the same on
 * every phone, which the signs of the motion sensor do not.
 * @returns {number[]} [x, y, z], length 1
 */
export function downFromAngles(beta, gamma) {
  const b = beta * D2R, g = gamma * D2R;
  return [Math.cos(b) * Math.sin(g), -Math.sin(b), -Math.cos(b) * Math.cos(g)];
}

/**
 * How the phone is held.
 * @param {number[]} down "down" in the phone's own directions (any length)
 * @param {number} [pageAngle] how far the page has turned with the phone (screen.orientation.angle:
 *   0 upright, 90 = the phone's top is on the left and the page stands upright again, 270 = on the right)
 * @param {number} [lastTurn] the turn found last time: kept while the phone is in between or lying flat
 * @returns {{flat:boolean, roll:number|null, tilt:number|null, lean:number|null, turn:number, pitchDown:number, right:number, up:number}}
 *   roll: how far from straight, 0..90 (null lying flat) · tilt: how far the picture leans from
 *   the nearest right angle, + = clockwise (null lying flat) · lean: how far from upright, -180..180,
 *   + = clockwise (null lying flat) · turn: how the picture has to be
 *   turned to stand upright — 0, 90 (the phone's right edge is down) or 270 (its left edge is
 *   down) · pitchDown: how far the back camera points below the horizon, in degrees ·
 *   right, up: "down" as the page sees it, -1..1 towards its right edge and its top
 */
export function holdFromDown(down, pageAngle = 0, lastTurn = 0) {
  const n = Math.hypot(down[0], down[1], down[2]) || 1;
  const dx = down[0] / n, dy = down[1] / n, dz = down[2] / n;
  const pitchDown = Math.asin(Math.min(1, Math.max(-1, -dz))) * R2D;
  // "down" as the page sees it: to the page's right, and up the page
  const q = ((Math.round((Number(pageAngle) || 0) / 90) % 4) + 4) % 4;
  const right = q === 0 ? dx : q === 1 ? -dy : q === 2 ? -dx : dy;
  const up = q === 0 ? dy : q === 1 ? dx : q === 2 ? -dy : -dx;
  // lying almost flat: which way it leans means nothing
  if (Math.abs(dz) > Math.hypot(dx, dy) * 1.5) return { flat: true, roll: null, tilt: null, lean: null, turn: lastTurn, pitchDown, right, up };
  const a = Math.atan2(right, -up) * R2D; // 0 = the page stands upright; + = turned clockwise
  const tilt = a - 90 * Math.round(a / 90);
  const off = (t) => Math.abs(((a - t + 540) % 360) - 180);
  // Only when clearly there, so a phone held at an angle does not flip back and forth. Upside
  // down counts as upright: leaning over a table the phone's top often dips below level, and
  // those pictures must not be turned on their head.
  const turn = off(90) <= 30 ? 90 : off(-90) <= 30 ? 270 : off(0) <= 30 || off(180) <= 30 ? 0 : lastTurn;
  return { flat: false, roll: Math.min(Math.abs(a), 180 - Math.abs(a)), tilt: tilt + 0, lean: a, turn, pitchDown, right, up };
}

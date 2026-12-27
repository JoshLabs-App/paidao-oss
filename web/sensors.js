// Phone tilt: roll (is the phone held straight, upright or on its side?) and how far the
// camera points down (only known while the phone is upright or lying flat). Only the size of
// the roll matters to the coach, so platform sign differences don't.
// The level over the viewfinder (web/aids.js) and turning a photo taken sideways need to know
// which way it leans: that comes from the angles of deviceorientation, whose signs are the same
// on every phone (core/hold.js).
import { downFromAngles, holdFromDown } from './core/hold.js';

const state = { roll: null, pitchDown: null, side: false, on: false, down: null, turn: 0 };
// how much the phone is moving, m/s²: a hand is about 0.1 and more, a phone that stands by itself nearly 0; null = not known
let shake = null, rest = null;
export const readShake = () => shake;

function onMotion(e) {
  const g = e.accelerationIncludingGravity;
  if (!g || g.x == null) return;
  rest = rest ? { x: rest.x + (g.x - rest.x) * 0.1, y: rest.y + (g.y - rest.y) * 0.1, z: rest.z + (g.z - rest.z) * 0.1 } : { x: g.x, y: g.y, z: g.z };
  shake = (shake ?? 0) * 0.9 + Math.hypot(g.x - rest.x, g.y - rest.y, g.z - rest.z) * 0.1;
  const x = Math.abs(g.x), y = Math.abs(g.y);
  const flat = Math.abs(g.z) > Math.hypot(x, y) * 1.5; // lying almost flat: roll means nothing
  // 0 = upright, 90 = on its side; both are straight, with or without the screen's rotation lock
  const lean = (Math.atan2(x, y) * 180) / Math.PI;
  state.roll = flat ? null : Math.min(lean, 90 - lean);
  state.side = !flat && x > y; // on its side: beta no longer says how far the camera points down
}
function onOrient(e) {
  if (e.beta == null) return;
  state.pitchDown = 90 - Math.abs(e.beta); // back camera: 0 = level, + = pointing down
  const now = downFromAngles(e.beta, e.gamma || 0);
  state.down = state.down ? state.down.map((v, i) => v + (now[i] - v) * 0.4) : now; // a hand is never quite still
}

export async function startSensors() {
  if (state.on) return;
  try {
    if (typeof DeviceMotionEvent?.requestPermission === 'function') await DeviceMotionEvent.requestPermission();
    if (typeof DeviceOrientationEvent?.requestPermission === 'function') await DeviceOrientationEvent.requestPermission();
  } catch { /* user said no: coach works without tilt */ }
  addEventListener('devicemotion', onMotion);
  addEventListener('deviceorientation', onOrient);
  state.on = true;
}

export function readSensors(facing) {
  return { roll: state.roll, pitchDown: facing === 'environment' && !state.side ? state.pitchDown : null };
}

/** How the phone is held, seen from the page (core/hold.js holdFromDown); null while the phone has not said, as on a computer. */
export function readHold() {
  if (!state.down) return null;
  const hold = holdFromDown(state.down, screen.orientation?.angle ?? window.orientation ?? 0, state.turn);
  state.turn = hold.turn;
  return hold;
}

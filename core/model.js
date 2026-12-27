// 拍到 core — a simple 2D body model used to author pose templates and to make
// synthetic test skeletons. Lengths are in units of T, the torso length
// (shoulder midpoint to hip midpoint).
//
// Conventions (shared with features.js):
//  - Body frame: "up" runs from hip midpoint to shoulder midpoint; "side" is up rotated
//    a quarter turn so that, for an upright person, side points to the image's right.
//  - A limb segment angle is measured from "straight down" (0°) towards "side" (+90°).
//    So +90° points to the image right, -90° to the image left, ±180° straight up.
//  - turn: body yaw, + means the chest turns to face the image right. 0 = facing camera.
//  - head.yaw: where the face points, + = towards the image right (camera-relative).
//  - head.pitch: + = chin down.  head.roll: + = top of the head tilts to the image right.
//  - lean: torso lean, + = shoulders towards the image right.

export const PROPS = {
  shoulderHalf: 0.38,
  hipHalf: 0.17,
  upperArm: 0.62,
  forearm: 0.52,
  thigh: 0.86,
  shin: 0.84,
  neck: 0.36, // shoulder midpoint to ear level
};

// Head points in head coordinates (x = subject's left, y = up, z = towards the face).
export const HEAD = {
  nose: [0, -0.03, 0.12],
  lEye: [0.065, 0.03, 0.10],
  rEye: [-0.065, 0.03, 0.10],
  lEar: [0.15, 0, -0.08],
  rEar: [-0.15, 0, -0.08],
};

export const SEGMENTS = {
  lUpperArm: ['lShoulder', 'lElbow', 'upperArm'],
  lForearm: ['lElbow', 'lWrist', 'forearm'],
  rUpperArm: ['rShoulder', 'rElbow', 'upperArm'],
  rForearm: ['rElbow', 'rWrist', 'forearm'],
  lThigh: ['lHip', 'lKnee', 'thigh'],
  lShin: ['lKnee', 'lAnkle', 'shin'],
  rThigh: ['rHip', 'rKnee', 'thigh'],
  rShin: ['rKnee', 'rAnkle', 'shin'],
};

const D2R = Math.PI / 180;

/** Default pose: standing, facing the camera, arms down. */
export const NEUTRAL = {
  lean: 0, turn: 0,
  head: { yaw: 0, pitch: 0, roll: 0 },
  seg: {
    lUpperArm: 12, lForearm: 8, rUpperArm: -12, rForearm: -8,
    lThigh: 4, lShin: 2, rThigh: -4, rShin: -2,
  },
  fs: {}, // foreshortening per segment, 1 = full length in the image
  hidden: [], // joints the camera can't see in this pose (behind the body)
};

export function withDefaults(pose) {
  return {
    lean: pose.lean ?? 0,
    turn: pose.turn ?? 0,
    head: { ...NEUTRAL.head, ...(pose.head || {}) },
    seg: { ...NEUTRAL.seg, ...(pose.seg || {}) },
    fs: { ...(pose.fs || {}) },
    hidden: [...(pose.hidden || [])],
  };
}

function rotHead([x, y, z], yaw, pitch) {
  const p = pitch * D2R, q = yaw * D2R;
  // pitch about the head's x axis (chin down for + pitch)
  const y1 = y * Math.cos(p) - z * Math.sin(p);
  const z1 = y * Math.sin(p) + z * Math.cos(p);
  // yaw about the vertical axis (face towards image right for + yaw)
  const x2 = x * Math.cos(q) + z1 * Math.sin(q);
  const z2 = -x * Math.sin(q) + z1 * Math.cos(q);
  return [x2, y1, z2];
}

/**
 * Build an image-space skeleton from a pose description.
 * @param {object} poseIn pose (see NEUTRAL)
 * @param {object} [opt] { cx, cy: hip midpoint in px; scale: px per T; props; cameraRoll: deg;
 *   depth: also give shoulders/hips a z (towards the camera, px) like a 3D detector }
 */
export function buildSkeleton(poseIn, opt = {}) {
  const pose = withDefaults(poseIn);
  const props = { ...PROPS, ...(opt.props || {}) };
  const cx = opt.cx ?? 500, cy = opt.cy ?? 600, s = opt.scale ?? 200;
  const lean = (pose.lean + (opt.cameraRoll ?? 0)) * D2R;
  const up = [Math.sin(lean), -Math.cos(lean)];
  const side = [-up[1], up[0]];
  const toImg = (bx, by) => [cx + s * (bx * side[0] + by * up[0]), cy + s * (bx * side[1] + by * up[1])];

  const body = {};
  const c = Math.cos(pose.turn * D2R), sn = Math.sin(pose.turn * D2R);
  // third value: depth towards the camera (like MediaPipe's z, but + = nearer)
  body.lShoulder = [props.shoulderHalf * c, 1, -props.shoulderHalf * sn];
  body.rShoulder = [-props.shoulderHalf * c, 1, props.shoulderHalf * sn];
  body.lHip = [props.hipHalf * c, 0, -props.hipHalf * sn];
  body.rHip = [-props.hipHalf * c, 0, props.hipHalf * sn];

  for (const [name, [from, to, len]] of Object.entries(SEGMENTS)) {
    const a = pose.seg[name] * D2R;
    const L = props[len] * (pose.fs[name] ?? 1);
    const f = body[from];
    body[to] = [f[0] + L * Math.sin(a), f[1] - L * Math.cos(a)];
  }

  // Head: rotate 3D head points, project, then apply roll around the head centre.
  const hc = [0, 1 + props.neck];
  const r = pose.head.roll * D2R;
  for (const [name, pt] of Object.entries(HEAD)) {
    const [x, y, z] = rotHead(pt, pose.head.yaw, pose.head.pitch);
    const xr = x * Math.cos(r) + y * Math.sin(r);
    const yr = -x * Math.sin(r) + y * Math.cos(r);
    body[name] = [hc[0] + xr, hc[1] + yr, z];
  }

  const kp = {};
  for (const [name, b] of Object.entries(body)) {
    const [x, y] = toImg(b[0], b[1]);
    kp[name] = { x, y, v: pose.hidden.includes(name) ? 0.1 : 1 };
    if (opt.depth && b[2] != null) kp[name].z = b[2] * s;
  }
  return kp;
}

/** Mirror a pose description (left ↔ right). */
export function mirrorPose(poseIn) {
  const p = withDefaults(poseIn);
  const seg = {};
  for (const [k, v] of Object.entries(p.seg)) seg[swapLR(k)] = -v;
  const fs = {};
  for (const [k, v] of Object.entries(p.fs)) fs[swapLR(k)] = v;
  return {
    lean: -p.lean, turn: -p.turn,
    head: { yaw: -p.head.yaw, pitch: p.head.pitch, roll: -p.head.roll },
    seg, fs, hidden: p.hidden.map(swapLR),
  };
}

export function swapLR(name) {
  if (name[0] === 'l' && name[1] === name[1].toUpperCase()) return 'r' + name.slice(1);
  if (name[0] === 'r' && name[1] === name[1].toUpperCase()) return 'l' + name.slice(1);
  return name;
}

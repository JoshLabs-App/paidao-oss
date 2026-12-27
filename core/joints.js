// 拍到 core — joint names and adapters for different pose detectors.
// Internal skeleton: 17 joints in COCO order. Coordinates are image pixels
// (x to the right, y downwards), each joint { x, y, v } where v is 0..1 visibility.

export const JOINTS = [
  'nose', 'lEye', 'rEye', 'lEar', 'rEar',
  'lShoulder', 'rShoulder', 'lElbow', 'rElbow', 'lWrist', 'rWrist',
  'lHip', 'rHip', 'lKnee', 'rKnee', 'lAnkle', 'rAnkle',
];

/** Left/right swap used when mirroring a pose. */
export const MIRROR_JOINT = {
  nose: 'nose', lEye: 'rEye', rEye: 'lEye', lEar: 'rEar', rEar: 'lEar',
  lShoulder: 'rShoulder', rShoulder: 'lShoulder', lElbow: 'rElbow', rElbow: 'lElbow',
  lWrist: 'rWrist', rWrist: 'lWrist', lHip: 'rHip', rHip: 'lHip',
  lKnee: 'rKnee', rKnee: 'lKnee', lAnkle: 'rAnkle', rAnkle: 'lAnkle',
};

/** Bones drawn in overlays and illustrations. */
export const BONES = [
  ['lShoulder', 'rShoulder'], ['lHip', 'rHip'],
  ['lShoulder', 'lHip'], ['rShoulder', 'rHip'],
  ['lShoulder', 'lElbow'], ['lElbow', 'lWrist'],
  ['rShoulder', 'rElbow'], ['rElbow', 'rWrist'],
  ['lHip', 'lKnee'], ['lKnee', 'lAnkle'],
  ['rHip', 'rKnee'], ['rKnee', 'rAnkle'],
];

// MediaPipe Pose Landmarker (33 points) index for each internal joint.
const MEDIAPIPE_INDEX = {
  nose: 0, lEye: 2, rEye: 5, lEar: 7, rEar: 8,
  lShoulder: 11, rShoulder: 12, lElbow: 13, rElbow: 14, lWrist: 15, rWrist: 16,
  lHip: 23, rHip: 24, lKnee: 25, rKnee: 26, lAnkle: 27, rAnkle: 28,
};

/**
 * Convert one MediaPipe pose (array of normalized landmarks) to the internal skeleton.
 * @param {{x:number,y:number,visibility?:number}[]} landmarks normalized 0..1
 * @param {number} width image width in px
 * @param {number} height image height in px
 */
export function fromMediaPipe(landmarks, width, height) {
  const kp = {};
  for (const name of JOINTS) {
    const p = landmarks[MEDIAPIPE_INDEX[name]];
    if (!p) { kp[name] = { x: 0, y: 0, v: 0 }; continue; }
    // MediaPipe also reports landmarks outside the frame; treat them as not visible.
    const inside = p.x >= -0.02 && p.x <= 1.02 && p.y >= -0.02 && p.y <= 1.02;
    const vis = p.visibility == null ? 1 : p.visibility;
    kp[name] = { x: p.x * width, y: p.y * height, v: inside ? vis : Math.min(vis, 0.2) };
    // MediaPipe z: smaller = nearer the camera, roughly in the same scale as x. Ours: + = nearer.
    if (typeof p.z === 'number') kp[name].z = -p.z * width;
  }
  return kp;
}

/**
 * Convert a COCO keypoint annotation ([x,y,v]*17, v: 0 not labeled, 1 occluded, 2 visible).
 */
export function fromCoco(flat) {
  const kp = {};
  JOINTS.forEach((name, i) => {
    const x = flat[i * 3], y = flat[i * 3 + 1], v = flat[i * 3 + 2];
    kp[name] = { x, y, v: v === 2 ? 1 : v === 1 ? 0.6 : 0 };
  });
  return kp;
}

/**
 * Apple Vision VNHumanBodyPoseObservation joint names → internal names (for the native shell later).
 * Vision gives normalized points with origin bottom-left; pass the flipped y.
 */
export const APPLE_VISION_NAMES = {
  nose: 'nose', lEye: 'left_eye', rEye: 'right_eye', lEar: 'left_ear', rEar: 'right_ear',
  lShoulder: 'left_shoulder', rShoulder: 'right_shoulder', lElbow: 'left_elbow', rElbow: 'right_elbow',
  lWrist: 'left_wrist', rWrist: 'right_wrist', lHip: 'left_hip', rHip: 'right_hip',
  lKnee: 'left_knee', rKnee: 'right_knee', lAnkle: 'left_ankle', rAnkle: 'right_ankle',
};

export function fromAppleVision(points, width, height) {
  const kp = {};
  for (const name of JOINTS) {
    const p = points[APPLE_VISION_NAMES[name]];
    kp[name] = p ? { x: p.x * width, y: (1 - p.y) * height, v: p.confidence ?? 1 } : { x: 0, y: 0, v: 0 };
  }
  return kp;
}

export function cloneSkeleton(kp) {
  const out = {};
  for (const n of JOINTS) out[n] = { ...kp[n] };
  return out;
}

/** Mirror a skeleton horizontally inside an image of the given width (swaps left/right labels). */
export function mirrorSkeleton(kp, width) {
  const out = {};
  for (const n of JOINTS) {
    const src = kp[MIRROR_JOINT[n]];
    out[n] = { x: width - src.x, y: src.y, v: src.v };
  }
  return out;
}

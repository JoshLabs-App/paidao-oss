// 拍到 core — framing advice: is the whole person in the picture, big enough,
// placed well, and is the phone held level. Words differ for a selfie (the subject
// moves) and for helping someone else (the photographer moves the phone).

import { VIS } from './features.js';
import { PROPS } from './model.js';

export const SHOTS = {
  // need: joints that must be inside the frame. size: target body height share of the frame.
  full: { need: ['lAnkle', 'rAnkle'], minH: 0.55, maxH: 0.94, headroom: [0.02, 0.16] },
  knee: { need: ['lKnee', 'rKnee'], minH: 0.55, maxH: 0.95, headroom: [0.03, 0.16] },
  half: { need: ['lShoulder', 'rShoulder'], minH: 0.0, maxH: 1, headroom: [0.03, 0.2], minShoulder: 0.28 },
  close: { need: ['nose'], minH: 0, maxH: 1, headroom: [0.02, 0.18], minShoulder: 0.45 },
};

const T = {
  noPerson: { selfie: '站到镜头前，让手机看到你', helper: '画面里没看到人，镜头对准对方' },
  headCut: { selfie: '头被切掉了，离手机远一点', helper: '头被切掉了，手机往上抬一点' },
  feetCut: { selfie: '脚没拍到，离手机再远一点', helper: '脚没拍进来，往后退一步' },
  kneeCut: { selfie: '离手机远一点，拍到膝盖', helper: '往后退一点，把膝盖拍进来' },
  tooSmall: { selfie: '离手机近一点，人太小了', helper: '往前走一步，把人拍大一点' },
  tooBigHalf: { selfie: '离手机远一点', helper: '往后退一点' },
  moveLeftScreen: { selfie: '往你的右边挪一点', helper: '手机往左移一点' },
  moveRightScreen: { selfie: '往你的左边挪一点', helper: '手机往右移一点' },
  level: { selfie: '手机放正，别歪着', helper: '手机拿正，别歪着' },
  noDown: { selfie: '手机别往下俯拍，放低一点、立直', helper: '手机放低到腰部，别往下俯拍，显腿长' },
  headroom: { selfie: '离手机近一点，头顶空太多', helper: '手机往下压一点，头顶别留太多空' },
};

const vis = (kp, n) => kp[n] && kp[n].v >= VIS;

/**
 * @param {object} kp skeleton (px) — may be null when no person was found
 * @param {object} feats extractFeatures(kp) result
 * @param {{w:number,h:number}} img
 * @param {{shot?:string, x?:number}} framing template framing
 * @param {{mode?:'selfie'|'helper', device?:{roll?:number,pitchDown?:number}, mirroredOutput?:boolean}} [ctx]
 * @returns {{ok:boolean, tip:{id:string,text:string}|null, box?:object}}
 */
export function checkFraming(kp, feats, img, framing = {}, ctx = {}) {
  const mode = ctx.mode === 'helper' ? 'helper' : 'selfie';
  const say = (id) => ({ ok: false, tip: { id: `frame:${id}`, text: T[id][mode] } });
  if (!kp || !feats?.ok) return say('noPerson');
  const shot = SHOTS[framing.shot] ? framing.shot : 'full';
  const S = SHOTS[shot];
  const { w, h } = img;
  // Only joints inside the picture count (detectors still guess joints past the edge).
  const pts = Object.entries(kp).filter(([, p]) => p.v >= VIS && p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h);
  const xs = pts.map(([, p]) => p.x), ys = pts.map(([, p]) => p.y);
  const headTop = feats.shoulder.y + feats.up[1] * feats.T * 0.62; // shoulder → crown ≈ 0.62 T
  const box = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(headTop, ...ys), y1: Math.max(...ys) };
  // Body height for sizing runs from the crown to the lowest body joint; raised hands don't count.
  const bodyYs = pts.filter(([n]) => n !== 'lWrist' && n !== 'rWrist').map(([, p]) => p.y);
  const bodyBottom = Math.max(...bodyYs);
  const inside = (n) => vis(kp, n) && kp[n].x > w * 0.01 && kp[n].x < w * 0.99 && kp[n].y > h * 0.01 && kp[n].y < h * 0.985;

  if (headTop < h * 0.005) return say('headCut');
  // A joint the template hides (e.g. a foot tucked behind) only needs its partner on the other side in view.
  const hides = (n) => framing.hidden?.some((x) => x.slice(1) === n.slice(1));
  const needOk = S.need.every((n) => inside(n) || (hides(n) && S.need.some((m) => m !== n && inside(m))));
  if (!needOk) return say(shot === 'full' ? 'feetCut' : shot === 'knee' ? 'kneeCut' : 'tooBigHalf');
  const bodyH = (bodyBottom - Math.max(0, headTop)) / h;
  if (bodyH > S.maxH) return say(shot === 'full' ? 'feetCut' : 'tooBigHalf');
  // Sitting or stretched-out poses are wide rather than tall: filling the width is big enough.
  if (bodyH < S.minH && (box.x1 - box.x0) / w < 0.6) return say('tooSmall');
  if (S.minShoulder) {
    // Use the true shoulder width (from torso size), so a person turned side-on isn't called too small.
    const sw = Math.max(Math.abs(kp.lShoulder.x - kp.rShoulder.x), 2 * PROPS.shoulderHalf * feats.T) / w;
    if (sw < S.minShoulder * 0.6) return say('tooSmall');
  }
  // Horizontal placement in raw camera coordinates.
  let tx = framing.x ?? 0.5;
  if (ctx.mirroredOutput) tx = 1 - tx;
  // Centre of the whole body (outstretched legs count), leaning on the torso for upright poses.
  const cx = (0.5 * (feats.shoulder.x + feats.hip.x) / 2 + 0.5 * (box.x0 + box.x1) / 2) / w;
  if (cx > tx + 0.13) return say(mode === 'helper' ? 'moveRightScreen' : 'moveLeftScreen');
  if (cx < tx - 0.13) return say(mode === 'helper' ? 'moveLeftScreen' : 'moveRightScreen');
  const dev = ctx.device || {};
  if (dev.roll != null && Math.abs(dev.roll) > 5) return say('level');
  if (shot === 'full' && dev.pitchDown != null && dev.pitchDown > 18) return say('noDown');
  if (headTop / h > S.headroom[1] + 0.06) return say('headroom');
  return { ok: true, tip: null, box };
}

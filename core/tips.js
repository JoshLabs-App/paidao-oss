// 拍到 core — turn the biggest pose error into one short Chinese tip.
// Left/right always mean the subject's own left/right.

const PART = {
  lUpperArm: '左手臂', rUpperArm: '右手臂', lForearm: '左手', rForearm: '右手',
  lThigh: '左腿', rThigh: '右腿', lShin: '左小腿', rShin: '右小腿',
};
const ARM_VERB = { up: '往上抬', down: '往下放', out: '往外伸', in: '往里收', fwd: '往前伸', back: '往后放' };
const LEG_VERB = { up: '抬高', down: '放下来', out: '往外打开', in: '往里收', fwd: '往前迈', back: '往后撤' };
const DIR_WORD = { up: '往上', down: '往下', out: '往外', in: '往里', fwd: '往前', back: '往后' };

export function amountWord(deg) {
  const a = Math.abs(deg);
  return a < 25 ? '一点' : a < 50 ? '一些' : '多一些';
}

/**
 * Direction a limb's far end must move, in words.
 * @param {string} f limb feature name
 * @param {number} actual current angle (deg)
 * @param {number} d target - actual (deg, wrapped)
 * @param {{view:'front'|'side', facing:number}} ctx
 */
export function limbDirections(f, actual, d, ctx) {
  const th = (actual + d / 2) * Math.PI / 180;
  const sgn = Math.sign(d);
  const bx = Math.cos(th) * sgn; // + towards the image right
  const by = Math.sin(th) * sgn; // + up
  let h;
  if (ctx.view === 'side') h = bx * (ctx.facing || 1) > 0 ? 'fwd' : 'back';
  else {
    const leftLimb = f[0] === 'l';
    // Facing the camera, the subject's left is the image right.
    h = (bx > 0) === leftLimb ? 'out' : 'in';
  }
  const v = by > 0 ? 'up' : 'down';
  const H = Math.abs(bx), V = Math.abs(by);
  if (H >= V) return V >= 0.6 * H ? [h, v] : [h];
  return H >= 0.6 * V ? [v, h] : [v];
}

/**
 * @param {{f:string,d:number,actual:number,target:number}} item from compare()
 * @param {{view?:'front'|'side', facing?:number, who?:string}} ctx
 * @returns {{id:string, text:string, part:string}}
 */
export function tipFor(item, ctx = {}) {
  const view = ctx.view || 'front';
  const facing = ctx.facing || 1;
  const who = ctx.who || '';
  const { f, d } = item;
  const amt = amountWord(d);
  const near0 = (x, lim) => Math.abs(x) < lim;
  let id, text;

  if (PART[f]) {
    const dirs = limbDirections(f, item.actual, d, { view, facing });
    const verbs = f.endsWith('Thigh') || f.endsWith('Shin') ? LEG_VERB : ARM_VERB;
    id = `${f}:${dirs.join('-')}`;
    text = dirs.length === 1
      ? `${PART[f]}${verbs[dirs[0]]}${amt}`
      : `${PART[f]}${DIR_WORD[dirs[0]]}、${DIR_WORD[dirs[1]]}挪${amt}`;
  } else if (f === 'torsoLean') {
    if (near0(item.target, 4)) { id = 'torsoLean:straight'; text = view === 'side' ? '上身挺直' : '身体站直，别歪'; }
    else if (view === 'side') {
      const fwd = d * facing > 0;
      id = `torsoLean:${fwd ? 'fwd' : 'back'}`;
      text = fwd ? `上身往前倾${amt}` : `上身往后靠${amt}`;
    } else {
      const left = d > 0; // image right = subject's left
      id = `torsoLean:${left ? 'l' : 'r'}`;
      text = `上半身往${left ? '左' : '右'}倾${amt}`;
    }
  } else if (f === 'bodyTurn') {
    id = `bodyTurn:${d > 0 ? 'more' : 'less'}`;
    text = d > 0 ? `身体再侧过来${amt}` : `身体转回来${amt}，更正对镜头`;
  } else if (f === 'headYaw') {
    if (near0(item.target, 8)) { id = 'headYaw:center'; text = '脸正对镜头'; }
    else {
      const left = d > 0;
      id = `headYaw:${left ? 'l' : 'r'}`;
      text = `脸往${left ? '左' : '右'}转${amt}`;
    }
  } else if (f === 'headPitch') {
    id = `headPitch:${d > 0 ? 'down' : 'up'}`;
    text = d > 0 ? `下巴收${amt}` : `下巴抬起来${amt}`;
  } else if (f === 'headRoll') {
    if (near0(item.target, 4)) { id = 'headRoll:straight'; text = '头摆正'; }
    else {
      const left = d > 0;
      id = `headRoll:${left ? 'l' : 'r'}`;
      text = `头往${left ? '左' : '右'}歪${amt}`;
    }
  } else {
    id = `${f}:?`;
    text = '姿势再调整一下';
  }
  return { id: who ? `${who}|${id}` : id, text: who + text, part: f };
}

/** The tip for the most important error, or null when nothing is outside tolerance. */
export function poseTip(result, ctx = {}) {
  const top = result.items.find((it) => !it.missing && it.e > 0 && it.w >= 0.3);
  if (top && (top.s < 1 || !result.missingKey?.length)) return tipFor(top, ctx);
  if (result.missingKey?.length) {
    const f = result.missingKey[0];
    const part = PART[f] || (f.startsWith('head') ? '脸' : '身体');
    return { id: `${ctx.who || ''}|seen:${f}`, text: `${ctx.who || ''}${part}没拍清楚，别挡住` };
  }
  return top ? tipFor(top, ctx) : null;
}

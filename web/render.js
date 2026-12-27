// Draws the live skeleton, the target pose as a ghost, and which part to fix.
import { BONES, SEGMENTS, ghostSkeleton } from './core/index.js';

const ACCENT = '#e0553f', GOOD = '#e6d6ad'; // cinnabar: the part to fix; champagne: pose is right

export function fitCanvas(canvas) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  }
  return { w, h, dpr };
}

/** Map raw video pixels to the on-screen canvas (the video uses object-fit: cover). */
export function viewTransform(vw, vh, cw, ch) {
  const s = Math.max(cw / vw, ch / vh);
  return { s, ox: (cw - vw * s) / 2, oy: (ch - vh * s) / 2 };
}

function bones(ctx, kp, map, style, highlight) {
  for (const [a, b] of BONES) {
    const p = kp[a], q = kp[b];
    if (!p || !q || p.v < 0.5 || q.v < 0.5) continue;
    const hot = highlight?.has(a) && highlight?.has(b);
    ctx.strokeStyle = hot ? ACCENT : style.color;
    ctx.lineWidth = hot ? style.width * 1.8 : style.width;
    ctx.beginPath();
    ctx.moveTo(...map(p)); ctx.lineTo(...map(q));
    ctx.stroke();
  }
  const nose = kp.nose, ls = kp.lShoulder, rs = kp.rShoulder;
  if (nose?.v >= 0.5 && ls?.v >= 0.5 && rs?.v >= 0.5) {
    const [x, y] = map(nose);
    const [ax, ay] = map(ls), [bx, by] = map(rs);
    const r = Math.hypot(ax - bx, ay - by) * 0.3;
    ctx.strokeStyle = highlight?.has('head') ? ACCENT : style.color;
    ctx.lineWidth = style.width;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
  }
}

function partJoints(f) {
  if (!f) return null;
  if (SEGMENTS[f]) return new Set(SEGMENTS[f].slice(0, 2));
  if (f === 'torsoLean' || f === 'bodyTurn') return new Set(['lShoulder', 'rShoulder', 'lHip', 'rHip']);
  if (f.startsWith('head')) return new Set(['head']);
  return null;
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{vw:number, vh:number}} video raw size
 * @param {object} res Coach.update result
 * @param {object} tpl compiled template
 * @param {{mirroredPreview:boolean}} view
 */
export function drawOverlay(canvas, video, res, tpl, view) {
  const { w, h, dpr } = fitCanvas(canvas);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (!res?.people?.length) return;
  const { s, ox, oy } = viewTransform(video.vw, video.vh, w, h);
  const map = (p) => [ox + p.x * s, oy + p.y * s];
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';

  const side = res.mirrored && tpl.compiled.mirrored ? tpl.compiled.mirrored : tpl.compiled.normal;
  const sides = tpl.people === 1 ? [side] : side.people;
  const hot = partJoints(res.tip?.part);
  let hotIndex = 0;
  if (tpl.people === 2 && res.tip?.text) {
    const screenLeft = res.tip.text.startsWith('左边的人');
    const rawLeft = view.mirroredPreview ? !screenLeft : screenLeft;
    hotIndex = rawLeft ? 0 : 1;
  }
  res.people.forEach((kp, i) => {
    const g = sides[i] && ghostSkeleton(sides[i], res.features?.[i], tpl.shot);
    if (g) {
      ctx.setLineDash([2, 6]);
      bones(ctx, g, map, { color: 'rgba(239,235,227,0.5)', width: 1.5 });
      ctx.setLineDash([]);
    }
    bones(ctx, kp, map, { color: res.pass ? GOOD : 'rgba(239,235,227,0.9)', width: 2 },
      res.phase === 'pose' && i === hotIndex ? hot : null);
  });
}

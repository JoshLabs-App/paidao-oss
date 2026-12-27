// 拍到 core — the profile step: Lightroom's built-in profiles ("looks") that presets name but do not carry, and the
// colour tables (LUTs) the user imported (core/lutprofile.js).
// A preset file only says "Modern 08 at 63 %"; the colours live inside Lightroom. The engine therefore uses its own
// measurement: Lightroom rendered a 17x17x17 colour lattice with the profile, and that table is interpolated here
// (scripts/lrcal/fit_look.py). A table the user imported under that name wins: it is the profile itself.
// A profile that is neither measured nor imported is skipped, and lrNotes says so.

import { LOOK_TABLES } from './lrlooktab.js';
import { srgbToPp, ppToSrgb } from './lrspace.js';
import { profileNamed, sampleProfile } from './lutprofile.js';

const cache = new Map();
function table(name) {
  if (!cache.has(name)) {
    const t = LOOK_TABLES[name];
    let bytes = null;
    if (t) {
      const bin = atob(t.data);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    }
    cache.set(name, t ? { n: t.n, bytes } : null);
  }
  return cache.get(name);
}

/** True when the engine can draw this profile. */
export function profileKnown(look) {
  return !!(look && (profileNamed(look.name) || LOOK_TABLES[look.name]));
}
/** How strong a look is laid on, 0..2 (Lightroom's 数量 slider, 0–200). */
const amountOf = (look) => { const a = Number(look?.amount ?? 1); return Number.isFinite(a) ? Math.min(2, Math.max(0, a)) : 1; };

/** An imported table as a step on a linear ProPhoto colour, like profileOp's measured ones. */
function importedOp(profile, a) {
  const o = [0, 0, 0], v = [0, 0, 0];
  return (c) => {
    ppToSrgb(c, o);
    sampleProfile(profile, o[0], o[1], o[2], v);
    for (let k = 0; k < 3; k++) o[k] = Math.min(1, Math.max(0, o[k] + a * (v[k] - o[k])));
    srgbToPp(o[0], o[1], o[2], c);
  };
}

/**
 * The profile as a step on a linear ProPhoto colour, or null (no profile, unknown profile, amount 0).
 * Amount 1 is the measured table; other amounts move along the straight line from the untouched colour.
 * @param {{name:string, amount:number}|null} look
 */
export function profileOp(look) {
  const a = look ? amountOf(look) : 0;
  if (!a) return null;
  const own = profileNamed(look.name);
  if (own) return importedOp(own, a);
  const t = table(look.name);
  if (!t) return null;
  const n = t.n, n1 = n - 1, tab = t.bytes, o = [0, 0, 0];
  return (c) => {
    ppToSrgb(c, o);
    const rf = o[0] * n1, gf = o[1] * n1, bf = o[2] * n1;
    const r0 = Math.min(n1 - 1, Math.floor(rf)), g0 = Math.min(n1 - 1, Math.floor(gf)), b0 = Math.min(n1 - 1, Math.floor(bf));
    const tr = rf - r0, tg = gf - g0, tb = bf - b0, at = ((b0 * n + g0) * n + r0) * 3, dg = n * 3, db = n * n * 3;
    for (let k = 0; k < 3; k++) {
      const c00 = tab[at + k] * (1 - tr) + tab[at + 3 + k] * tr, c10 = tab[at + dg + k] * (1 - tr) + tab[at + dg + 3 + k] * tr;
      const c01 = tab[at + db + k] * (1 - tr) + tab[at + db + 3 + k] * tr, c11 = tab[at + db + dg + k] * (1 - tr) + tab[at + db + dg + 3 + k] * tr;
      const v = ((c00 * (1 - tg) + c10 * tg) * (1 - tb) + (c01 * (1 - tg) + c11 * tg) * tb) / 255;
      o[k] = Math.min(1, Math.max(0, o[k] + a * (v - o[k])));
    }
    srgbToPp(o[0], o[1], o[2], c);
  };
}

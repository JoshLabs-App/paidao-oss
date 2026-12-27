import { PRESETS, RATIO_ORDER, CATEGORIES } from './core/index.js';
import { BUILTIN_PREFIX } from './looks.js';
import { IOS } from './files.js';

// Settings kept on the phone.
// Last choices are remembered: shape, filter (one picked after the shot counts too), front or
// back camera, voice, auto shutter, pose tab, filter order.
const PREFS_KEY = 'paidao.prefs';
export const prefs = (() => {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch { /* first run */ }
  // single keys written by the first published version (paidao.ratio, paidao.filter, …)
  const old = (k) => { try { return localStorage.getItem('paidao.' + k); } catch { return null; } };
  const legacy = {};
  for (const k of ['ratio', 'filter', 'facing', 'cat']) if (old(k) != null) legacy[k] = old(k);
  if (old('voice') != null) legacy.voice = old('voice') !== '0';
  if (old('auto') != null) legacy.auto = old('auto') !== '0';
  const out = { pinned: [], autoDownload: !IOS, ratio: '1:1', filter: 'mono', facing: 'environment', voice: true, auto: true, cat: CATEGORIES[0].id, ...legacy, ...p };
  if (!RATIO_ORDER.includes(out.ratio)) out.ratio = '1:1';
  // a built-in Lightroom preset is not in the list yet at this point (loadBuiltinLooks)
  if (!PRESETS[out.filter] && !String(out.filter).startsWith(BUILTIN_PREFIX)) out.filter = 'mono';
  if (!CATEGORIES.some((c) => c.id === out.cat)) out.cat = CATEGORIES[0].id;
  if (out.facing !== 'user') out.facing = 'environment';
  return out;
})();
export const savePrefs = () => { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* private mode */ } };

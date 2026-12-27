import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEMPLATES, skeletonFor, CATEGORIES } from '../core/templates/index.js';
import { extractFeatures } from '../core/features.js';
import { compare, compareBest, PASS_SCORE } from '../core/score.js';
import { PRESETS } from '../core/color.js';
import { templateSvg } from '../core/illustrate.js';
import { Coach } from '../core/coach.js';
import { placement } from './synth.js';

test('there are 30 templates with unique ids and complete text', () => {
  assert.equal(TEMPLATES.length, 30);
  assert.equal(new Set(TEMPLATES.map((t) => t.id)).size, 30);
  const cats = new Set(CATEGORIES.map((c) => c.id));
  for (const t of TEMPLATES) {
    assert.ok(t.name && t.desc && t.shoot, t.id);
    assert.ok(Array.isArray(t.steps) && t.steps.length >= 2, `${t.id} steps`);
    assert.ok(cats.has(t.cat), `${t.id} category`);
    assert.ok(PRESETS[t.preset], `${t.id} preset ${t.preset}`);
    assert.ok(['front', 'side'].includes(t.view), `${t.id} view`);
    if (t.people === 2) assert.ok(t.poses?.length === 2 && t.pair?.dx > 0, `${t.id} pair`);
  }
  assert.ok(TEMPLATES.filter((t) => t.people === 2).length >= 3, 'some two-person poses');
  assert.ok(TEMPLATES.filter((t) => t.cat === 'sit').length >= 5, 'some sitting poses');
});

test('every template passes against its own skeleton, and its mirror image', () => {
  for (const t of TEMPLATES.filter((x) => x.people === 1)) {
    for (const mirrored of [false, true]) {
      const side = mirrored ? t.compiled.mirrored : t.compiled.normal;
      const f = extractFeatures(skeletonFor(side.pose, t.shot));
      const r = compareBest(f, t.compiled);
      assert.ok(r.pass, `${t.id}${mirrored ? ' (mirrored)' : ''} score ${r.score}`);
      assert.ok(r.score >= 98, `${t.id} self score ${r.score}`);
      const symmetric = compare(f, t.compiled.normal).score === compare(f, t.compiled.mirrored).score;
      if (!symmetric) assert.equal(r.mirrored, mirrored, `${t.id} picks the right side`);
    }
  }
});

test('two-person templates pass with both people in place', () => {
  const img = { w: 1280, h: 960 };
  for (const t of TEMPLATES.filter((x) => x.people === 2)) {
    const pl = placement(t, img);
    const s = pl.scale * 0.8;
    const ppl = t.compiled.normal.people.map((p, i) => skeletonFor(p.pose, t.shot, { cx: img.w / 2 + (i - 0.5) * t.pair.dx * s, cy: pl.cy, scale: s }));
    const c = new Coach(t, { mode: 'helper', width: img.w, height: img.h });
    let r;
    for (let i = 0; i < 5; i++) r = c.update({ people: ppl, t: i * 33 });
    assert.ok(r.pass, `${t.id}: score ${r.score} tip ${r.tip?.text}`);
  }
});

test('no two different templates are mutually indistinguishable', () => {
  const singles = TEMPLATES.filter((t) => t.people === 1);
  const passes = new Set();
  for (const a of singles) {
    const f = extractFeatures(skeletonFor(a.pose, a.shot));
    for (const b of singles) {
      if (a === b) continue;
      const upper = (t) => t.shot === 'half' || t.shot === 'close';
      if (upper(a) !== upper(b)) continue; // the user picks the template; shots don't mix
      if (compareBest(f, b.compiled).score >= PASS_SCORE) passes.add(`${a.id}>${b.id}`);
    }
  }
  const mutual = [...passes].filter((p) => { const [a, b] = p.split('>'); return passes.has(`${b}>${a}`); });
  assert.deepEqual(mutual, [], 'pairs that pass each other');
});

test('illustrations are valid SVG for every template, both sides', () => {
  for (const t of TEMPLATES) {
    for (const mirrored of [false, true]) {
      const svg = templateSvg(t, { mirrored });
      assert.match(svg, /^<svg [^>]*viewBox="-?\d+ -?\d+ \d+ \d+"/);
      assert.ok(svg.endsWith('</svg>'));
      assert.ok(!svg.includes('NaN'), `${t.id} has NaN`);
      assert.equal((svg.match(/<circle/g) || []).length, 2 * t.people, `${t.id} heads`);
    }
  }
});

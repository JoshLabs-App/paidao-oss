// Real-body check on COCO 2017 keypoint annotations (CC BY 4.0; annotations only, no photos).
//   node scripts/e2e-coco.mjs path/to/person_keypoints_val2017.json
// Real people in COCO are doing all sorts of things, so almost none of them should "pass"
// a given template by accident, and the feature extractor must cope with every body.
// Writes docs/E2E-COCO.md. Exits 1 if a template passes too many random people.
import { readFileSync, writeFileSync } from 'node:fs';
import { fromCoco } from '../core/joints.js';
import { extractFeatures } from '../core/features.js';
import { compare, compareBest } from '../core/score.js';
import { TEMPLATES } from '../core/templates/index.js';

const file = process.argv[2];
if (!file) { console.error('usage: node scripts/e2e-coco.mjs person_keypoints_val2017.json'); process.exit(2); }
const data = JSON.parse(readFileSync(file, 'utf8'));
const people = data.annotations.filter((a) => !a.iscrowd && a.num_keypoints >= 10).map((a) => fromCoco(a.keypoints));

let ok = 0, crashed = 0;
const feats = [];
for (const kp of people) {
  try {
    const f = extractFeatures(kp);
    if (f.ok) { ok++; feats.push(f); }
  } catch { crashed++; }
}
const MAX_RATE = 0.03; // a template may match at most 3% of random real people
const rows = [];
for (const t of TEMPLATES) {
  let pass = 0;
  for (const f of feats) {
    const r = t.people === 1 ? compareBest(f, t.compiled) : compare(f, t.compiled.normal.people[0]);
    if (r.pass) pass++;
  }
  const side = t.people === 1 ? t.compiled.normal : t.compiled.normal.people[0];
  // Templates with no stand-out feature (e.g. a head tilt) are close to how people stand anyway.
  rows.push({ id: t.id, name: t.name, rate: pass / feats.length, distinctive: side.key.length > 0 });
}
rows.sort((a, b) => b.rate - a.rate);
const bad = rows.filter((r) => r.distinctive && r.rate > MAX_RATE);
const md = `# 拍到 真实人体检查（COCO 2017 验证集关键点）

数据：COCO 2017 person keypoints 验证集标注（CC BY 4.0，只用关节坐标，不用照片）。
取至少标了 10 个关节、不是人群的标注，共 ${people.length} 人。

- 能算出姿态特征：${ok} 人（${(ok / people.length * 100).toFixed(1)}%），出错 ${crashed} 人
- 随机真人“碰巧通过”有明显特征的模板的比例，上限 ${MAX_RATE * 100}%：${bad.length ? '有 ' + bad.length + ' 个超了' : '全部在上限内'}

| 模板 | 碰巧通过 |
|---|---|
${rows.slice(0, 12).map((r) => `| ${r.name}${r.distinctive ? '' : '（接近自然站姿，不设上限）'} | ${(r.rate * 100).toFixed(2)}% |`).join('\n')}
`;
writeFileSync(new URL('../docs/E2E-COCO.md', import.meta.url), md);
console.log(md);
process.exit(crashed || bad.length ? 1 : 0);

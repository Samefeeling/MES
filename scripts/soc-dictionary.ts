// SOC parameter dictionary: export and sync check (skill soc-hmi-redesign
// Phase 8). One dictionary for the photo reader, the stored data, the HMI and
// the lookup page: built from src/dal/soc-layouts.json.
//
//   npm run soc:dictionary -- --out dict.json
//       every box: ID, machine, template version, page, block, row, column,
//       unit, label, legacy columns; plus a fingerprint of the templates
//   npm run soc:dictionary -- --skill <hmi_templates.json>
//       the reading template of the soc-sheet-digitizer-v2 skill: per press
//       the template version and status, and per page (in the press's tab
//       order) the block grid as drawn (labels, heads, box IDs) and every box
//       to read, stage boxes included; same fingerprint as the dictionary
//   npm run soc:dictionary -- --check <layouts.json> [<more.json> ...]
//       compares another copy (SOC skill assets/hmi_layouts.json,
//       PMDSOC/Export/layouts.json) with the MES copy, box by box; exit 1 on
//       any difference, so a stale copy cannot go unnoticed.
import { readFileSync, writeFileSync } from 'node:fs';
import layoutsJson from '../src/dal/soc-layouts.json';
import type { SocLayouts } from '../src/core/soc-layout';
import { dictionaryOf, skillTemplates } from './soc-dictionary-lib';

const own = dictionaryOf(layoutsJson as unknown as SocLayouts);
const args = process.argv.slice(2);
const oi = args.indexOf('--out');
if (oi >= 0) {
  writeFileSync(args[oi + 1], JSON.stringify({ built: new Date().toISOString(), source: 'src/dal/soc-layouts.json', ...own }, null, 1));
  console.log(`${own.entries.length} boxes, fingerprint ${own.fingerprint} → ${args[oi + 1]}`);
}
const si = args.indexOf('--skill');
if (si >= 0) {
  const t = skillTemplates(layoutsJson as unknown as SocLayouts, own.fingerprint);
  writeFileSync(args[si + 1], JSON.stringify({ built: new Date().toISOString().slice(0, 10), ...t }, null, 1) + '\n');
  console.log(`reading templates, fingerprint ${own.fingerprint} → ${args[si + 1]}`);
}
const ci = args.indexOf('--check');
let bad = 0;
if (ci >= 0) {
  const mine = new Map(own.entries.map((e) => [e.id, JSON.stringify(e)]));
  for (const f of args.slice(ci + 1).filter((a) => !a.startsWith('--'))) {
    const other = dictionaryOf(JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, '')) as SocLayouts);
    const theirs = new Map(other.entries.map((e) => [e.id, JSON.stringify(e)]));
    const missing = [...mine.keys()].filter((k) => !theirs.has(k));
    const extra = [...theirs.keys()].filter((k) => !mine.has(k));
    const changed = [...mine.keys()].filter((k) => theirs.has(k) && theirs.get(k) !== mine.get(k));
    console.log(`${f}: fingerprint ${other.fingerprint} (MES ${own.fingerprint}); missing ${missing.length}, extra ${extra.length}, changed ${changed.length}`);
    for (const k of [...missing.slice(0, 20).map((k) => '  missing ' + k), ...extra.slice(0, 20).map((k) => '  extra   ' + k), ...changed.slice(0, 20).map((k) => '  changed ' + k)]) console.log(k);
    bad += missing.length + extra.length + changed.length;
  }
}
if (oi < 0 && ci < 0 && si < 0) console.log(`${own.entries.length} boxes, fingerprint ${own.fingerprint}`);
if (bad) process.exitCode = 1;

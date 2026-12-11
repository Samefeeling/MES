// SOC parameter dictionary: export and sync check (skill soc-hmi-redesign
// Phase 8). One dictionary for the photo reader, the stored data, the HMI and
// the lookup page: built from src/dal/soc-layouts.json.
//
//   npm run soc:dictionary -- --out dict.json
//       every box: ID, machine, template version, page, block, row, column,
//       unit, label, legacy columns; plus a fingerprint of the templates
//   npm run soc:dictionary -- --check <layouts.json> [<more.json> ...]
//       compares another copy (SOC skill assets/hmi_layouts.json,
//       PMDSOC/Export/layouts.json) with the MES copy, box by box; exit 1 on
//       any difference, so a stale copy cannot go unnoticed.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import layoutsJson from '../src/dal/soc-layouts.json';
import type { SocLayouts } from '../src/core/soc-layout';
import { registryFor } from '../src/core/soc/parameter-registry';

type Entry = { id: string; machine: string; templateVersion: string; page: string; block: number; row: number; col: number; stage?: string; unit: string; label: string; cols: string[]; patterns: string[] };

export function dictionaryOf(L: SocLayouts): { fingerprint: string; entries: Entry[] } {
  const entries: Entry[] = [];
  for (const press of Object.keys(L.layouts)) {
    const reg = registryFor(L, press);
    if (reg.ns !== 'machine') continue;
    for (const p of reg.params)
      entries.push({
        id: p.id, machine: press, templateVersion: L.layouts[press].template?.version ?? '', page: p.pageId, block: p.block, row: p.row, col: p.col,
        ...(p.stage ? { stage: `${p.stage.group}:${p.stage.stage}:${p.stage.field}` } : {}), unit: p.unit, label: p.label, cols: p.cols, patterns: p.patterns,
      });
  }
  entries.sort((a, b) => a.id.localeCompare(b.id));
  const fingerprint = createHash('sha256').update(JSON.stringify(entries)).digest('hex').slice(0, 16);
  return { fingerprint, entries };
}

const own = dictionaryOf(layoutsJson as unknown as SocLayouts);
const args = process.argv.slice(2);
const oi = args.indexOf('--out');
if (oi >= 0) {
  writeFileSync(args[oi + 1], JSON.stringify({ built: new Date().toISOString(), source: 'src/dal/soc-layouts.json', ...own }, null, 1));
  console.log(`${own.entries.length} boxes, fingerprint ${own.fingerprint} → ${args[oi + 1]}`);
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
if (oi < 0 && ci < 0) console.log(`${own.entries.length} boxes, fingerprint ${own.fingerprint}`);
if (bad) process.exitCode = 1;

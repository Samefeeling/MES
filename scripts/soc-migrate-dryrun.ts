// SOC box-ID migration — DRY RUN ONLY (skill soc-hmi-redesign §13).
//
//   npm run soc:migrate-dryrun -- <PMD_SOC export .json|.csv> [--out report.json]
//
// Reads an export of the standards (PMDSOC/Export/PMD_SOC.json or a list CSV
// export) and reports, per standard and press, what the box-ID model finds:
//   merged     one box stored under several keys with the same value (the
//              old column and a label): shown once; an edit keeps them equal
//   conflicts  one box stored under several keys with different values (e.g.
//              EjectorCount 2 and "… Count @B1.MOLD.COUNT" 5 from an old
//              intake): shown in the box, marked, in the review queue
//   review     values with no box (by reason)
// Nothing is written to SharePoint: the MES reads the old data as it is. A
// clean-up of conflicts is a normal SOC edit (a new revision, in History).
import { readFileSync, writeFileSync } from 'node:fs';
import layoutsJson from '../src/dal/soc-layouts.json';
import type { SocLayouts } from '../src/core/soc-layout';
import { standardFromRow } from '../src/dal/soc-export';
import { registryFor } from '../src/core/soc/parameter-registry';
import { boxValue, routeView } from '../src/core/soc/routing';

const L = layoutsJson as unknown as SocLayouts;
const file = process.argv[2];
if (!file) throw Error('usage: soc:migrate-dryrun -- <PMD_SOC.json|csv> [--out report.json]');
const text = readFileSync(file, 'utf8').replace(/^﻿/, '');
function csv(t: string): Array<Record<string, string>> {
  const out: string[][] = [];
  let row: string[] = [];
  let f = '';
  let q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '"') {
        if (t[i + 1] === '"') {
          f += '"';
          i++;
        } else q = false;
      } else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(f);
      f = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(f);
      out.push(row);
      row = [];
      f = '';
    } else f += c;
  }
  if (f || row.length) out.push([...row, f]);
  const [h, ...b] = out;
  return b.filter((r) => r.length > 5).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i] ?? ''])));
}
const rows = file.endsWith('.json') ? (JSON.parse(text) as Array<Record<string, unknown>>) : csv(text);
const report: Array<{ title: string; press: string; merged: string[]; conflicts: Array<{ id: string; values: string[] }>; review: Record<string, number> }> = [];
for (const r of rows) {
  const std = standardFromRow(r as never);
  if (!L.layouts[std.press]) continue;
  const routed = routeView(registryFor(L, std.press), { values: std.values, ms: std.ms }, L);
  const merged: string[] = [];
  const conflicts: Array<{ id: string; values: string[] }> = [];
  for (const [id, ev] of routed.machine) {
    if (ev.length < 2) continue;
    const b = boxValue(ev);
    if (b?.conflict) conflicts.push({ id, values: b.evidence.map((e) => `${e.value} (${e.key})`) });
    else merged.push(id);
  }
  const review: Record<string, number> = {};
  for (const it of routed.review) review[it.reason] = (review[it.reason] ?? 0) + 1;
  report.push({ title: std.title, press: std.press, merged, conflicts, review });
}
const byPress = new Map<string, { standards: number; merged: number; conflicts: number; review: number }>();
for (const x of report) {
  const p = byPress.get(x.press) ?? { standards: 0, merged: 0, conflicts: 0, review: 0 };
  p.standards++;
  p.merged += x.merged.length;
  p.conflicts += x.conflicts.length;
  p.review += Object.values(x.review).reduce((a, b) => a + b, 0);
  byPress.set(x.press, p);
}
console.log('DRY RUN — nothing written.\n\n| Press | Standards | Boxes under several keys (same value) | Conflicts | Review items |\n|---|---|---|---|---|');
for (const [p, s] of [...byPress].sort()) console.log(`| ${p} | ${s.standards} | ${s.merged} | ${s.conflicts} | ${s.review} |`);
for (const x of report) for (const c of x.conflicts) console.log(`CONFLICT ${x.title} ${c.id}: ${c.values.join(' / ')}`);
const oi = process.argv.indexOf('--out');
if (oi > 0) writeFileSync(process.argv[oi + 1], JSON.stringify({ dryRun: true, built: new Date().toISOString(), source: file, report }, null, 1));

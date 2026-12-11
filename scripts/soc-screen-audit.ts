// SOC screen audit: runs the MES screen model over every row of a PMD_SOC
// export (CSV) and reports, per press, which values do not land in a fixed box
// of the press's HMI screens (catch-all list, "Other values", columns no screen
// shows). Used to map new HMI photos box by box.
//
//   npm run audit:soc -- path/to/PMD_SOC.csv
//
// Paper-to-screen calibration (user 2026-12-11): with the record export
// (PMDSOC/Export/PMD_SOCRecord.json) it learns, from dies that have both a
// paper setting sheet and HMI photos on the same press, which screen box each
// paper value belongs in. Workers write down only the key values, so a paper
// sheet is a small part of the screens; the mapping lets a new SOC start from
// a paper sheet on the right boxes.
//
//   npm run audit:soc -- PMD_SOCRecord.json [--out map.json] [--apply]
//
//   --apply adds the paper labels found (2 dies or more, agreeing in most
//   pairs) as alternatives of their box in src/dal/soc-layouts.json.
//
// The export holds production settings: keep it out of the repository.
import { readFileSync, writeFileSync } from 'node:fs';
import { calibrate } from './soc-paper-calibrate';
import { standardFromRow } from '../src/dal/soc-export';
import { auxPages, type SocLayouts, type SocView } from '../src/core/soc-layout';
import { screenModel } from '../src/core/soc/screen-model';
import { hrZoneCount } from '../src/core/soc';
import layoutsJson from '../src/dal/soc-layouts.json';

const today = new Date().toISOString().slice(0, 10);
const L = layoutsJson as unknown as SocLayouts;

function parseCsv(t: string): string[][] {
  const out: string[][] = []; let row: string[] = []; let f = ''; let q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(f); out.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); out.push(row); }
  return out;
}
/**
 * Every standard of a PMD_SOC export through the production screen model
 * (src/core/soc/screen-model.ts — the code the SOC page runs): per press, the
 * values in the review queue (no box, ambiguous, unknown ID, conflict), the
 * device-page check, and how every key was disposed of. A value counts as
 * placed only when the screen model draws it in a box.
 */
function auditCsv(file: string): void {
  const [head, ...body] = parseCsv(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const rows = body.filter((r) => r.length > 5).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
  const stds = rows.map((r) => standardFromRow(r as never));
  const byTool = new Map<string, number>();
  for (const s of stds) byTool.set(s.die, Math.max(byTool.get(s.die) ?? 0, hrZoneCount(s.values)));
  type Rep = { n: number; review: Map<string, number>; disp: Map<string, number>; dev: string[] };
  const rep = new Map<string, Rep>();
  for (const std of stds) {
    const press = std.press;
    const R = rep.get(press) ?? { n: 0, review: new Map(), disp: new Map(), dev: [] };
    rep.set(press, R);
    R.n++;
    const view: SocView = { values: std.values, ms: std.ms };
    const m = screenModel(L, press, view, { equip: std.equip, today, dieZones: byTool.get(std.die) });
    for (const r of m.review) R.review.set(`${r.reason}: ${r.key}`, (R.review.get(`${r.reason}: ${r.key}`) ?? 0) + 1);
    for (const d of m.disposition.values()) R.disp.set(d.to, (R.disp.get(d.to) ?? 0) + 1);
    const eq = std.equip ?? {};
    const autoAux = new Set(auxPages(L, press, view, { equip: { ...eq, on: {} }, today, dieZones: byTool.get(std.die) }).map((a) => a.aux));
    for (const d of ['dme', 'gas', 'vg', 'heat', 'robot'] as const) {
      const inUse = eq.on?.[d] ?? autoAux.has(d);
      const page = m.aux.some((a) => a.aux === d);
      if (inUse !== page) R.dev.push(`${std.title}: ${d} panel=${inUse ? 'in use' : 'not used'} page=${page ? 'shown' : 'hidden'}`);
    }
    if (!m.layout) R.dev.push(`${std.title}: no HMI layout for press ${press}`);
  }
  const top = (mp: Map<string, number>, n = 400) => [...mp].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([k, v]) => `    ${v}x ${k}`).join('\n');
  for (const [p, R] of [...rep].sort()) {
    console.log(`\n=== ${p}: ${R.n} standards; ${Object.fromEntries(R.disp) && JSON.stringify(Object.fromEntries(R.disp))}; review ${R.review.size} labels, device mismatches ${R.dev.length}`);
    if (R.dev.length) console.log('  DEVICES\n' + R.dev.map((d) => '    ' + d).join('\n'));
    if (R.review.size) console.log('  REVIEW QUEUE\n' + top(R.review));
  }
}

/**
 * HMI photo records only (SOC-T screen photos, MES batches): every value read
 * from a press screen must be drawn in a box of that press — checked on the
 * production screen model, value by value: the box it is drawn in (ID), not
 * merely "some page took it". Lists, per record, what goes to the review queue.
 *
 *   npm run audit:soc -- PMD_SOCRecord.json --photos [press ...] [--tag out.json]
 *
 * --tag writes, per record, the box ID each screen value is drawn in
 * ({recordId: {label: id}}), so the readings can carry their box ID
 * (SOC skill: layout_ids.py tag).
 */
function auditPhotos(file: string, args: string[]): void {
  const ti = args.indexOf('--tag');
  const tagOut = ti >= 0 ? args[ti + 1] : '';
  const only = args.filter((a, i) => a !== '--tag' && i !== ti + 1);
  const tags: Record<string, Record<string, string>> = {};
  type Row = { RecordId: string; Press: string; Kind: string; Template: string; Retired: string; ValuesJson: string; MSJson: string };
  const rows = (JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as Row[]).filter(
    (r) => r.Kind === 'SOC-T' && r.Retired !== 'True' && /screen|HMI|text screens|touch/i.test(r.Template) && !/SETTING SHEET|paper/i.test(r.Template) && (!only.length || only.includes(r.Press)),
  );
  let total = 0;
  let wrongValue = 0;
  for (const r of rows.sort((a, b) => a.Press.localeCompare(b.Press) || a.RecordId.localeCompare(b.RecordId))) {
    const view: SocView = { values: JSON.parse(r.ValuesJson || '{}'), ms: JSON.parse(r.MSJson || '{}') };
    const m = screenModel(L, r.Press, view, { today });
    const tag: Record<string, string> = {};
    for (const bl of m.shown)
      for (const b of bl)
        for (const c of b.rows.flat()) {
          if (c.kind !== 'value' || !c.id || c.value === '') continue;
          for (const k of [c.key, ...(c.also ?? [])].filter((x) => x.startsWith('ms:'))) {
            tag[k.slice(3)] = c.id;
            // the box must show the value it was read with (a conflict is marked, and counted)
            const read = (view.ms[k.slice(3)]?.[0] ?? '').trim();
            if (read !== '' && !c.conflict && read !== c.value && Number(read) !== Number(c.value)) wrongValue++;
          }
        }
    tags[r.RecordId] = tag;
    total += m.review.length;
    console.log(`${r.Press}  ${r.RecordId}  review ${m.review.length}`);
    for (const k of m.review) console.log(`    [${k.reason}] ${k.key} = ${k.value}${k.candidates?.length ? ' → ' + k.candidates.join(' | ') : ''}`);
  }
  console.log(`\n${rows.length} photo records, ${total} values in the review queue, ${wrongValue} boxes showing another value than read`);
  if (tagOut) writeFileSync(tagOut, JSON.stringify(tags, null, 1));
}

const arg = process.argv[2] ?? '';
if (arg.endsWith('.json') && process.argv[3] === '--photos') auditPhotos(arg, process.argv.slice(4));
else if (arg.endsWith('.json')) calibrate(arg, process.argv.slice(3), L, { readFileSync, writeFileSync });
else auditCsv(arg);

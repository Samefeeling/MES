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
import { auxPages, msKeysOf, pagesFor, recordNotes, resolvePages, unshownCols, type SocLayouts, type SocView } from '../src/core/soc-layout';
import { hrZoneCount } from '../src/core/soc';
import layoutsJson from '../src/dal/soc-layouts.json';

const today = new Date().toISOString().slice(0, 10);
const L = layoutsJson as unknown as SocLayouts;
const NOT_SCREEN = /^(MachineSpecific|ToConfirm|Product|Material|Colour|SetBy|ItemNumbers|PressUnit|SpeedUnit|SpecialInstruction|Variant|Hold_Total_s|GasDelay_minus_Hold_s|Gas_Use|Gas_Stages|Gas_Trigger|VG_|DME_|Weight_g|Cycle_s)/;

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
function auditCsv(file: string): void {
  const [head, ...body] = parseCsv(readFileSync(file, 'utf8').replace(/^﻿/, ''));
  const rows = body.filter((r) => r.length > 5).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
  const stds = rows.map((r) => standardFromRow(r as never));
  const byTool = new Map<string, number>();
  for (const s of stds) byTool.set(s.die, Math.max(byTool.get(s.die) ?? 0, hrZoneCount(s.values)));

  type Rep = { n: number; more: Map<string, number>; other: Map<string, number>; cols: Map<string, number>; dev: string[] };
  const rep = new Map<string, Rep>();
  for (const std of stds) {
    const press = std.press;
    const R = rep.get(press) ?? { n: 0, more: new Map(), other: new Map(), cols: new Map(), dev: [] };
    rep.set(press, R); R.n++;
    const { layout, pages } = pagesFor(L, press);
    const view: SocView = { values: std.values, ms: std.ms };
    const aux = auxPages(L, press, view, { equip: std.equip, today, dieZones: byTool.get(std.die) });
    const auxMs = new Set(aux.flatMap((a) => a.blocks.flatMap((b) => b.rows.flat())).flatMap(msKeysOf).concat(aux.flatMap((a) => a.hidden ?? [])));
    const shown = resolvePages(pages, { ...view, ms: Object.fromEntries(Object.entries(view.ms).filter(([k]) => !auxMs.has(k))) });
    const seen = new Set<string>();
    shown.forEach((bl, pi) => bl.forEach((b) => b.rows.flat().forEach((c) => {
      if (c.kind !== 'value') return;
      msKeysOf(c).forEach((k) => seen.add(k));
      if (!c.key.startsWith('ms:')) return;
      if (pages[pi].blocks.some((x) => x.ms && x.t === b.title) && c.value) { const k = `${pages[pi].tab.replace(/\n/g, " ")} :: ${c.key.slice(3)}`; R.more.set(k, (R.more.get(k) ?? 0) + 1); }
    })));
    const left = Object.keys(view.ms).filter((k) => !auxMs.has(k) && !seen.has(k) && !/^(\[[^\]]*\] *)?Monitor/i.test(k));
    const { taken } = recordNotes(L, view, left);
    for (const k of left.filter((k) => !taken.has(k))) R.other.set(k, (R.other.get(k) ?? 0) + 1);
    const derived = L.machines?.[press]?.derived ?? {};
    for (const c of unshownCols(pages, aux, view, NOT_SCREEN).filter((c) => !/^Cool_/.test(c) && !(c in derived))) R.cols.set(c, (R.cols.get(c) ?? 0) + 1);
    const eq = std.equip ?? {};
    if ((process.env.FOCUS ?? '').split(',').includes(std.title.split('|')[0])) console.log('FOCUS', std.title, 'pages:', aux.map((a) => a.aux).join(','), 'equip:', JSON.stringify(std.equip ?? {}).slice(0, 120));
    const autoAux = new Set(auxPages(L, press, view, { equip: { ...eq, on: {} }, today, dieZones: byTool.get(std.die) }).map((a) => a.aux));
    for (const d of ['dme', 'gas', 'vg', 'heat', 'robot'] as const) {
      const inUse = eq.on?.[d] ?? autoAux.has(d);
      const page = aux.some((a) => a.aux === d);
      if (inUse !== page) R.dev.push(`${std.title}: ${d} panel=${inUse ? 'in use' : 'not used'} page=${page ? 'shown' : 'hidden'}`);
    }
    if (!layout) R.dev.push(`${std.title}: no HMI layout for press ${press}`);
  }
  const top = (m: Map<string, number>, n = 400) => [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([k, v]) => `    ${v}x ${k}`).join('\n');
  for (const [p, R] of [...rep].sort()) {
    console.log(`\n=== ${p}: ${R.n} standards; more ${R.more.size} labels, other ${R.other.size}, cols ${R.cols.size}, device mismatches ${R.dev.length}`);
    if (R.dev.length) console.log('  DEVICES\n' + R.dev.map((d) => '    ' + d).join('\n'));
    if (R.cols.size) console.log('  COLUMNS NOT ON A SCREEN\n' + top(R.cols));
    if (R.more.size) console.log('  MORE ON THIS SCREEN\n' + top(R.more));
    if (R.other.size) console.log('  OTHER\n' + top(R.other));
  }
}

/**
 * HMI photo records only (SOC-T screen photos, MES batches): every value read
 * from a press screen must land in a box of that press's screens. Lists, per
 * record, the screen values that would go under "Other".
 *
 *   npm run audit:soc -- PMD_SOCRecord.json --photos [press ...] [--tag out.json]
 *
 * --tag writes, per record, the box ID each screen value landed in
 * ({recordId: {label: id}}), so the readings can carry their box ID
 * (SOC skill: layout_ids.py tag).
 */
function auditPhotos(file: string, args: string[]): void {
  const ti = args.indexOf('--tag');
  const tagOut = ti >= 0 ? args[ti + 1] : '';
  const only = args.filter((a, i) => a !== '--tag' && i !== ti + 1);
  const tags: Record<string, Record<string, string>> = {};
  type Row = { RecordId: string; Press: string; Kind: string; Template: string; Retired: string; ValuesJson: string; MSJson: string };
  const rows = (JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, '')) as Row[]).filter(
    (r) => r.Kind === 'SOC-T' && r.Retired !== 'True' && /screen|HMI|text screens|touch/i.test(r.Template) && !/SETTING SHEET|paper/i.test(r.Template) && (!only.length || only.includes(r.Press)),
  );
  let total = 0;
  for (const r of rows.sort((a, b) => a.Press.localeCompare(b.Press) || a.RecordId.localeCompare(b.RecordId))) {
    const view: SocView = { values: JSON.parse(r.ValuesJson || '{}'), ms: JSON.parse(r.MSJson || '{}') };
    const { pages } = pagesFor(L, r.Press);
    const aux = auxPages(L, r.Press, view, { today });
    const auxMs = new Set(aux.flatMap((a) => a.blocks.flatMap((b) => b.rows.flat())).flatMap(msKeysOf).concat(aux.flatMap((a) => a.hidden ?? [])));
    const seen = new Set<string>();
    const tag: Record<string, string> = {};
    for (const bl of resolvePages(pages, { ...view, ms: Object.fromEntries(Object.entries(view.ms).filter(([k]) => !auxMs.has(k))) }))
      for (const b of bl)
        for (const c of b.rows.flat())
          msKeysOf(c).forEach((k) => {
            seen.add(k);
            if (c.kind === 'value' && c.id) tag[k] = c.id;
          });
    tags[r.RecordId] = tag;
    const left = Object.keys(view.ms).filter((k) => !auxMs.has(k) && !seen.has(k) && !/^(\[[^\]]*\] *)?Monitor/i.test(k));
    const { taken } = recordNotes(L, view, left);
    const other = left.filter((k) => !taken.has(k));
    total += other.length;
    console.log(`${r.Press}  ${r.RecordId}  other ${other.length}`);
    for (const k of other) console.log(`    ${k} = ${(view.ms[k] as string[]).filter(Boolean).join(' ')}`);
  }
  console.log(`\n${rows.length} photo records, ${total} screen values without a box`);
  if (tagOut) writeFileSync(tagOut, JSON.stringify(tags, null, 1));
}

const arg = process.argv[2] ?? '';
if (arg.endsWith('.json') && process.argv[3] === '--photos') auditPhotos(arg, process.argv.slice(4));
else if (arg.endsWith('.json')) calibrate(arg, process.argv.slice(3), L, { readFileSync, writeFileSync });
else auditCsv(arg);

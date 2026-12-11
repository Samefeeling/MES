// Real-photo acceptance (skill soc-hmi-redesign §18). Independent of the
// screen code: the EXPECTED side is a person's box-by-box annotation of a real
// HMI photo (machine, template version, page, box ID, block, row, column,
// value, unit, state); the ACTUAL side is the reader's read.json for that
// photo, taken through the production chain (snapshot → intake → stored row →
// reload → screen model). Nothing here generates expectations.
//
// Photos, read.json and annotations hold production settings: they live in a
// protected local folder (SOC_GOLDEN_DIR), never in git.
import type { SocReadResult, SocStandard } from '../soc';
import { applyChanges, readProposals } from '../soc';
import type { SocLayouts } from '../soc-layout';
import { isReadV2, type SocReadV2, v2ToV1 } from './photo-snapshot';
import { screenModel } from './screen-model';

export interface SocGoldenCell {
  id: string;
  block: number;
  row: number;
  column: number;
  value: string;
  unit?: string;
  state?: 'read' | 'uncertain' | 'unreadable' | 'off';
}

export interface SocGoldenExpected {
  machine: string;
  templateVersion: string;
  page: string;
  referencePhoto: string;
  /** Who checked the photo box by box, and when (required: no annotator, no verification). */
  annotatedBy: string;
  annotatedAt: string;
  cells: SocGoldenCell[];
}

export interface SocGoldenResult {
  machine: string;
  page: string;
  photo: string;
  cells: number;
  wrongPosition: string[];
  wrongValue: string[];
  wrongUnit: string[];
  missing: string[];
  /** Values drawn on the page that the annotation does not have (not on the photo). */
  extra: string[];
  verdict: 'PASS' | 'FAIL' | 'NOT VERIFIED';
  note?: string;
}

/** Template page index of a page ID or tab ("VALVE_GATE_1", "VALVE\nGATE 1"). */
function pageIndex(layouts: SocLayouts, machine: string, page: string): number {
  const norm = (s: string) => s.replace(/[^A-Za-z0-9]+/g, '').toUpperCase();
  return (layouts.layouts[machine]?.pages ?? []).findIndex((p) => norm(p.tab) === norm(page) || norm(p.title ?? '') === norm(page));
}

export function compareGolden(layouts: SocLayouts, expected: SocGoldenExpected, read: SocReadResult | SocReadV2, today = '2026-12-11'): SocGoldenResult {
  const base: SocGoldenResult = { machine: expected.machine, page: expected.page, photo: expected.referencePhoto, cells: expected.cells.length, wrongPosition: [], wrongValue: [], wrongUnit: [], missing: [], extra: [], verdict: 'NOT VERIFIED' };
  if (!expected.annotatedBy || !expected.cells.length) return { ...base, note: 'no independent annotation' };
  const tv = layouts.layouts[expected.machine]?.template?.version;
  if (tv && expected.templateVersion !== tv) return { ...base, note: `annotated on template ${expected.templateVersion}, press is on ${tv}` };
  const pi = pageIndex(layouts, expected.machine, expected.page);
  if (pi < 0) return { ...base, note: `page ${expected.page} not on the ${expected.machine} template` };
  const dict = (layouts as { params?: Record<string, string> }).params ?? {};
  const r = isReadV2(read) ? v2ToV1(read, dict) : read;
  const blank = { title: 'G|' + expected.machine + '|BASE', die: 'G', press: expected.machine, partNum: '', status: 'Provisional', revision: 0, product: '', values: {}, ms: {}, equip: {} } as unknown as SocStandard;
  const std = applyChanges(blank, readProposals(blank, { ...r, press: expected.machine }, layouts));
  const stored = JSON.parse(JSON.stringify({ values: std.values, ms: std.ms }));
  const m = screenModel(layouts, expected.machine, stored, { today });
  const drawn = new Map<string, { block: number; row: number; column: number; value: string; unit: string; note: string }>();
  m.shown[pi].forEach((b) =>
    b.rows.forEach((row, ri) => row.forEach((c, ci) => c.kind === 'value' && c.id && drawn.set(c.id, { block: b.bi ?? -1, row: ri, column: ci, value: c.value, unit: c.unit, note: c.note ?? '' }))),
  );
  const want = new Set(expected.cells.map((c) => c.id));
  for (const e of expected.cells) {
    const a = drawn.get(e.id);
    if (!a || (a.value === '' && e.value !== '')) {
      base.missing.push(e.id);
      continue;
    }
    if (a.block !== e.block || a.row !== e.row || a.column !== e.column) base.wrongPosition.push(`${e.id}: expected B${e.block} R${e.row} C${e.column}, drawn B${a.block} R${a.row} C${a.column}`);
    if (a.value !== e.value) base.wrongValue.push(`${e.id}: expected ${e.value}, drawn ${a.value}`);
    if (e.unit !== undefined && a.unit !== '' && a.unit !== e.unit) base.wrongUnit.push(`${e.id}: expected ${e.unit}, drawn ${a.unit}`);
  }
  for (const [id, a] of drawn) if (!want.has(id) && a.value !== '') base.extra.push(`${id} = ${a.value}`);
  const bad = base.wrongPosition.length + base.wrongValue.length + base.wrongUnit.length + base.missing.length + base.extra.length;
  return { ...base, verdict: bad ? 'FAIL' : 'PASS' };
}

/** The per-machine table of §21 F. A machine with no annotated photo is NOT VERIFIED, never PASS. */
export function goldenTable(layouts: SocLayouts, results: readonly SocGoldenResult[], machines: readonly string[]): string {
  const head = '| Machine | Pages | Verified | Cells | Wrong Position | Wrong Value | Missing | Pending |\n|---|---|---|---|---|---|---|---|';
  const lines = machines.map((mc) => {
    const pages = layouts.layouts[mc]?.pages.length ?? 0;
    const rs = results.filter((r) => r.machine === mc && r.verdict !== 'NOT VERIFIED');
    const verifiedPages = new Set(rs.filter((r) => r.verdict === 'PASS').map((r) => r.page)).size;
    const sum = (f: (r: SocGoldenResult) => number) => rs.reduce((n, r) => n + f(r), 0);
    const status = !rs.length ? 'NOT VERIFIED' : `${verifiedPages}/${pages}`;
    return `| ${mc} | ${pages} | ${status} | ${sum((r) => r.cells)} | ${sum((r) => r.wrongPosition.length)} | ${sum((r) => r.wrongValue.length + r.wrongUnit.length)} | ${sum((r) => r.missing.length)} | ${pages - verifiedPages} |`;
  });
  return [head, ...lines].join('\n');
}

// SOC standard calibration and the analysis tables (user 2026-12-11).
//
// The standard is what the SOC page opens. It is the newest setting of the die
// on the press; a box its photos did not show is filled only from what can be
// trusted (user's choice):
//   1. settings saved in the MES and HMI photo records of this die on this
//      press, newest first;
//   2. a paper-sheet value only when two or more sheets of this die on this
//      press agree on it.
// Otherwise the box stays empty and is filled by the next photos. Every value
// keeps where it came from. A worker's new photos become the standard at once;
// a change logged without a reason is listed on the SOC page so anyone can say
// why (event type Reason).
//
// The analysis workbook (standards, changes, readings, ranges) is built here
// from the lists and written with src/core/xlsx-write.ts.
import type { SocEvent, SocMs, SocRecord, SocStandard, SocValue } from './soc';
import { isMsKey, normMsValue } from './soc';
import { carryOver, pagesFor, resolvePages, type SocCarrySource, type SocLayoutPage, type SocLayouts, type SocView } from './soc-layout';

// ---- photo or paper -------------------------------------------------------

/** HMI photos of the press's own screens (not a paper sheet, a DME workbook or a packaging photo). */
export const isHmiRecord = (r: Pick<SocRecord, 'kind' | 'template'>): boolean =>
  /SOC-T|manual/i.test(r.kind) && /screen|HMI|touch|F-key|manual|typed/i.test(r.template) && !/SETTING SHEET|workbook|packaging/i.test(r.template);
/** A paper setting sheet (scanned archive sheet or a photo of a sheet). */
export const isPaperRecord = (r: Pick<SocRecord, 'kind' | 'template'>): boolean => !isHmiRecord(r) && !/workbook|packaging/i.test(r.template);

/** A standard someone saved in the MES (not a copy of a record from the export). */
export const isSavedStandard = (s: SocStandard): boolean => !!s.lastEventId;

// ---- the sources a standard may fill an empty box from --------------------

const filled = (v: SocValue | undefined | null): boolean => v !== undefined && v !== null && String(v).trim() !== '';
const valKey = (v: SocValue): string => {
  const n = Number(v);
  return typeof v === 'number' || (String(v).trim() !== '' && Number.isFinite(n)) ? String(n) : String(v).trim().toLowerCase();
};
const msName = (k: string): string => k.replace(/^\[[^\]]*\] */, '').toLowerCase().replace(/[^a-z0-9>@.]+/g, '');

/** The paper-sheet values two or more sheets agree on (the most sheets win, then the newest). */
export function paperAgreement(records: readonly SocRecord[], minSheets = 2): SocCarrySource & { count: Record<string, number> } {
  const paper = records.filter(isPaperRecord).slice().sort((a, b) => b.date.localeCompare(a.date));
  const count: Record<string, number> = {};
  const values: Record<string, SocValue> = {};
  const ms: SocMs = {};
  const cols = new Map<string, Map<string, { n: number; v: SocValue }>>();
  const labels = new Map<string, Map<string, { n: number; k: string; a: SocMs[string] }>>();
  for (const r of paper) {
    for (const [k, v] of Object.entries(r.values)) {
      if (!filled(v)) continue;
      const m = cols.get(k) ?? new Map();
      const e = m.get(valKey(v)) ?? { n: 0, v };
      e.n++;
      m.set(valKey(v), e);
      cols.set(k, m);
    }
    for (const [k, a0] of Object.entries(r.ms)) {
      const a = normMsValue(a0);
      if (!filled(a[0])) continue;
      const name = msName(k);
      const m = labels.get(name) ?? new Map();
      const e = m.get(valKey(a[0])) ?? { n: 0, k, a: a0 };
      e.n++;
      m.set(valKey(a[0]), e);
      labels.set(name, m);
    }
  }
  // Map keeps insertion order = newest sheet first, so a tie goes to the newest value
  for (const [k, m] of cols) {
    const best = [...m.values()].reduce((x, y) => (y.n > x.n ? y : x));
    if (best.n >= minSheets) [values[k], count[k]] = [best.v, best.n];
  }
  for (const m of labels.values()) {
    const best = [...m.values()].reduce((x, y) => (y.n > x.n ? y : x));
    if (best.n >= minSheets) [ms[best.k], count['ms:' + best.k]] = [best.a, best.n];
  }
  return { label: 'paper sheets agree', values, ms, count };
}

/**
 * Where a standard may fill an empty box from, in order: MES-saved settings
 * and HMI photo records of this die on this press (newest first), then the
 * paper values two or more sheets agree on. `exclude` = the standard itself.
 */
export function calibrationSources(records: readonly SocRecord[], standards: readonly SocStandard[], exclude?: SocStandard): SocCarrySource[] {
  const dated: Array<{ at: string; src: SocCarrySource }> = [
    ...records
      .filter(isHmiRecord)
      .map((r) => ({ at: r.date, src: { label: `photos ${r.date || r.recordId}`, values: r.values, ms: r.ms } })),
    ...standards
      .filter((x) => x !== exclude && x.title !== exclude?.title && x.status !== 'Superseded' && isSavedStandard(x))
      .map((x) => ({
        at: x.verifiedDate || x.sheetDate,
        src: { label: x.partNum ? `saved part standard ${x.partNum}` : 'saved die standard', values: x.values, ms: x.ms },
      })),
  ];
  dated.sort((a, c) => (c.at || '').localeCompare(a.at || ''));
  const paper = paperAgreement(records);
  const paperSrc: SocCarrySource = { label: 'paper sheets agree', values: paper.values, ms: paper.ms };
  // label each paper value with how many sheets agree
  return [...dated.map((d) => d.src), ...splitByCount(paperSrc, paper.count)];
}

function splitByCount(src: SocCarrySource, count: Record<string, number>): SocCarrySource[] {
  const by = new Map<number, SocCarrySource>();
  const get = (n: number): SocCarrySource => {
    const s = by.get(n) ?? { label: `${n} paper sheets agree`, values: {}, ms: {} };
    by.set(n, s);
    return s;
  };
  for (const [k, v] of Object.entries(src.values)) get(count[k] ?? 2).values[k] = v;
  for (const [k, a] of Object.entries(src.ms)) get(count['ms:' + k] ?? 2).ms[k] = a;
  return [...by.entries()].sort((a, b) => b[0] - a[0]).map(([, s]) => s);
}

// ---- reasons for changes the photos made -----------------------------------

/** Changes of an event that replaced a value (not only filled an empty box). */
export function replacedChanges(e: SocEvent): SocEvent['changes'] {
  return e.changes.filter((c) => filled(c.from) && filled(c.to) && valKey(c.from!) !== valKey(c.to!));
}

/** Events that replaced values and still have no reason (their own or a later Reason event). */
export function changesWithoutReason(events: readonly SocEvent[]): SocEvent[] {
  const answered = new Set(events.filter((e) => e.type === 'Reason').map((e) => e.sourceRecord));
  return events.filter((e) => e.type === 'AIRead' && e.state !== 'Failed' && !answered.has(e.id) && replacedChanges(e).length > 0);
}

/** The reason of each event: its own, else the newest Reason event given for it. */
export function reasonsOf(events: readonly SocEvent[]): Map<string, { code: string; text: string; by: string; at: string }> {
  const out = new Map<string, { code: string; text: string; by: string; at: string }>();
  for (const e of [...events].sort((a, b) => a.at.localeCompare(b.at))) {
    if (e.type === 'Reason') out.set(e.sourceRecord, { code: e.reasonCode, text: e.reason, by: e.setBy, at: e.at });
    else if ((e.reasonCode || e.reason) && e.type !== 'AIRead' && !out.has(e.id)) out.set(e.id, { code: e.reasonCode, text: e.reason, by: e.setBy, at: e.at });
  }
  return out;
}

// ---- boxes ------------------------------------------------------------------

export interface BoxValue {
  /** Fixed box ID when the layout gives one, else `<page> › <block> › <row> › <head>`. */
  box: string;
  label: string;
  key: string;
  value: string;
  unit: string;
  page: string;
}

/** Every filled value box of a setting on its press's screens. */
export function boxValues(L: SocLayouts, press: string, view: SocView, pages0?: readonly SocLayoutPage[]): BoxValue[] {
  const pages = pages0 ?? pagesFor(L, press).pages;
  const params = (L as unknown as { params?: Record<string, string> }).params ?? {};
  const out: BoxValue[] = [];
  // the production rendering: box IDs first, devices and review items not on the press boxes
  resolvePages(pages, view, L).forEach((bl, pi) =>
    bl.forEach((b) => {
      const head: Array<string | undefined> = [];
      b.rows.forEach((row) => {
        if (row.some((c) => c.kind === 'head')) row.forEach((c, i) => (head[i] = c.kind === 'head' ? c.text : c.kind === 'empty' ? head[i] : undefined));
        const lab = row.find((c) => c.kind === 'label');
        row.forEach((c, ci) => {
          if (c.kind !== 'value' || c.value === '') return;
          const page = pages[pi].tab.replace(/\n/g, ' ');
          const where = [page, b.title, lab && lab.kind === 'label' ? lab.text.trim() : '', head[ci] ?? ''].filter(Boolean).join(' › ');
          out.push({ box: c.id || where, label: (c.id && params[c.id]) || where, key: c.key, value: c.value, unit: c.unit ?? '', page });
        });
      });
    }),
  );
  return out;
}

// ---- analysis tables --------------------------------------------------------

export type Cell = string | number | null;
export interface Sheet {
  name: string;
  rows: Cell[][];
}

const num = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v ?? '').trim();
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
};
const q = (s: number[], p: number): number => {
  const i = (s.length - 1) * p;
  const lo = Math.floor(i);
  return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo);
};
const r3 = (n: number): number => Math.round(n * 1000) / 1000;

export interface SocAnalysisData {
  standards: SocStandard[];
  records: SocRecord[];
  events: SocEvent[];
}

/**
 * The analysis workbook: Standards (what opens, each box with its source),
 * Changes (every change, old/new/delta and why, with the conditions),
 * Readings (every record per box) and Ranges (per press and box).
 */
export function socAnalysisSheets(L: SocLayouts, d: SocAnalysisData): Sheet[] {
  const live = d.records.filter((r) => !r.retired);
  const pagesOf = new Map<string, SocLayoutPage[]>();
  const pages = (press: string): SocLayoutPage[] => {
    if (!pagesOf.has(press)) pagesOf.set(press, pagesFor(L, press).pages);
    return pagesOf.get(press)!;
  };
  const labelOf = new Map<string, { box: string; label: string }>();

  // Readings
  const readings: Cell[][] = [['Die', 'Press', 'Record', 'Date', 'Kind', 'Set by', 'Product', 'Material', 'Box', 'Label', 'Value', 'Unit']];
  const samples = new Map<string, { press: string; box: string; label: string; unit: string; all: number[]; photo: number[]; dies: Set<string> }>();
  for (const r of live) {
    const kind = isHmiRecord(r) ? 'photo' : 'paper';
    for (const b of boxValues(L, r.press, { values: r.values, ms: r.ms }, pages(r.press))) {
      labelOf.set(`${r.press}|${b.key}`, { box: b.box, label: b.label });
      readings.push([r.die, r.press, r.recordId, r.date, kind, r.setBy, r.product, r.material, b.box, b.label, num(b.value) ?? b.value, b.unit]);
      const n = num(b.value);
      if (n === null) continue;
      const id = `${r.press}|${b.box}`;
      const s = samples.get(id) ?? { press: r.press, box: b.box, label: b.label, unit: b.unit, all: [], photo: [], dies: new Set<string>() };
      s.all.push(n);
      if (kind === 'photo') s.photo.push(n);
      s.dies.add(r.die);
      samples.set(id, s);
    }
  }

  // Standards (what the SOC page opens, completed the same way)
  const standards: Cell[][] = [['Die', 'Press', 'Part', 'Status', 'Revision', 'Box', 'Label', 'Value', 'Unit', 'Source']];
  const stdValue = new Map<string, number>();
  for (const s of d.standards.filter((x) => x.status !== 'Superseded' && x.status !== 'Legacy')) {
    const recs = live.filter((r) => r.die === s.die && r.press === s.press);
    const others = d.standards.filter((x) => x.die === s.die && x.press === s.press);
    const filledStd = completeStandard(s, recs, others, L);
    for (const b of boxValues(L, s.press, { values: filledStd.std.values, ms: filledStd.std.ms }, pages(s.press))) {
      standards.push([s.die, s.press, s.partNum || 'BASE', s.status, s.revision, b.box, b.label, num(b.value) ?? b.value, b.unit, filledStd.from[b.key] ?? 'standard']);
      const n = num(b.value);
      if (n !== null && !s.partNum) stdValue.set(`${s.press}|${b.box}|${s.die}`, n);
    }
  }

  // Changes
  const why = reasonsOf(d.events);
  const changes: Cell[][] = [
    ['At', 'Die', 'Press', 'Part', 'Job', 'Event', 'Box', 'Label', 'Old', 'New', 'Delta', 'Delta %', 'Reason code', 'Reason', 'Reason by', 'Set by', 'Supervisor', 'Shift', 'Air °C', 'RH %', 'Dew point °C', 'Tower water °C', 'Chiller water °C', 'Material', 'Material lot', 'MB %', 'Regrind %', 'First off', 'Cycle actual', 'Weight actual', 'Scrap', 'Defects', 'Revision', 'Source record'],
  ];
  for (const e of [...d.events].sort((a, b) => a.at.localeCompare(b.at))) {
    if (e.type === 'Reason' || e.state === 'Failed') continue;
    const w = why.get(e.id);
    for (const c of e.changes) {
      const o = num(c.from);
      const n = num(c.to);
      const lab = labelOf.get(`${e.press}|${c.key}`);
      const label = lab?.label ?? (isMsKey(c.key) ? c.key.slice(3) : c.key);
      changes.push([
        e.at, e.die, e.press, e.partNum || 'BASE', e.jobNumber, e.type, lab?.box ?? c.key, label,
        o ?? (c.from as Cell) ?? '', n ?? (c.to as Cell) ?? '',
        o !== null && n !== null ? r3(n - o) : null,
        o !== null && n !== null && o !== 0 ? r3(((n - o) / Math.abs(o)) * 100) : null,
        w?.code ?? '', w?.text ?? (e.type === 'AIRead' ? '' : e.reason), w?.by ?? '',
        e.setBy, e.supervisor, e.shift, e.airTemp, e.rh, e.dewPoint, e.towerWaterTemp, e.chillerWaterTemp,
        e.material, e.materialLot, e.mbPct, e.regrindPct, e.firstOff, e.cycleActual, e.weightActual, e.scrapQty, e.defects,
        e.revTo, e.sourceRecord,
      ]);
    }
  }

  // Ranges
  const ranges: Cell[][] = [['Press', 'Box', 'Label', 'Unit', 'Readings', 'Photo readings', 'Dies', 'Min', 'P05', 'Median', 'P95', 'Max', 'Suggested low', 'Suggested high', 'Window from', 'Standards in window']];
  for (const s of [...samples.values()].sort((a, b) => a.press.localeCompare(b.press) || a.box.localeCompare(b.box))) {
    const all = s.all.slice().sort((a, b) => a - b);
    const base = s.photo.length >= 3 ? s.photo.slice().sort((a, b) => a - b) : all;
    const lo = all.length >= 3 ? r3(q(base, 0.05)) : null;
    const hi = all.length >= 3 ? r3(q(base, 0.95)) : null;
    let inW = 0;
    let tot = 0;
    for (const [k, v] of stdValue) {
      if (!k.startsWith(`${s.press}|${s.box}|`)) continue;
      tot++;
      if (lo !== null && hi !== null && v >= lo && v <= hi) inW++;
    }
    ranges.push([
      s.press, s.box, s.label, s.unit, all.length, s.photo.length, s.dies.size,
      all[0], r3(q(all, 0.05)), r3(q(all, 0.5)), r3(q(all, 0.95)), all[all.length - 1],
      lo, hi, lo === null ? 'too few readings' : base === all ? 'all records' : 'photo records', tot ? `${inW} of ${tot}` : '',
    ]);
  }
  return [
    { name: 'Standards', rows: standards },
    { name: 'Changes', rows: changes },
    { name: 'Readings', rows: readings },
    { name: 'Ranges', rows: ranges },
  ];
}

/** The standard completed from the trusted sources (see the top of this file). */
export function completeStandard(
  std: SocStandard,
  records: readonly SocRecord[],
  standards: readonly SocStandard[],
  /** The layouts: fill box by box (box IDs), as the SOC page does. */
  L?: SocLayouts,
): { std: SocStandard; from: Record<string, string> } {
  const got = carryOver(std.values, std.ms, calibrationSources(records, standards, std), L ? { layouts: L, press: std.press } : undefined);
  return { std: { ...std, values: got.values, ms: got.ms }, from: got.from };
}

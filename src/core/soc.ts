// SOC (machine setting) standards — the pure rules of the SOC module.
//
// A standard is kept per DIE x PRESS (settings never travel between presses
// on their own) and, once a part has its own, per DIE x PRESS x PART:
// Title `Die|Press|BASE` or `Die|Press|<PartNum>`. Every save is an event
// (who, which order, which shift, the weather, the outcome) plus one history
// row per value that changed; the standard itself carries a revision number
// and the event that last wrote it. See docs/SOC.md.
import { currentShift } from './shifts';
import type { ShiftCode } from '../types';
import type { SocLayouts } from './soc-layout';
import { registryFor } from './soc/parameter-registry';
import { readLayer } from './soc/photo-snapshot';
import { applyReading } from './soc/value-resolution';

/** Presses that are scrapped: their records stay searchable, but they have no
 *  standard, no press button and never appear in a press list. */
export const RETIRED_PRESSES: readonly string[] = ['650T'];

export function isRetiredPress(press: string): boolean {
  return RETIRED_PRESSES.includes(press);
}

/** Press codes without the retired ones, order kept. */
export function socPresses(codes: readonly string[]): string[] {
  return codes.filter((c) => !isRetiredPress(c));
}

export type SocValue = string | number;
/** A machine-specific screen value: [value, unit?, note?], keyed by
 *  "Screen > Label" (the SOC photos' own wording). */
export type SocMsValue = [string, string?, string?];
export type SocMs = Record<string, SocMsValue>;
/** Reading flags of a record: [kind, note] — kind AUTO / CONFIRM / CHECK /
 *  REVIEW / MISSING. */
export type SocFlags = Record<string, [string, string]>;

export type SocStatus = 'Provisional' | 'Approved' | 'Superseded' | 'Legacy';

export interface SocEquipItem {
  /** press = recorded on this press; other = only on other presses (confirm
   *  before the first shot); die = the tooling list says yes, no press record. */
  state: 'press' | 'other' | 'die';
  presses: string[];
  VG_Count?: SocValue;
  VG_Controller?: SocValue;
  VG_Sequence?: SocValue;
}
/** Devices beside the press that a die may use. */
export const SOC_DEVICES = ['dme', 'gas', 'vg', 'heat', 'robot'] as const;
export type SocDeviceKey = (typeof SOC_DEVICES)[number];
export const SOC_DEVICE_NAMES: Record<SocDeviceKey, string> = {
  dme: 'Hot runner (DME)',
  gas: 'Gas assist (Airmould)',
  vg: 'Valve gates',
  heat: 'Nozzle heaters',
  robot: 'Robot cell',
};

/** Presses in the order of the shop floor (650T is scrapped: search only). */
export const SOC_PRESS_ORDER = ['1600T', '1300T', 'Batt1', 'Batt2', '850T', '550T', '320T', '150T', '125T'];
export function pressRank(press: string): number {
  const i = SOC_PRESS_ORDER.indexOf(press);
  return i < 0 ? SOC_PRESS_ORDER.length + (isRetiredPress(press) ? 1 : 0) : i;
}

export interface SocEquip {
  dme?: SocEquipItem;
  gas?: SocEquipItem;
  vg?: SocEquipItem;
  derived?: Record<string, SocValue>;
  /** Devices added (true) or removed (false) by hand for this die on this
   *  press; a device not listed follows the records. */
  on?: Partial<Record<SocDeviceKey, boolean>>;
}

export interface SocStandard {
  /** SharePoint item id; absent on a standard not stored yet. */
  id?: number;
  /** Concurrency tag of the stored row (SharePoint ETag). */
  etag?: string;
  title: string;
  die: string;
  press: string;
  /** '' = the die's BASE standard on this press. */
  partNum: string;
  status: SocStatus;
  revision: number;
  product: string;
  values: Record<string, SocValue>;
  ms: SocMs;
  equip: SocEquip;
  basisRecord: string;
  sheetDate: string;
  setBy: string;
  verifiedBy: string;
  verifiedDate: string;
  toConfirm: string;
  notes: string;
  lastEventId: string;
  /** Press the values were taken from when they came from another press
   *  (cross-press apply). Until a first-off is recorded the page says
   *  "from <press>, trial needed". */
  fromPress?: string;
}

export interface SocRecord {
  recordId: string;
  die: string;
  press: string;
  retired: boolean;
  date: string;
  kind: string;
  setBy: string;
  product: string;
  material: string;
  sourceLink: string;
  template: string;
  values: Record<string, SocValue>;
  units: Record<string, string>;
  ms: SocMs;
  flags: SocFlags;
  notes: string;
}

export interface SocInstruction {
  title: string;
  die: string;
  /** '' = every press. */
  press: string;
  partNum: string;
  priority: string;
  category: string;
  instruction: string;
  source: string;
  date: string;
  active: boolean;
}

export type SocEventType =
  | 'Setup'
  | 'Adjust'
  | 'Approve'
  | 'AIRead'
  | 'Import'
  | 'Revert'
  | 'Note'
  | 'CrossPress'
  /** Why a change (made by photos) was made, given afterwards; sourceRecord = that event's id. */
  | 'Reason';

export interface SocChange {
  /** Column name, or `ms:<Screen > Label>` for a machine-specific value. */
  key: string;
  from: SocValue | null;
  to: SocValue | null;
  /** A screen value's unit and state ("off", "truncated") as read — kept
   *  apart from the number so neither is shown twice. */
  msUnit?: string;
  msNote?: string;
  outOfWindow?: boolean;
  window?: { lo: number; hi: number };
  reason?: string;
}

export interface SocConditions {
  shift: ShiftCode | '';
  shiftId: string;
  crew: string;
  setBy: string;
  supervisor: string;
  spUser: string;
  airTemp: number | null;
  rh: number | null;
  dewPoint: number | null;
  /** Cooling tower / chiller water, once the tower project logs them. */
  towerWaterTemp: number | null;
  chillerWaterTemp: number | null;
  material: string;
  materialLot: string;
  mbPct: number | null;
  regrindPct: number | null;
  dryerTemp: number | null;
  dryerTime: number | null;
}

export interface SocOutcome {
  cycleActual: number | null;
  weightActual: number | null;
  firstOff: '' | 'Pass' | 'Fail';
  defects: string;
  scrapQty: number | null;
  changeoverMin: number | null;
}

export interface SocEvent extends SocConditions, SocOutcome {
  id: string;
  type: SocEventType;
  die: string;
  press: string;
  partNum: string;
  jobNumber: string;
  product: string;
  socTitle: string;
  revFrom: number | null;
  revTo: number | null;
  at: string;
  reasonCode: string;
  reason: string;
  note: string;
  sourceRecord: string;
  photosFolder: string;
  changes: SocChange[];
  /** The standard's values after the save, so any version can be restored. */
  snapshot: { values: Record<string, SocValue>; ms: SocMs } | null;
  /** 'Saving' until the standard is written; a Saving event older than a few
   *  minutes is a save that did not finish (its changes can be replayed). */
  state: 'Saving' | 'Done' | 'Failed';
  needsApproval: boolean;
}

export interface SocHistoryRow {
  eventId: string;
  socTitle: string;
  die: string;
  press: string;
  partNum: string;
  scope: 'BASE' | 'PART';
  field: string;
  oldValue: string;
  newValue: string;
  unit: string;
  changedAt: string;
  changedBy: string;
  reason: string;
  revision: number | null;
  jobNumber: string;
}

export type SocReadStatus = 'Waiting' | 'Read' | 'Accepted' | 'Rejected';

/** One batch of SOC photos waiting for (or done with) the reading. */
export interface SocRead {
  id?: number;
  batchId: string;
  die: string;
  press: string;
  partNum: string;
  jobNumber: string;
  setter: string;
  shift: string;
  takenAt: string;
  photosFolder: string;
  photoCount: number;
  status: SocReadStatus;
  reviewedBy: string;
  reviewedAt: string;
  eventId: string;
  /** Who took the photos: the SOC page's photo checklist ('soc') or the
   *  operator sheet's 📷 button during the shift ('operator' — may also be
   *  defect photos; the reader reads only the setting screens). */
  source?: 'soc' | 'operator' | 'manual';
}

/** read.json as the local reader writes it (intake.py readback). */
export interface SocReadResult {
  batchId: string;
  recordId: string;
  die: string;
  press: string;
  readAt: string;
  reader: string;
  /** The photos showed no setting screen (operator-sheet defect photos). */
  noSettings?: boolean;
  /** Photos the reading covered (photos added later are read again). */
  photos?: number;
  record: {
    fields?: Record<string, SocValue>;
    machine_specific?: string[] | Record<string, SocMsValue>;
    uncertain?: Array<string | { field?: string; note?: string }>;
    flags?: SocFlags;
  };
}

export interface SocWeather {
  airTemp: number | null;
  rh: number | null;
  dewPoint: number | null;
  at: string;
  source: string;
}

/** Everything the SOC page of one die on one press needs. */
export interface SocBundle {
  die: string;
  press: string;
  partNum: string;
  /** Stored standards of this die on this press (BASE and per part). */
  standards: SocStandard[];
  /** Records of this die on this press, newest first. */
  records: SocRecord[];
  /** How many records this die has on other presses (650T included). */
  otherPressRecords: Array<{ press: string; count: number; latest: string; retired: boolean }>;
  /** The die's records on the other presses (650T included), shop-floor press order, newest first — for "Copy from". */
  otherRecords?: SocRecord[];
  /** Why the SOC export (PMDSOC/Export) could not be read, when it could not. */
  exportProblem?: string;
  /** manifest.json `built` of the export the bundle was read with. */
  exportBuilt?: string;
  instructions: SocInstruction[];
  events: SocEvent[];
}

export type SocSource = 'part' | 'base' | 'legacy' | 'record' | 'none';

export interface SocChoice {
  source: SocSource;
  standard: SocStandard | null;
  record: SocRecord | null;
}

/** The die number as the SOC data keys it: "DIE-0212", "Die 212" and "212"
 *  are one die. Digits lose their leading zeros; a letter suffix stays. */
export function socDieKey(raw: string | null | undefined): string {
  const s = String(raw ?? '').trim();
  const m = /(\d+)\s*([A-Za-z]?)\b/.exec(s);
  if (!m) return s.toUpperCase();
  return String(Number(m[1])) + m[2].toUpperCase();
}

export function socTitle(die: string, press: string, partNum?: string): string {
  return `${die}|${press}|${(partNum ?? '').trim().toUpperCase() || 'BASE'}`;
}

export function parseSocTitle(title: string): { die: string; press: string; partNum: string } | null {
  const p = title.split('|');
  if (p.length !== 3 || !p[0] || !p[1]) return null;
  return { die: p[0], press: p[1], partNum: p[2] === 'BASE' ? '' : p[2] };
}

/**
 * Which setting the page shows first: the part's own standard (Approved
 * before Provisional), else the die's BASE standard on this press, else an
 * old-format row, else the newest record on this press. Never a record or
 * standard of another press — those are offered through the search and need
 * the cross-press confirmation.
 */
export function pickSoc(bundle: Pick<SocBundle, 'press' | 'partNum' | 'standards' | 'records'>): SocChoice {
  const part = bundle.partNum.trim().toUpperCase();
  const live = bundle.standards.filter((s) => s.press === bundle.press && s.status !== 'Superseded');
  const rank = (s: SocStandard): number => (s.status === 'Approved' ? 0 : 1);
  if (part) {
    const own = live.filter((s) => s.partNum.toUpperCase() === part).sort((a, b) => rank(a) - rank(b));
    if (own[0]) return { source: 'part', standard: own[0], record: null };
  }
  const base = live.filter((s) => s.partNum === '' && s.status !== 'Legacy').sort((a, b) => rank(a) - rank(b));
  if (base[0]) return { source: 'base', standard: base[0], record: null };
  const legacy = live.find((s) => s.status === 'Legacy');
  if (legacy) return { source: 'legacy', standard: legacy, record: null };
  const rec = newestRecord(bundle.records.filter((r) => r.press === bundle.press));
  if (rec) return { source: 'record', standard: null, record: rec };
  return { source: 'none', standard: null, record: null };
}

export function newestRecord(records: readonly SocRecord[]): SocRecord | null {
  let best: SocRecord | null = null;
  for (const r of records) {
    if (!best || recordOrder(r) > recordOrder(best)) best = r;
  }
  return best;
}

/** SOC-T files (technician screen photos) beat a paper sheet of the same day. */
function recordOrder(r: SocRecord): string {
  return `${r.date || '0000-00-00'}|${r.kind === 'SOC-T' ? 1 : 0}`;
}

/** A new, unsaved standard from a record: the "choose a basis" path and the
 *  cross-press apply. */
export function standardFromRecord(
  rec: SocRecord,
  die: string,
  press: string,
  partNum: string,
  equip: SocEquip = {},
): SocStandard {
  return {
    title: socTitle(die, press, partNum),
    die,
    press,
    partNum: partNum.trim().toUpperCase(),
    status: 'Provisional',
    revision: 0,
    product: rec.product,
    values: { ...rec.values },
    ms: { ...rec.ms },
    equip,
    basisRecord: rec.recordId,
    sheetDate: rec.date,
    setBy: rec.setBy,
    verifiedBy: '',
    verifiedDate: '',
    toConfirm: '',
    notes: '',
    lastEventId: '',
    ...(rec.press !== press ? { fromPress: rec.press } : {}),
  };
}

/** A part standard starts as a copy of what is shown (BASE or a record). */
export function standardForPart(from: SocStandard, partNum: string): SocStandard {
  const p = partNum.trim().toUpperCase();
  return {
    ...structuredCloneSafe(from),
    id: undefined,
    etag: undefined,
    title: socTitle(from.die, from.press, p),
    partNum: p,
    status: 'Provisional',
    revision: 0,
    verifiedBy: '',
    verifiedDate: '',
    lastEventId: '',
  };
}

function structuredCloneSafe<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

const MS = 'ms:';
const EQ = 'equip:';

/** Edit key of a device added or removed by hand. */
export function equipKey(dev: SocDeviceKey): string {
  return EQ + dev;
}

export function isEquipKey(key: string): boolean {
  return key.startsWith(EQ);
}

/**
 * A screen value as the reader writes it — "600.0 [mm] (off)",
 * "Before ... (truncated)", "140 [bar]" — split into [value, unit, state],
 * the way the export stores it (["600.0", "mm", "off"]). Text without a
 * bracketed unit or a trailing state comes back unchanged.
 */
export function splitMsText(text: string): SocMsValue {
  let v = String(text ?? '').trim();
  let note = '';
  let unit = '';
  const n = /\s*\(([^()]*)\)$/.exec(v);
  if (n && n.index > 0) {
    note = n[1].trim();
    v = v.slice(0, n.index).trim();
  }
  const u = /\s*\[([^\[\]]*)\]$/.exec(v);
  if (u && u.index > 0) {
    unit = u[1].trim();
    v = v.slice(0, u.index).trim();
  }
  if (!unit && !note) return [v];
  return note ? [v, unit, note] : [v, unit];
}

/** One stored screen value with any "[unit] (state)" moved out of the
 *  value — records read before the reader's lines were split. */
export function normMsValue(a: SocMsValue | undefined): SocMsValue {
  if (!a || !Array.isArray(a)) return [''];
  const [v, u, n] = a;
  if (typeof v !== 'string' || !/[\])]\s*$/.test(v)) return a;
  const p = splitMsText(v);
  if (p.length === 1) return a;
  const unit = u || p[1] || '';
  const note = n || p[2] || '';
  return note ? [p[0], unit, note] : [p[0], unit];
}

export function normMs(ms: SocMs | null | undefined): SocMs {
  const out: SocMs = {};
  for (const [k, a] of Object.entries(ms ?? {})) out[k] = normMsValue(a);
  return out;
}

/**
 * Hot-runner zones with a set point. A hot runner has at least
 * HOT_RUNNER_MIN_ZONES; one to three heated zones are nozzle heaters.
 */
export const HOT_RUNNER_MIN_ZONES = 4;
export function hrZoneCount(values: Record<string, SocValue>): number {
  let n = 0;
  for (let i = 1; i <= 16; i++) {
    const v = values[`HR_Zone${i}`];
    if (v !== undefined && v !== null && v !== '' && Number(v) > 0) n++;
  }
  return n;
}

export function msKey(label: string): string {
  return MS + label;
}

export function isMsKey(key: string): boolean {
  return key.startsWith(MS);
}

function same(a: SocValue | null | undefined, b: SocValue | null | undefined): boolean {
  const ea = a === undefined || a === null || a === '';
  const eb = b === undefined || b === null || b === '';
  if (ea || eb) return ea && eb;
  const na = Number(a);
  const nb = Number(b);
  if (!Number.isNaN(na) && !Number.isNaN(nb) && String(a).trim() !== '' && String(b).trim() !== '') return na === nb;
  return String(a).trim() === String(b).trim();
}

/** What changed between two states of a standard, values and screen values. */
export function socDiff(
  before: Pick<SocStandard, 'values' | 'ms'> & { equip?: SocEquip },
  after: Pick<SocStandard, 'values' | 'ms'> & { equip?: SocEquip },
): SocChange[] {
  const out: SocChange[] = [];
  const keys = new Set([...Object.keys(before.values), ...Object.keys(after.values)]);
  for (const k of [...keys].sort()) {
    const a = before.values[k];
    const b = after.values[k];
    if (!same(a, b)) out.push({ key: k, from: a ?? null, to: b ?? null });
  }
  const mk = new Set([...Object.keys(before.ms), ...Object.keys(after.ms)]);
  for (const k of [...mk].sort()) {
    const a = before.ms[k] ? normMsValue(before.ms[k])[0] : undefined;
    const bb = after.ms[k] ? normMsValue(after.ms[k]) : undefined;
    const b = bb?.[0];
    if (!same(a, b)) {
      const c: SocChange = { key: msKey(k), from: a ?? null, to: b ?? null };
      if (bb?.[1]) c.msUnit = bb[1];
      if (bb?.[2]) c.msNote = bb[2];
      out.push(c);
    }
  }
  const yn = (v: boolean | undefined): string | null => (v === undefined ? null : v ? 'Yes' : 'No');
  for (const d of SOC_DEVICES) {
    const a = yn(before.equip?.on?.[d]);
    const b = yn(after.equip?.on?.[d]);
    if (a !== b) out.push({ key: equipKey(d), from: a, to: b });
  }
  return out;
}

/** Apply edits to a copy of a standard. */
export function applyChanges(std: SocStandard, changes: readonly SocChange[]): SocStandard {
  const next = structuredCloneSafe(std);
  for (const c of changes) {
    if (isEquipKey(c.key)) {
      const d = c.key.slice(EQ.length) as SocDeviceKey;
      const on = { ...(next.equip?.on ?? {}) };
      if (c.to === null || c.to === '') delete on[d];
      else on[d] = c.to === 'Yes';
      next.equip = { ...(next.equip ?? {}), on };
    } else if (isMsKey(c.key)) {
      const label = c.key.slice(MS.length);
      if (c.to === null || c.to === '') delete next.ms[label];
      else {
        const old = normMsValue(next.ms[label] ?? ['']);
        const p = splitMsText(String(c.to));
        const unit = c.msUnit ?? (p[1] || old[1]);
        const note = c.msNote ?? (p.length > 1 ? p[2] : old[2]);
        next.ms[label] = (note ? [p[0], unit ?? '', note] : unit ? [p[0], unit] : [p[0]]) as SocMsValue;
      }
    } else if (c.to === null || c.to === '') delete next.values[c.key];
    else next.values[c.key] = c.to;
  }
  return next;
}

/** Typed input → the stored value: a number when it reads as one. */
export function parseSocInput(raw: string): SocValue | null {
  const t = raw.trim();
  if (!t) return null;
  const n = Number(t.replace(',', '.'));
  return Number.isFinite(n) && /^[-+]?[\d.,]+$/.test(t) ? n : t;
}

function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export interface SocWindow {
  lo: number;
  hi: number;
  n: number;
}

/**
 * The process window of each numeric value: the 5th–95th percentile of what
 * this die has run at on this press (records and the current standard), at
 * least three readings. Values outside it need a reason, and a supervisor.
 * A window that is a single value is widened by ±10 % so re-typing the
 * same number in another unit-free format never trips it.
 */
export function processWindows(
  records: readonly SocRecord[],
  press: string,
  extra: ReadonlyArray<Record<string, SocValue>> = [],
): Record<string, SocWindow> {
  const by = new Map<string, number[]>();
  const add = (vals: Record<string, SocValue>): void => {
    for (const [k, v] of Object.entries(vals)) {
      const n = typeof v === 'number' ? v : Number(v);
      if (typeof v === 'string' && (v.trim() === '' || Number.isNaN(n))) continue;
      if (!Number.isFinite(n)) continue;
      const arr = by.get(k) ?? [];
      arr.push(n);
      by.set(k, arr);
    }
  };
  records.filter((r) => r.press === press).forEach((r) => add(r.values));
  extra.forEach(add);
  const out: Record<string, SocWindow> = {};
  for (const [k, arr] of by) {
    if (arr.length < 3) continue;
    const s = arr.slice().sort((a, b) => a - b);
    let lo = quantile(s, 0.05);
    let hi = quantile(s, 0.95);
    if (lo === hi) {
      const d = Math.abs(lo) * 0.1 || 1;
      lo -= d;
      hi += d;
    }
    out[k] = { lo: round(lo), hi: round(hi), n: arr.length };
  }
  return out;
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** Mark each change that leaves its window. */
export function markWindows(changes: readonly SocChange[], windows: Record<string, SocWindow>): SocChange[] {
  return changes.map((c) => {
    const w = isMsKey(c.key) ? undefined : windows[c.key];
    const n = typeof c.to === 'number' ? c.to : Number(c.to);
    if (!w || c.to === null || Number.isNaN(n)) return { ...c, outOfWindow: false };
    return { ...c, outOfWindow: n < w.lo || n > w.hi, window: { lo: w.lo, hi: w.hi } };
  });
}

export interface SocSaveCheck {
  /** Things that stop the save. */
  problems: string[];
  /** The save goes through but the standard waits for a supervisor. */
  needsApproval: boolean;
}

/**
 * Whether a set of edits may be saved. Every value outside its window needs
 * a reason. Without a supervisor such a save is kept, but the standard stays
 * Provisional and the event asks for approval. Applying a setting from
 * another press always needs a supervisor, a reason and the confirmation.
 */
export function checkSave(o: {
  changes: readonly SocChange[];
  supervisor: boolean;
  setBy: string;
  crossPress?: { fromPress: string; confirmed: boolean; reason: string } | null;
}): SocSaveCheck {
  const problems: string[] = [];
  if (!o.setBy.trim()) problems.push('Choose who set the press (Set by).');
  for (const c of o.changes) {
    if (c.outOfWindow && !(c.reason ?? '').trim()) {
      problems.push(`${labelOf(c.key)}: outside the usual range — give a reason.`);
    }
  }
  if (o.crossPress) {
    if (!o.crossPress.confirmed) problems.push(`Confirm that the ${o.crossPress.fromPress} setting is only a starting point.`);
    if (!o.crossPress.reason.trim()) problems.push('Give the reason for using another press’s setting.');
  }
  const needsApproval = !o.supervisor && o.changes.some((c) => c.outOfWindow);
  return { problems, needsApproval };
}

export function labelOf(key: string): string {
  if (isEquipKey(key)) return `Equipment: ${SOC_DEVICE_NAMES[key.slice(EQ.length) as SocDeviceKey] ?? key.slice(EQ.length)}`;
  return isMsKey(key) ? key.slice(MS.length) : key;
}

/** The devices a record shows settings for (DME, gas, robot, valve gates). */
export function recordDevices(r: Pick<SocRecord, 'values' | 'ms'>): SocDeviceKey[] {
  const num = (k: string): boolean => {
    const v = r.values[k];
    return v !== undefined && v !== null && v !== '' && Number(v) !== 0;
  };
  const ms = Object.keys(r.ms).filter((k) => !/^Monitor/i.test(k));
  const out: SocDeviceKey[] = [];
  // A hot runner has HOT_RUNNER_MIN_ZONES zones or more; 1–3 heated zones
  // are nozzle heaters, whatever the sheet called them.
  const zones = hrZoneCount(r.values);
  if (zones >= HOT_RUNNER_MIN_ZONES || (zones === 0 && ms.some((k) => /^(DME|Hot runner)/i.test(k)))) out.push('dme');
  if (['Gas_Delay', 'Gas_T1', 'Gas_P1'].some(num) || ms.some((k) => /^(Air ?mou?ld|Gas) /i.test(k) && /[1-9]/.test(r.ms[k][0] ?? ''))) out.push('gas');
  if (ms.some((k) => /robot cell|KUKA/i.test(k))) out.push('robot');
  if (ms.some((k) => /valve gate|Gate \d|YUDO|sequence (injection )?controller/i.test(k))) out.push('vg');
  if ((zones > 0 && zones < HOT_RUNNER_MIN_ZONES) || [1, 2, 3].some((i) => num(`NozzleExt${i}`))) out.push('heat');
  return out;
}

/** One history row per changed value (unchanged values are never written). */
export function historyRows(
  event: Pick<SocEvent, 'id' | 'socTitle' | 'die' | 'press' | 'partNum' | 'at' | 'setBy' | 'reason'> & Partial<Pick<SocEvent, 'revTo' | 'jobNumber'>>,
  changes: readonly SocChange[],
  unitOfKey: (key: string) => string = () => '',
): SocHistoryRow[] {
  return changes.map((c) => ({
    eventId: event.id,
    socTitle: event.socTitle,
    die: event.die,
    press: event.press,
    partNum: event.partNum,
    scope: event.partNum ? 'PART' : 'BASE',
    field: c.key,
    oldValue: c.from === null ? '' : String(c.from),
    newValue: c.to === null ? '' : String(c.to),
    unit: unitOfKey(c.key),
    changedAt: event.at,
    changedBy: event.setBy,
    reason: (c.reason ?? '').trim() || event.reason,
    revision: event.revTo ?? null,
    jobNumber: event.jobNumber ?? '',
  }));
}

/** Event ids sort by time and do not collide between iPads. */
export function newSocEventId(now: Date, device: string): string {
  const p = (n: number, w = 2): string => String(n).padStart(w, '0');
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  const dev = (device || 'dev').replace(/[^A-Za-z0-9]/g, '').slice(-6) || 'dev';
  return `SOC-${stamp}-${dev}`;
}

/** Local ISO time without a zone (the site's own clock), as text. */
/** How long a device's claim on a photo batch holds; after that another device may take the batch in. */
export const SOC_CLAIM_MS = 15 * 60_000;

/** True when `device` may claim the batch now: still waiting, and not claimed by another device in the last SOC_CLAIM_MS. */
export function socClaimFree(r: SocRead, device: string, now: number): boolean {
  if (r.status !== 'Waiting' && r.status !== 'Read') return false;
  const by = r.reviewedBy ?? '';
  if (!by.startsWith('auto:') || by === `auto:${device}`) return true;
  const t = Date.parse(r.reviewedAt ?? '');
  return !Number.isFinite(t) || now - t >= SOC_CLAIM_MS;
}

export function localIso(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function shiftStamp(now: Date): { shift: ShiftCode; shiftId: string } {
  const s = currentShift(now);
  return { shift: s.code, shiftId: s.shiftId };
}

/** Dew point (°C) from air temperature and relative humidity (Magnus). */
export function dewPoint(t: number | null, rh: number | null): number | null {
  if (t === null || rh === null || rh <= 0) return null;
  const a = 17.62;
  const b = 243.12;
  const g = Math.log(rh / 100) + (a * t) / (b + t);
  return Math.round(((b * g) / (a - g)) * 10) / 10;
}

export function emptyConditions(): SocConditions {
  return {
    shift: '',
    shiftId: '',
    crew: '',
    setBy: '',
    supervisor: '',
    spUser: '',
    airTemp: null,
    rh: null,
    dewPoint: null,
    towerWaterTemp: null,
    chillerWaterTemp: null,
    material: '',
    materialLot: '',
    mbPct: null,
    regrindPct: null,
    dryerTemp: null,
    dryerTime: null,
  };
}

export function emptyOutcome(): SocOutcome {
  return { cycleActual: null, weightActual: null, firstOff: '', defects: '', scrapQty: null, changeoverMin: null };
}

/**
 * The standard a save writes: the edited values, the next revision, and the
 * status — Approved only when a supervisor approves it, otherwise
 * Provisional (a part standard saved by a setter waits for approval).
 */
export function nextStandard(
  edited: SocStandard,
  o: { eventId: string; approve: boolean; approver: string; at: string },
): SocStandard {
  return {
    ...edited,
    revision: (edited.revision || 0) + 1,
    status: o.approve ? 'Approved' : edited.status === 'Approved' ? 'Approved' : 'Provisional',
    verifiedBy: o.approve ? o.approver : edited.verifiedBy,
    verifiedDate: o.approve ? o.at.slice(0, 10) : edited.verifiedDate,
    lastEventId: o.eventId,
  };
}

/** Instructions that apply on this press (this press, or every press),
 *  MUST first; the rest of the die's instructions come back as `other`. */
export function instructionsFor(
  all: readonly SocInstruction[],
  press: string,
  partNum: string,
): { here: SocInstruction[]; other: SocInstruction[] } {
  const ord: Record<string, number> = { MUST: 0, CHECK: 1, INFO: 2 };
  const p = partNum.trim().toUpperCase();
  const act = all.filter((s) => s.active && (!s.partNum || s.partNum.toUpperCase() === p));
  const here = act
    .filter((s) => !s.press || s.press === press)
    .sort((a, b) => (ord[a.priority] ?? 3) - (ord[b.priority] ?? 3));
  const other = act.filter((s) => s.press && s.press !== press);
  return { here, other };
}

export interface SocSearch {
  q: string;
  press?: string;
  includeRetired?: boolean;
}

/** Search records by die, product, part, press or record id (all words). */
export function searchRecords(records: readonly SocRecord[], s: SocSearch): SocRecord[] {
  const words = s.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return records
    .filter((r) => (s.includeRetired ?? true) || !r.retired)
    .filter((r) => !s.press || r.press === s.press)
    .filter((r) => {
      const hay = `${r.die} ${r.press} ${r.product} ${r.material} ${r.setBy}`.toLowerCase();
      const tokens = new Set(hay.split(/[^a-z0-9]+/));
      // A bare number is a die number (or a whole word such as a press):
      // "212" must not find die 2120.
      return words.every((w) => (/^\d+$/.test(w) ? r.die === w || tokens.has(w) : hay.includes(w)));
    })
    .sort((a, b) => recordOrder(b).localeCompare(recordOrder(a)));
}

/** Count a die's records per press other than `press`. */
/** Records of other presses, in shop-floor press order (650T last), newest first. */
export function otherRecordsOf(records: readonly SocRecord[], press: string): SocRecord[] {
  return records.filter((r) => r.press !== press).sort((a, b) => pressRank(a.press) - pressRank(b.press) || b.date.localeCompare(a.date));
}

export function otherPressCounts(
  records: readonly SocRecord[],
  press: string,
): SocBundle['otherPressRecords'] {
  const m = new Map<string, { press: string; count: number; latest: string; retired: boolean }>();
  for (const r of records) {
    if (r.press === press) continue;
    const e = m.get(r.press) ?? { press: r.press, count: 0, latest: '', retired: isRetiredPress(r.press) };
    e.count++;
    if (r.date > e.latest) e.latest = r.date;
    m.set(r.press, e);
  }
  return [...m.values()].sort((a, b) => Number(a.retired) - Number(b.retired) || pressRank(a.press) - pressRank(b.press));
}

/**
 * The changes an AI reading proposes against the current standard: every
 * field it read that differs, and every screen value. Nothing is applied —
 * the supervisor accepts each one.
 */
export function readProposals(
  cur: Pick<SocStandard, 'values' | 'ms'>,
  read: SocReadResult,
  /** The layouts file: the reading is applied box by box (box IDs), so a box keeps one value. */
  layouts?: SocLayouts | null,
  unsure?: ReadonlySet<string>,
): SocChange[] {
  const layer = readLayer(read);
  if (layouts) {
    const { after } = applyReading(registryFor(layouts, read.press), cur, layer, { layouts, unsure });
    return socDiff(cur, after);
  }
  const after = { values: { ...cur.values, ...layer.values }, ms: { ...cur.ms, ...normMs(layer.ms) } };
  return socDiff(cur, after);
}

/** Which read fields the reader was unsure of. */
export function uncertainKeys(read: SocReadResult): Set<string> {
  const out = new Set<string>();
  for (const u of read.record.uncertain ?? []) {
    const f = typeof u === 'string' ? u.split(/[:\s]/)[0] : u.field ?? '';
    if (f) out.add(f);
  }
  for (const [k, v] of Object.entries(read.record.flags ?? {})) if (v[0] !== 'AUTO') out.add(k);
  return out;
}

/** Folder of one photo batch under PMDSOC/Photos (no characters SharePoint
 *  refuses in a folder name). */
export function photoBatchFolder(o: { die: string; press: string; at: Date; jobNumber: string; setter: string }): string {
  const clean = (s: string): string => s.replace(/["*:<>?/\\|#%&~{}]/g, '').replace(/\s+/g, ' ').trim();
  const d = localIso(o.at).slice(0, 10);
  const name = [d, clean(o.jobNumber), clean(o.setter)].filter(Boolean).join(' ');
  return `Photos/${clean(o.die)}/${clean(o.press)}/${name}`;
}

/** Folder of the operator sheet's photos of one job in one shift:
 *  Photos/<die>/<press>/<yyyy-mm-dd> <Shift> <job> — one folder per tuple, so
 *  every photo of the shift lands beside the others without any state. A
 *  part without a die number goes under "no-die". */
export function operatorPhotoFolder(o: { die: string; press: string; shiftId: string; jobNumber: string }): string {
  const clean = (s: string): string => s.replace(/["*:<>?/\\|#%&~{}]/g, '').replace(/\s+/g, ' ').trim();
  const m =/^(\d{4}-\d{2}-\d{2})-(\w+)$/.exec(o.shiftId);
  const name = [m ? m[1] : o.shiftId, m ? m[2] : '', clean(o.jobNumber)].filter(Boolean).join(' ');
  return `Photos/${clean(socDieKey(o.die)) || 'no-die'}/${clean(o.press)}/${clean(name)}`;
}

/** Batch id of the operator sheet's photos of one job in one shift. */
export function operatorBatchId(press: string, shiftId: string, jobNumber: string): string {
  return `OP-${shiftId}-${press}-${jobNumber}`.replace(/[^\w.-]+/g, '_');
}

/** The screens a setter photographs on each press (as the photo intake
 *  README asks). Unknown presses get the generic list. */
// The press's own screens (the page buttons on its HMI, as in the SOC photos),
// then the devices beside it. The robot cell is added by photoChecklist.
export const PHOTO_CHECKLIST: Record<string, string[]> = {
  '1600T': ['MOLD EJECTOR', 'CORE AIR BLOW', 'CHARGE INJECTION', 'TEMP MONITOR', 'FUNCTION SELECTION', 'Hot runner (DME)', 'Gas (Airmould)'],
  Batt1: ['INJECTION & CHARGE', 'MOLD EJECTOR', 'CORE', 'TEMP MONITOR', 'FUNCTION SELECTION', 'Valve gate 1', 'Hot runner (DME)', 'Gas (Airmould)'],
  Batt2: ['01 Temperature', '03 Clamp', '04 Injection unit', '05 Injection', '06 Metering', '07 Core pull', 'Hot runner (DME)', 'Gas (Airmould)'],
  '850T': ['Injection Control 1', 'Plasticizing', 'Mold Operation', 'Clamp Pres. Control', 'Barrel Temperature', 'Core 1 · Core 2', 'Ejector · Air Blow', 'Hot runner (DME)', 'Gas (Airmould)'],
  '550T': ['Injection Control 1', 'Plasticizing', 'Mold Operation', 'Clamp Pres. Control', 'Barrel Temperature', 'Core 1 · Core 2', 'Ejector · Air Blow', 'Hot runner (DME)', 'Gas (Airmould)'],
  '1300T': ['Mold', 'Core (+ Core profile)', 'Injection', 'Heating (+ Hot runner)', 'Nozzle', 'Option'],
  '320T': ['1Clmp', '2Ejte', '3Inje', '4Core', '5Temp', '6Othr'],
  '150T': ['The setting sheet, filled in'],
  '125T': ['The setting sheet, filled in'],
};

/** What to photograph on a press; `robot` adds the robot cell's setup screen. */
export function photoChecklist(press: string, robot = false): string[] {
  const base = PHOTO_CHECKLIST[press] ?? ['Every setting screen of the press', 'Hot runner (DME)'];
  // the devices every press's SOC has a page for (when the die uses them)
  const has = (rx: RegExp): boolean => base.some((l) => rx.test(l));
  const list = base.concat(
    [
      has(/hot runner|DME/i) ? '' : 'Hot runner (DME), if used',
      has(/gas|air ?mou?ld/i) ? '' : 'Air mould (gas), if used',
      has(/valve gate/i) ? '' : 'Valve gate controller, if used',
      has(/nozzle|eurotherm/i) ? '' : 'Nozzle heaters (Eurotherm), if used',
    ].filter(Boolean),
  );
  return robot ? list.concat(['Robot cell setup (PanelView)']) : list;
}

/** The Title of a new special instruction: `die|press|n`, n one past the
 *  highest in use for that die and press ('*' = every press). */
export function nextInstructionTitle(die: string, press: string, have: readonly SocInstruction[]): string {
  const head = `${die}|${press || '*'}|`;
  const n = have.reduce((m, i) => (i.title.startsWith(head) ? Math.max(m, Number(i.title.slice(head.length)) || 0) : m), 0);
  return head + (n + 1);
}

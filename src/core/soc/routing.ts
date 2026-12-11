// SOC parameter routing + legacy mapping adapter.
//
// Every stored or read value of a setting (standard columns, screen labels,
// photo readings) is routed ONCE, before anything is drawn, to exactly one
// destination:
//
//   machine   a box of the press's own template, by permanent ID
//   device    a device beside the press (hot runner, gas, valve-gate
//             controller, nozzle heaters, robot): its own namespace
//   note      a note, not a setting (shown with the special instructions)
//   excluded  with a stated reason (monitor / actual value, product field,
//             derived column, fixed controller alarm band, header metadata)
//   review    the review queue: unknown or other-press ID, a legacy name that
//             fits no box or several boxes
//
// Order of evidence for the press's own boxes:
//   1. a reading that carries a box ID (" @B1.MOLD.COUNT") goes to that box
//      and nowhere else — never re-matched by name, never taken by a device;
//      an ID the template does not have goes to review, never fuzzy-matched;
//   2. a standard column the template names for a box (legacy / paper data);
//   3. a legacy label that exactly one box's curated pattern accepts.
// Only what the press's template does not claim is offered to the devices.
import type { SocMs, SocMsValue, SocValue } from '../soc';
import { normMsValue } from '../soc';
import type { SocLayouts, SocView } from '../soc-layout';
import { coreProfileAlias, idOfKey, onceOf } from '../soc-layout';
import type { SocParamRegistry } from './parameter-registry';

/** How a value reached a box: by its box ID, a standard column, or a legacy label pattern. */
export type SocEvidenceVia = 'id' | 'column' | 'label';

export interface SocEvidence {
  id: string;
  /** Edit key it is stored under: a column name or `ms:<label>`. */
  key: string;
  value: string;
  unit: string;
  note: string;
  via: SocEvidenceVia;
  flag?: [string, string];
}

export type SocReviewReason =
  | 'unknown-id'
  | 'other-press-id'
  | 'ambiguous'
  | 'unmapped'
  | 'unmapped-column'
  | 'device-unmapped'
  | 'conflict';

export interface SocReviewItem {
  /** Edit key of the value (`ms:<label>` or a column). */
  key: string;
  value: string;
  unit: string;
  reason: SocReviewReason;
  /** Box IDs it could belong to (ambiguous / conflict). */
  candidates?: string[];
  detail?: string;
}

export type SocDisposition =
  | { to: 'machine'; id: string }
  | { to: 'device' }
  | { to: 'note' }
  | { to: 'excluded'; why: string }
  | { to: 'review'; reason: SocReviewReason };

export interface SocRouted {
  /** Box ID → evidence for it (several when stored under several names). */
  machine: Map<string, SocEvidence[]>;
  /** What only the devices beside the press may take (machine keys removed). */
  device: SocView;
  review: SocReviewItem[];
  /** Every input key (`ms:<label>` or column) → where it went: exactly one. */
  disposition: Map<string, SocDisposition>;
}

export const MONITOR = /^(\[[^\]]*\] *)?Monitor/i;

/** Columns that are product / order data, units or totals worked out from boxes: never a screen value. */
export const NOT_SCREEN_COL =
  /^(MachineSpecific|ToConfirm|Product|Material|Colour|SetBy|ItemNumbers|PressUnit|SpeedUnit|SpecialInstruction|Variant|Hold_Total_s|GasDelay_minus_Hold_s|Gas_Use|Gas_Stages|Weight_g|Cycle_s)$/;
/** Columns of the devices beside a press. */
export const DEVICE_COL = /^(HR_Zone\d+|Gas2?_(Delay|Trigger|T\d+|P\d+)|NozzleExt\d+|VG_\w+|DME_\w+)$/;
/** Screen labels the devices beside the press read (no box ID). */
export const DEVICE_LABEL =
  /^(\[[^\]]*\] *)?(Hot runner|DME|Dme Setting|Gas\b|Air ?mou?ld|Airmould|Schleicher|Valve gate|YUDO|TCT|Sequence|Eurotherm|External controllers|Robot|ABB|KUKA)|Gate \d+ (DEL|OPEN|delay|open)|eurotherm|third nozzle|Robot cell|Setup Cell|KUKA program|ABB program|RAPID|Sprue Cutter|Hot Gun|Hot Stamp|Cooling Rack|Insert selected/i;

const fmt = (v: SocValue | undefined | null): string => {
  if (v === undefined || v === null) return '';
  if (typeof v === 'number') return String(Math.round(v * 1000) / 1000);
  return String(v);
};

const compile = (src: string): RegExp | null => {
  try {
    return new RegExp(src, 'i');
  } catch {
    return null;
  }
};

// compiled patterns per registry object (a registry is built fresh from the template, never changed)
const patternCache = new WeakMap<SocParamRegistry, Array<{ id: string; rx: RegExp[] }>>();
function patternsOf(reg: SocParamRegistry): Array<{ id: string; rx: RegExp[] }> {
  let p = patternCache.get(reg);
  if (!p) {
    p = reg.params.filter((x) => x.patterns.length).map((x) => ({ id: x.id, rx: x.patterns.map(compile).filter((r): r is RegExp => !!r) }));
    patternCache.set(reg, p);
  }
  return p;
}

/** Boxes whose curated legacy pattern accepts a label (as read, or as the core-profile alias). */
export function legacyCandidates(reg: SocParamRegistry, label: string): string[] {
  const alias = coreProfileAlias(label);
  const out: string[] = [];
  for (const p of patternsOf(reg)) if (p.rx.some((r) => r.test(label) || (!!alias && r.test(alias)))) out.push(p.id);
  return out;
}

/** True when the ID names a box of another press (its prefix is not this press's). */
function otherPrefix(reg: SocParamRegistry, id: string): boolean {
  const pre = id.split('.')[0];
  return !!reg.prefix && pre !== reg.prefix && pre !== 'AUX';
}

/** Equal as the screens show them: "200/200" = "200", "60.0" = "60". */
export function sameValue(a: string, b: string): boolean {
  const x = onceOf(a);
  const y = onceOf(b);
  if (x === y) return true;
  return x.trim() !== '' && y.trim() !== '' && !Number.isNaN(Number(x)) && Number(x) === Number(y);
}

/**
 * Route one view (a standard, a record, or a photo batch) through the press's
 * template. Pure: the view is not changed.
 */
export function routeView(reg: SocParamRegistry, view: SocView, layouts?: Pick<SocLayouts, 'record_notes' | 'machines'> | null): SocRouted {
  const machine = new Map<string, SocEvidence[]>();
  const disposition = new Map<string, SocDisposition>();
  const review: SocReviewItem[] = [];
  const devValues: Record<string, SocValue> = {};
  const devMs: SocMs = {};
  const add = (e: SocEvidence): void => {
    const l = machine.get(e.id) ?? [];
    l.push(e);
    machine.set(e.id, l);
  };
  const notesRx = compile(layouts?.record_notes?.notes ?? '');
  const derived = layouts?.machines?.[reg.press]?.derived ?? {};

  // 1 + 3: screen labels
  const legacy: Array<{ k: string; a: SocMsValue; cands: string[] }> = [];
  for (const [k, raw] of Object.entries(view.ms ?? {})) {
    const key = 'ms:' + k;
    const a = normMsValue(raw);
    if (MONITOR.test(k)) {
      disposition.set(key, { to: 'excluded', why: 'monitor (actual value, not a set point)' });
      continue;
    }
    const id = idOfKey(k);
    if (id) {
      if (reg.byId.has(id)) {
        add({ id, key, value: a[0] ?? '', unit: a[1] ?? '', note: a[2] ?? '', via: 'id' });
        disposition.set(key, { to: 'machine', id });
      } else if (id.startsWith('AUX.')) {
        devMs[k] = raw;
        disposition.set(key, { to: 'device' });
      } else {
        const reason: SocReviewReason = otherPrefix(reg, id) ? 'other-press-id' : 'unknown-id';
        review.push({ key, value: a[0] ?? '', unit: a[1] ?? '', reason, detail: `box ID ${id} is not on the ${reg.press || 'press'} template` });
        disposition.set(key, { to: 'review', reason });
      }
      continue;
    }
    legacy.push({ k, a, cands: legacyCandidates(reg, k) });
  }
  // a legacy label one box accepts goes there; several boxes: the boxes that
  // nothing else claims decide (a box another label fits alone is taken), else review
  const single = new Set(legacy.filter((l) => l.cands.length === 1).map((l) => l.cands[0]));
  for (const l of legacy) {
    const key = 'ms:' + l.k;
    let cands = l.cands;
    if (cands.length > 1) {
      const free = cands.filter((c) => !single.has(c) && !machine.has(c));
      if (free.length === 1) cands = free;
    }
    if (cands.length === 1) {
      add({ id: cands[0], key, value: l.a[0] ?? '', unit: l.a[1] ?? '', note: l.a[2] ?? '', via: 'label' });
      disposition.set(key, { to: 'machine', id: cands[0] });
    } else if (cands.length > 1) {
      review.push({ key, value: l.a[0] ?? '', unit: l.a[1] ?? '', reason: 'ambiguous', candidates: cands });
      disposition.set(key, { to: 'review', reason: 'ambiguous' });
    } else if (DEVICE_LABEL.test(l.k)) {
      devMs[l.k] = view.ms[l.k];
      disposition.set(key, { to: 'device' });
    } else if (notesRx?.test(l.k)) {
      disposition.set(key, { to: 'note' });
    } else {
      review.push({ key, value: l.a[0] ?? '', unit: l.a[1] ?? '', reason: 'unmapped', detail: 'no box of this press has this name' });
      disposition.set(key, { to: 'review', reason: 'unmapped' });
    }
  }
  // 2: standard columns
  for (const [c, v] of Object.entries(view.values ?? {})) {
    if (v === undefined || v === null || v === '') continue;
    const ids = reg.byCol.get(c);
    if (ids?.length) {
      for (const id of ids) add({ id, key: c, value: fmt(v), unit: view.units?.[c] ?? '', note: '', via: 'column', flag: view.flags?.[c] });
      disposition.set(c, { to: 'machine', id: ids[0] });
    } else if (DEVICE_COL.test(c)) {
      devValues[c] = v;
      disposition.set(c, { to: 'device' });
    } else if (NOT_SCREEN_COL.test(c)) {
      disposition.set(c, { to: 'excluded', why: 'product / order field or derived total' });
    } else if (c in derived) {
      disposition.set(c, { to: 'excluded', why: `derived: ${derived[c]}` });
    } else if (/^Cool_/.test(c)) {
      disposition.set(c, { to: 'note' });
    } else {
      review.push({ key: c, value: fmt(v), unit: view.units?.[c] ?? '', reason: 'unmapped-column', detail: 'standard column with no box on this press' });
      disposition.set(c, { to: 'review', reason: 'unmapped-column' });
    }
  }
  const device: SocView = { values: devValues, ms: devMs, ...(view.flags ? { flags: view.flags } : {}), ...(view.units ? { units: view.units } : {}) };
  return { machine, device, review, disposition };
}

/** Rank of evidence when one box holds different values: the photo reading with the box ID first. */
const VIA_RANK: Record<SocEvidenceVia, number> = { id: 0, column: 1, label: 2 };

export interface SocBoxValue {
  value: string;
  unit: string;
  note: string;
  /** Canonical edit key of the box. */
  key: string;
  /** Other keys holding this box (merged on edit). */
  also: string[];
  conflict: boolean;
  /** All evidence, ranked. */
  evidence: SocEvidence[];
  flag?: [string, string];
}

/**
 * One box from its evidence (one layer). Equal values are one value; different
 * values are a conflict: every candidate is kept, the box shows the highest
 * ranked one (box-ID reading, then column, then legacy label — never the
 * order the keys were stored in) and is marked.
 */
export function boxValue(evidence: readonly SocEvidence[]): SocBoxValue | null {
  const ev = evidence.filter((e) => e.value !== '');
  if (!ev.length) return null;
  const ranked = [...ev].sort((a, b) => VIA_RANK[a.via] - VIA_RANK[b.via] || a.key.localeCompare(b.key));
  const top = ranked[0];
  const conflict = ranked.some((e) => !sameValue(e.value, top.value));
  return {
    value: onceOf(top.value),
    unit: top.unit,
    note: top.note,
    key: top.key,
    also: ranked.slice(1).map((e) => e.key),
    conflict,
    evidence: ranked,
    flag: ranked.find((e) => e.flag)?.flag,
  };
}

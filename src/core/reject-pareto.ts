// The KPI Reject Pareto, narrowed on the page by press, die and machine
// status. Built from the reject entries (PMD_Rejects rows) rather than from
// the server's per-code totals, so changing a filter needs no new read.

import type { ParetoSlice, RejectEvent, RejectMachineStatus, ShiftCode } from '../types';

/** '' in a field means every one. */
export interface RejectParetoFilter {
  machine: string;
  /** A DieNumber; NO_DIE for entries whose order has no die on record. */
  die: string;
  status: RejectMachineStatus | '';
}

export const NO_REJECT_FILTER: RejectParetoFilter = { machine: '', die: '', status: '' };

/** The die choice for entries whose order resolves to no die. */
export const NO_DIE = '(none)';

const sameMachine = (a: string, b: string): boolean => a.trim().toUpperCase() === b.trim().toUpperCase();

/** The die an entry's order ran on, or NO_DIE. */
export const dieOfEvent = (e: RejectEvent, dieByJob: ReadonlyMap<string, string>): string =>
  dieByJob.get(e.jobNumber) || NO_DIE;

function passes(
  e: RejectEvent,
  f: RejectParetoFilter,
  dieByJob: ReadonlyMap<string, string>,
  skip?: keyof RejectParetoFilter,
): boolean {
  if (skip !== 'machine' && f.machine && !sameMachine(e.machineCode, f.machine)) return false;
  if (skip !== 'die' && f.die && dieOfEvent(e, dieByJob) !== f.die) return false;
  if (skip !== 'status' && f.status && e.status !== f.status) return false;
  return true;
}

/**
 * The Pareto of the entries that pass the filter: one slice per RejectCode,
 * value-descending, with the shift and status splits the chart and its
 * legend draw.
 */
export function rejectParetoOf(
  events: readonly RejectEvent[],
  filter: RejectParetoFilter,
  dieByJob: ReadonlyMap<string, string>,
  labelFor: (code: string) => string,
): ParetoSlice[] {
  const byCode = new Map<string, ParetoSlice>();
  let anyShift = false;
  for (const e of events) {
    if (!passes(e, filter, dieByJob)) continue;
    let s = byCode.get(e.code);
    if (!s) {
      s = { code: e.code, label: labelFor(e.code), value: 0, byShift: { Day: 0, Afternoon: 0, Night: 0 }, byStatus: {} };
      byCode.set(e.code, s);
    }
    s.value += e.qty;
    if (e.shift) {
      anyShift = true;
      (s.byShift as Record<ShiftCode, number>)[e.shift] += e.qty;
    }
    s.byStatus![e.status] = (s.byStatus![e.status] ?? 0) + e.qty;
  }
  return [...byCode.values()]
    .map((s) => {
      const out: ParetoSlice = { ...s, value: +s.value.toFixed(2) };
      // Without any shift on the entries the chart draws single bars.
      if (!anyShift) delete out.byShift;
      return out;
    })
    .sort((a, b) => b.value - a.value || a.code.localeCompare(b.code));
}

export interface RejectFilterOptions {
  machines: string[];
  dies: string[];
  statuses: RejectMachineStatus[];
}

/**
 * The choices each filter offers: what the entries hold under the OTHER two
 * filters, so a choice never leads to an empty chart. The current choice is
 * always kept, even when nothing matches it any more.
 */
export function rejectFilterOptions(
  events: readonly RejectEvent[],
  filter: RejectParetoFilter,
  dieByJob: ReadonlyMap<string, string>,
  machineOrder: readonly string[] = [],
): RejectFilterOptions {
  const machines = new Map<string, string>();
  const dies = new Set<string>();
  const statuses = new Set<RejectMachineStatus>();
  for (const e of events) {
    if (passes(e, filter, dieByJob, 'machine')) {
      const key = e.machineCode.trim().toUpperCase();
      if (key && !machines.has(key)) machines.set(key, e.machineCode.trim());
    }
    if (passes(e, filter, dieByJob, 'die')) dies.add(dieOfEvent(e, dieByJob));
    if (passes(e, filter, dieByJob, 'status')) statuses.add(e.status);
  }
  if (filter.machine && !machines.has(filter.machine.trim().toUpperCase())) machines.set(filter.machine.trim().toUpperCase(), filter.machine);
  if (filter.die) dies.add(filter.die);
  if (filter.status) statuses.add(filter.status);
  const rank = (m: string): number => {
    const i = machineOrder.findIndex((o) => sameMachine(o, m));
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  return {
    machines: [...machines.values()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, undefined, { numeric: true })),
    // Dies by number, the entries with no die last.
    dies: [...dies].sort((a, b) => (a === NO_DIE ? 1 : b === NO_DIE ? -1 : a.localeCompare(b, undefined, { numeric: true }))),
    // Run first — the rejects that are an action signal — then the rest.
    statuses: [...statuses].sort((a, b) => (a === 'R' ? -1 : b === 'R' ? 1 : a === 'Unknown' ? 1 : b === 'Unknown' ? -1 : a.localeCompare(b))),
  };
}

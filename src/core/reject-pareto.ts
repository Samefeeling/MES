// The KPI charts narrowed on the page to some presses and some dies: the
// Reject and Downtime Paretos built from their entries (PMD_Rejects and
// PMD_BreakDownlog rows) rather than the server's per-code totals, so
// changing the filter needs no new read.

import type { DowntimeEvent, ParetoSlice, RejectEvent, ShiftCode } from '../types';

/** The presses and dies the charts are narrowed to; empty means every one. */
export interface ChartFilter {
  machines: ReadonlySet<string>;
  /** DieNumbers; NO_DIE for orders that have no die on record. */
  dies: ReadonlySet<string>;
}

export const NO_CHART_FILTER: ChartFilter = { machines: new Set(), dies: new Set() };

/** The die choice for orders that resolve to no die. */
export const NO_DIE = '(none)';

export const chartFilterOn = (f: ChartFilter): boolean => f.machines.size > 0 || f.dies.size > 0;

const norm = (s: string): string => s.trim().toUpperCase();

/** The die an order ran on, or NO_DIE. */
export const dieOfJob = (job: string, dieByJob: ReadonlyMap<string, string>): string =>
  dieByJob.get(job) || NO_DIE;

/** Whether work of this press and order is inside the filter. */
export function inChartFilter(
  machineCode: string,
  jobNumber: string,
  f: ChartFilter,
  dieByJob: ReadonlyMap<string, string>,
): boolean {
  if (f.machines.size && ![...f.machines].some((m) => norm(m) === norm(machineCode))) return false;
  if (f.dies.size && !f.dies.has(dieOfJob(jobNumber, dieByJob))) return false;
  return true;
}

/**
 * The Reject Pareto of the entries inside the filter: one slice per
 * RejectCode, value-descending, with the shift and status splits the chart
 * and its legend draw.
 */
export function rejectParetoOf(
  events: readonly RejectEvent[],
  filter: ChartFilter,
  dieByJob: ReadonlyMap<string, string>,
  labelFor: (code: string) => string,
): ParetoSlice[] {
  const byCode = new Map<string, ParetoSlice>();
  let anyShift = false;
  for (const e of events) {
    if (!inChartFilter(e.machineCode, e.jobNumber, filter, dieByJob)) continue;
    let s = byCode.get(e.code);
    if (!s) {
      s = { code: e.code, label: labelFor(e.code), value: 0, byShift: { Day: 0, Afternoon: 0, Night: 0 }, byStatus: {}, byDie: {} };
      byCode.set(e.code, s);
    }
    s.value += e.qty;
    const die = dieOfJob(e.jobNumber, dieByJob);
    s.byDie![die] = (s.byDie![die] ?? 0) + e.qty;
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

/**
 * The dies of a Reject Pareto ranked by their rejects across every code, most
 * first: which product had the most rejects in the range.
 */
export function dieRanking(slices: readonly ParetoSlice[]): Array<{ die: string; qty: number }> {
  const qty = new Map<string, number>();
  for (const s of slices) for (const [die, n] of Object.entries(s.byDie ?? {})) qty.set(die, (qty.get(die) ?? 0) + n);
  return [...qty.entries()]
    .map(([die, n]) => ({ die, qty: +n.toFixed(2) }))
    .sort((a, b) => b.qty - a.qty || (a.die === NO_DIE ? 1 : b.die === NO_DIE ? -1 : a.die.localeCompare(b.die, undefined, { numeric: true })));
}

/** The Downtime Pareto of the breakdowns inside the filter: hours per BDCode. */
export function downtimeParetoOf(
  events: readonly DowntimeEvent[],
  filter: ChartFilter,
  dieByJob: ReadonlyMap<string, string>,
  labelFor: (code: string) => string,
): ParetoSlice[] {
  const hrs = new Map<string, number>();
  for (const e of events) {
    if (!inChartFilter(e.machineCode, e.jobNumber, filter, dieByJob)) continue;
    hrs.set(e.code, (hrs.get(e.code) ?? 0) + e.hours);
  }
  return [...hrs.entries()]
    .map(([code, h]): ParetoSlice => ({ code, label: labelFor(code), value: +h.toFixed(2) }))
    .sort((a, b) => b.value - a.value || a.code.localeCompare(b.code));
}

/**
 * The die pick after a die chip is pressed: the same rule as the machine
 * chips — '' is All, a die adds or takes itself away, and every die picked
 * (or the last one taken away) is All again.
 */
export function nextPick(picked: ReadonlySet<string>, key: string, present: readonly string[]): Set<string> {
  if (!key) return new Set();
  const next = new Set(picked);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return present.length > 0 && present.every((k) => next.has(k)) ? new Set() : next;
}

/** Dies by number, the orders with no die last. */
export const sortDies = (dies: Iterable<string>): string[] =>
  [...dies].sort((a, b) => (a === NO_DIE ? 1 : b === NO_DIE ? -1 : a.localeCompare(b, undefined, { numeric: true })));

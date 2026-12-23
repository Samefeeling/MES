// Breakdown stops: the half-hours a press was recorded at B, joined into the
// stops they were. One stop runs on across orders and shifts for as long as
// the half-hours follow each other with the same code; co-running orders
// share the press, so a half-hour on several sheets is one half-hour.

import type { ProductionRecord } from '../types';
import { SLOTS_PER_SHIFT, SLOT_MINUTES, currentSlotIndex, slotTimeRange } from './shifts';

export interface BreakdownStop {
  machineCode: string;
  /** BDCode, '' when none was recorded. */
  code: string;
  /** The operator's own words for it, when they are more than the code's. */
  cause: string;
  shiftId: string;
  jobNumber: string;
  start: Date;
  end: Date;
  hours: number;
}

const SLOT_MS = SLOT_MINUTES * 60_000;

/** A safety stop: guard, light curtain, E-stop, interlock … (SAF codes). */
export const isSafetyCode = (code: string | null | undefined): boolean => /^SAF\b/i.test((code ?? '').trim());

export function breakdownStops(records: readonly ProductionRecord[]): BreakdownStop[] {
  const slots = new Map<string, { r: ProductionRecord; start: Date }>();
  for (const r of records) {
    if (r.statusCode !== 'B') continue;
    const range = slotTimeRange(r.shiftId, r.slotIndex);
    if (!range) continue;
    const key = `${r.machineCode}|${range.start.getTime()}`;
    // The copy that names a cause wins over one that does not.
    if (!slots.has(key) || (!slots.get(key)!.r.bdIssue && r.bdIssue)) slots.set(key, { r, start: range.start });
  }
  const sorted = [...slots.values()].sort(
    (a, b) => a.r.machineCode.localeCompare(b.r.machineCode) || a.start.getTime() - b.start.getTime(),
  );
  const out: BreakdownStop[] = [];
  for (const { r, start } of sorted) {
    const code = (r.bdIssue ?? '').trim().toUpperCase();
    const last = out[out.length - 1];
    if (last && last.machineCode === r.machineCode && last.code === code && last.end.getTime() === start.getTime()) {
      last.end = new Date(start.getTime() + SLOT_MS);
      last.hours += SLOT_MINUTES / 60;
      continue;
    }
    out.push({
      machineCode: r.machineCode,
      code,
      cause: (r.bdCause ?? '').trim(),
      shiftId: r.shiftId,
      jobNumber: r.jobNumber,
      start,
      end: new Date(start.getTime() + SLOT_MS),
      hours: SLOT_MINUTES / 60,
    });
  }
  return out;
}

/** Hours each press ran (R), a half-hour on several co-running sheets once. */
export function pressRunHours(records: readonly ProductionRecord[]): Map<string, number> {
  const seen = new Set<string>();
  const out = new Map<string, number>();
  for (const r of records) {
    if (r.statusCode !== 'R') continue;
    const key = `${r.machineCode}|${r.shiftId}|${r.slotIndex}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.set(r.machineCode, (out.get(r.machineCode) ?? 0) + SLOT_MINUTES / 60);
  }
  return out;
}

export interface Reliability {
  stops: number;
  downHrs: number;
  /** Mean time to repair: breakdown hours ÷ stops. Null without a stop. */
  mttrHrs: number | null;
  /** Mean time between failures: run hours ÷ stops. Null without a stop. */
  mtbfHrs: number | null;
}

/** MTTR and MTBF of the stops over `runHrs` press run hours. Safety stops are
 *  a guard doing its job, not a failure of the press: they are left out. */
export function reliabilityOf(stops: readonly BreakdownStop[], runHrs: number): Reliability {
  const failures = stops.filter((s) => !isSafetyCode(s.code));
  const downHrs = failures.reduce((a, s) => a + s.hours, 0);
  const n = failures.length;
  return { stops: n, downHrs, mttrHrs: n ? downHrs / n : null, mtbfHrs: n && runHrs > 0 ? runHrs / n : null };
}

export interface CurrentStop {
  /** B, or the changeover letter (D / C / I). */
  status: string;
  /** Slot the stop started in. */
  startSlot: number;
  /** The slot it was last recorded in. */
  lastSlot: number;
  start: Date;
  minutes: number;
  /** It was already on at the start of the shift, so it is at least this long. */
  atLeast: boolean;
  /** Nothing has been recorded for more than half an hour since. */
  stale: boolean;
}

/**
 * What a press is stopped on right now, from its 16-letter shift timeline:
 * the run of the same letter up to the latest half-hour recorded. Null while
 * it runs, waits, or has recorded nothing.
 */
export function currentStop(timeline: string, shiftId: string, now: Date): CurrentStop | null {
  const nowSlot = currentSlotIndex(shiftId, now);
  if (nowSlot == null) return null;
  const at = (i: number): string => {
    const ch = timeline[i] ?? '·';
    return ch === ' ' ? '·' : ch;
  };
  let last = Math.min(nowSlot, SLOTS_PER_SHIFT - 1);
  while (last >= 0 && at(last) === '·') last--;
  if (last < 0) return null;
  const status = at(last);
  if (!'BDCI'.includes(status)) return null;
  let first = last;
  while (first > 0 && at(first - 1) === status) first--;
  const start = slotTimeRange(shiftId, first)!.start;
  return {
    status,
    startSlot: first,
    lastSlot: last,
    start,
    minutes: Math.max(0, Math.round((now.getTime() - start.getTime()) / 60_000)),
    atLeast: first === 0,
    stale: nowSlot - last > 1,
  };
}

/** "1 h 35 min", "40 min". */
export function durationText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

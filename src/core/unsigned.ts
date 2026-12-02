/**
 * Work booked and not signed off, as KPIs see it: every (press, shift,
 * order) with production on its sheet and no signed record.
 *
 * KPIs credit signed work only. What it cannot credit it must still name,
 * or a sign-off somebody forgot reads as a press that never ran. This list
 * is that naming, and it does not depend on a plan: an order that ran on a
 * press nobody planned, or beside an order of the same shift that was
 * signed, is unsigned all the same. (The page used to mark a shift
 * "unsigned" only when every order of it was, and only where it was
 * planned.)
 */

import type { ProductionRecord } from '../types';
import { sameOrderNumber } from './planning';

export interface UnsignedTuple {
  machineCode: string;
  shiftId: string;
  jobNumber: string;
}

/** A row that records production: a machine status, a counter or a reject. */
function recordsWork(r: ProductionRecord): boolean {
  return !!r.statusCode || r.countStart != null || r.countEnd != null || r.rejectCount > 0;
}

const tupleKey = (machineCode: string, shiftId: string, jobNumber: string): string =>
  `${machineCode.trim().toUpperCase()}|${shiftId}|${jobNumber.trim().toUpperCase()}`;

/**
 * The tuples among `records` (signed and unsigned rows, as `listProduction`
 * returns them) that carry work and have no signed row, sorted by shift,
 * press and order. `keep` narrows the shifts (the finished ones of the
 * period, on the KPI page).
 */
/** After this long past its shift's end, a sheet with no machine status is no longer waiting on anybody. */
export const UNSIGNED_STALE_HOURS = 8;

/**
 * When an order-shift counts as unsigned work — what the KPI page warns
 * about, as against a sheet somebody opened and left:
 *
 * - somebody chose an Operator or a Supervisor on it. A sheet nobody put a
 *   name to — a counter typed in and walked away from — drops off;
 * - and, once `UNSIGNED_STALE_HOURS` have passed since its shift ended, it
 *   records a Machine Status. One with counters only by then never ran a
 *   shift worth signing and drops off too.
 *
 * `shiftEnd` and `now` are what that second test needs; without them it is
 * not applied.
 *
 * - and it is not the same order as one signed on that press in that shift
 *   under its full number: "508308" typed for a signed "SFM508308" is the
 *   same work signed, not work waiting (`sameOrderNumber`).
 */
export interface UnsignedOptions {
  shiftEnd?: (shiftId: string) => Date | null;
  now?: Date;
}

export function unsignedTuples(
  records: ReadonlyArray<ProductionRecord>,
  keep: (shiftId: string) => boolean = () => true,
  opts: UnsignedOptions = {},
): UnsignedTuple[] {
  const signed = new Set<string>();
  // Signed orders by press and shift, to recognise the same order typed
  // without its prefix ("508308" beside a signed "SFM508308").
  const signedJobs = new Map<string, string[]>();
  for (const r of records) {
    if (!r.locked) continue;
    signed.add(tupleKey(r.machineCode, r.shiftId, r.jobNumber));
    const ps = `${r.machineCode.trim().toUpperCase()}|${r.shiftId}`;
    const jobs = signedJobs.get(ps) ?? [];
    jobs.push(r.jobNumber);
    signedJobs.set(ps, jobs);
  }
  const signedAsAnother = (r: ProductionRecord): boolean =>
    (signedJobs.get(`${r.machineCode.trim().toUpperCase()}|${r.shiftId}`) ?? []).some((j) => sameOrderNumber(j, r.jobNumber));
  const found = new Map<string, UnsignedTuple & { named: boolean; status: boolean }>();
  for (const r of records) {
    if (r.locked || !r.jobNumber.trim() || !recordsWork(r) || !keep(r.shiftId)) continue;
    const key = tupleKey(r.machineCode, r.shiftId, r.jobNumber);
    if (signed.has(key) || signedAsAnother(r)) continue;
    const held =
      found.get(key) ??
      { machineCode: r.machineCode.trim(), shiftId: r.shiftId, jobNumber: r.jobNumber.trim(), named: false, status: false };
    held.named ||= !!(r.operator?.trim() || r.supervisor?.trim());
    held.status ||= !!r.statusCode;
    found.set(key, held);
  }
  const stale = (sid: string): boolean => {
    const end = opts.now ? opts.shiftEnd?.(sid) : null;
    return !!end && opts.now!.getTime() - end.getTime() > UNSIGNED_STALE_HOURS * 3_600_000;
  };
  return [...found.values()]
    .filter((t) => t.named && (t.status || !stale(t.shiftId)))
    .map(({ machineCode, shiftId, jobNumber }) => ({ machineCode, shiftId, jobNumber }))
    .sort(
    (a, b) => a.shiftId.localeCompare(b.shiftId) || a.machineCode.localeCompare(b.machineCode) || a.jobNumber.localeCompare(b.jobNumber),
  );
}

/** The shifts of a press with unsigned work and no signed record at all — waiting on their supervisor as a whole. */
export function shiftsAwaitingSignOff(
  records: ReadonlyArray<ProductionRecord>,
  unsigned: ReadonlyArray<UnsignedTuple>,
): Set<string> {
  const signedShifts = new Set(records.filter((r) => r.locked).map((r) => r.shiftId));
  return new Set(unsigned.map((t) => t.shiftId).filter((sid) => !signedShifts.has(sid)));
}

/**
 * Mark the plan lines of orders that are not signed off. A shift waiting as
 * a whole has every line marked already; this reaches the order left
 * unsigned beside another that was signed.
 */
export function markUnsignedLines<T extends { machineCode: string; shiftId: string; jobNumber: string; unsigned?: boolean }>(
  lines: ReadonlyArray<T>,
  unsigned: ReadonlyArray<UnsignedTuple>,
): T[] {
  if (!unsigned.length) return [...lines];
  const keys = new Set(unsigned.map((t) => tupleKey(t.machineCode, t.shiftId, t.jobNumber)));
  return lines.map((line) =>
    !line.unsigned && line.jobNumber && keys.has(tupleKey(line.machineCode, line.shiftId, line.jobNumber))
      ? { ...line, unsigned: true }
      : line,
  );
}

/** "24/11 Day · 1600T · SFM507147" — one tuple, for a tooltip. */
export function unsignedLabel(t: UnsignedTuple, withPress = true): string {
  const day = `${t.shiftId.slice(8, 10)}/${t.shiftId.slice(5, 7)}`;
  const shift = t.shiftId.slice(11);
  return [`${day} ${shift}`, ...(withPress ? [t.machineCode] : []), t.jobNumber].join(' · ');
}

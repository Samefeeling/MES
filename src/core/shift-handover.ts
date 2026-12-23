// What the crew coming on needs from the shift before, on one press: the 4M
// handover notes, what broke down and for how long, and what the press was
// doing when the shift ended. Built from that shift's own rows (signed or not).

import type { ProductionRecord } from '../types';
import { parseHandover, type Handover } from './handover';
import { breakdownStops, isSafetyCode } from './stops';

export interface OrderHandover {
  jobNumber: string;
  operator: string;
  supervisor: string;
  note: Handover;
}

export interface LastShift {
  shiftId: string;
  /** Orders that carry a note, in the order they were run. */
  notes: OrderHandover[];
  breakdowns: Array<{ code: string; cause: string; hours: number; safety: boolean }>;
  /** Status letter and order of the last half-hour recorded; '' when none. */
  lastStatus: string;
  lastJob: string;
}

const hasText = (h: Handover): boolean => !!(h.machine || h.mold || h.material || h.method).trim();

export function lastShiftOf(records: readonly ProductionRecord[], shiftId: string): LastShift {
  const mine = records.filter((r) => r.shiftId === shiftId);
  const firstSlot = new Map<string, number>();
  let last: ProductionRecord | undefined;
  for (const r of mine) {
    if (!r.statusCode || !r.jobNumber) continue;
    firstSlot.set(r.jobNumber, Math.min(firstSlot.get(r.jobNumber) ?? 99, r.slotIndex));
    if (!last || r.slotIndex > last.slotIndex) last = r;
  }
  const notes: OrderHandover[] = [];
  const seen = new Set<string>();
  for (const r of mine) {
    if (!r.handoverNote || r.handoverNote === '{}') continue;
    const note = parseHandover(r.handoverNote);
    if (!hasText(note)) continue;
    // Co-running orders can carry the same note: once is enough.
    const key = JSON.stringify(note);
    if (seen.has(key)) continue;
    seen.add(key);
    notes.push({ jobNumber: r.jobNumber, operator: r.operator ?? '', supervisor: r.supervisor ?? '', note });
  }
  notes.sort((a, b) => (firstSlot.get(a.jobNumber) ?? 99) - (firstSlot.get(b.jobNumber) ?? 99));
  const byCode = new Map<string, LastShift['breakdowns'][number]>();
  for (const s of breakdownStops(mine)) {
    const at = byCode.get(s.code);
    if (at) at.hours += s.hours;
    else byCode.set(s.code, { code: s.code, cause: s.cause, hours: s.hours, safety: isSafetyCode(s.code) });
  }
  return {
    shiftId,
    notes,
    breakdowns: [...byCode.values()].sort((a, b) => Number(b.safety) - Number(a.safety) || b.hours - a.hours),
    lastStatus: last?.statusCode ?? '',
    lastJob: last?.jobNumber ?? '',
  };
}

/** Is there anything in it the next crew should read before starting? */
export const lastShiftHasNews = (s: LastShift): boolean =>
  s.notes.length > 0 || s.breakdowns.length > 0 || 'BDCI'.includes(s.lastStatus || '-');

/** Changes with anything a reader would want to know about: an
 *  acknowledged handover that is added to later comes back. */
export const lastShiftStamp = (s: LastShift): string =>
  JSON.stringify([s.shiftId, s.notes, s.breakdowns, s.lastStatus]);

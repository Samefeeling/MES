// The correction log: who reopened a signed-off shift, why, and what its
// figures were before and after. A signed figure that changes with no trace
// of who changed it is one nobody can stand behind later.

import type { ProductionRecord } from '../types';

export type AuditAction = 'Unlock' | 'Re-sign';

/** The figures of one order-shift at the moment of the entry. */
export interface AuditFigures {
  countStart: number | null;
  countEnd: number | null;
  good: number | null;
  reject: number;
  operator: string;
  supervisor: string;
  /** Status letters of the 16 half-hours, '·' where none. */
  timeline: string;
}

export interface AuditEntry {
  /** ISO time of the entry. */
  at: string;
  action: AuditAction;
  machineCode: string;
  shiftId: string;
  jobNumber: string;
  /** The name picked — supervisor mode is one shared password, so this is
   *  what was said, beside the account SharePoint itself records. */
  who: string;
  reason: string;
  figures: AuditFigures;
  device: string;
}

export const UNLOCK_REASONS = [
  'Wrong count',
  'Wrong reject',
  'Wrong machine status',
  'Wrong operator / supervisor',
  'Wrong order',
  'Handover note missing',
] as const;

/** Good as the sheet works it out: (end − start) × cavities − reject. */
export function auditFigures(rows: readonly ProductionRecord[], cavities: number): AuditFigures {
  const head = rows.find((r) => r.slotIndex === 0) ?? rows[0];
  const reject = rows.reduce((a, r) => a + (r.rejectCount || 0), 0);
  const cs = head?.countStart ?? null;
  const ce = head?.countEnd ?? null;
  const letters = Array.from({ length: 16 }, (_, i) => rows.find((r) => r.slotIndex === i && r.statusCode)?.statusCode || '·');
  return {
    countStart: cs,
    countEnd: ce,
    good: cs != null && ce != null ? Math.max(0, (ce - cs) * Math.max(1, cavities) - reject) : null,
    reject,
    operator: head?.operator ?? '',
    supervisor: head?.supervisor ?? '',
    timeline: letters.join(''),
  };
}

/** What changed between two sets of figures, in words; '' when nothing did. */
export function figureChanges(before: AuditFigures, after: AuditFigures): string {
  const n = (v: number | null): string => (v == null ? '—' : String(v));
  const out: string[] = [];
  if (before.good !== after.good) out.push(`Good ${n(before.good)} → ${n(after.good)}`);
  if (before.reject !== after.reject) out.push(`Reject ${before.reject} → ${after.reject}`);
  if (before.countStart !== after.countStart) out.push(`Count Start ${n(before.countStart)} → ${n(after.countStart)}`);
  if (before.countEnd !== after.countEnd) out.push(`Count End ${n(before.countEnd)} → ${n(after.countEnd)}`);
  if (before.operator !== after.operator) out.push(`Operator ${before.operator || '—'} → ${after.operator || '—'}`);
  if (before.supervisor !== after.supervisor) out.push(`Supervisor ${before.supervisor || '—'} → ${after.supervisor || '—'}`);
  const slots = [...before.timeline].filter((c, i) => c !== after.timeline[i]).length;
  if (slots) out.push(`Machine status, ${slots} half-hour${slots === 1 ? '' : 's'}`);
  return out.join(' · ');
}

export interface Correction {
  unlock: AuditEntry;
  /** The sign-off that closed it; null while the order is still open. */
  resign: AuditEntry | null;
}

/** Each unlock with the sign-off that followed it, newest first. */
export function correctionsOf(entries: readonly AuditEntry[]): Correction[] {
  const sorted = [...entries].sort((a, b) => a.at.localeCompare(b.at));
  const used = new Set<AuditEntry>();
  return sorted
    .filter((e) => e.action === 'Unlock')
    .map((unlock) => {
      const same = (e: AuditEntry): boolean =>
        e.machineCode === unlock.machineCode && e.shiftId === unlock.shiftId && e.jobNumber === unlock.jobNumber;
      const next = sorted.slice(sorted.indexOf(unlock) + 1).find((e) => same(e) && !used.has(e));
      const resign = next?.action === 'Re-sign' ? next : null;
      if (resign) used.add(resign);
      return { unlock, resign };
    })
    .reverse();
}

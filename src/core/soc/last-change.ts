// What the latest SOC changed against the one before it, for the press
// screens to highlight: a worker or technician sees at a glance which boxes
// are new since the last setting (photos, a hand edit, a copy, a revert).
//
// The latest SOC is the newest saved event of the standard that changed a
// value; its changes are exactly the boxes that differ from the SOC before
// it. Approvals change no value and are passed over. A box filled for the
// first time (empty before) is not a difference.
import type { SocEvent, SocValue } from '../soc';

export interface SocLastChange {
  /** When the latest SOC was saved ("YYYY-MM-DD HH:MM"). */
  at: string;
  type: SocEvent['type'];
  /** Who set it: setter, else supervisor, else the signed-in user. */
  by: string;
  /** Edit key → the value in the SOC before (null: empty). */
  from: Map<string, SocValue | null>;
}

export function lastChange(events: readonly SocEvent[], socTitle: string): SocLastChange | null {
  let best: SocEvent | null = null;
  for (const e of events) {
    if (e.socTitle !== socTitle || e.state === 'Failed' || !e.changes?.length) continue;
    if (!best || (e.at ?? '') > (best.at ?? '')) best = e;
  }
  if (!best) return null;
  const from = new Map<string, SocValue | null>();
  // a box the SOC before left empty is filled, not changed: not highlighted
  // (the first photos of a die would otherwise light up every box)
  for (const c of best.changes) if (String(c.from ?? '') !== '' && String(c.from ?? '') !== String(c.to ?? '')) from.set(c.key, c.from ?? null);
  if (!from.size) return null;
  return {
    at: (best.at ?? '').replace('T', ' ').slice(0, 16),
    type: best.type,
    by: best.setBy || best.supervisor || best.spUser || '',
    from,
  };
}

import { parseShiftId } from './shifts';

// What a slice of the KPI table was asked to make, for the Output column's
// tooltip: order, product, pieces. The rule behind the plan is Schedule
// Adherence's to explain; beside an output the question is "which orders?".

/** One order (or, where a sign-off saved no orders, one whole shift) the
 *  plan asked a press for in one shift. */
export interface PlanLine {
  machineCode: string;
  shiftId: string;
  /** '' = pieces of the shift's plan that were saved without their order. */
  jobNumber: string;
  /** With no `jobNumber`: the order that made most of that shift's plan. */
  leadJob?: string;
  /** Pieces asked for; null = planned, and the quantity is not known. */
  pieces: number | null;
  /** The shift's standby press: planned, and left out of the plan total. */
  standby?: boolean;
}

export interface PlanProduct {
  partNumber: string;
  description: string;
}

/** Longest tooltip that still fits a screen. */
const MAX_LINES = 20;
const MAX_DESCRIPTION = 48;

const oneLine = (s: string): string => {
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length > MAX_DESCRIPTION ? flat.slice(0, MAX_DESCRIPTION - 1).trimEnd() + '…' : flat;
};

/**
 * One line per planned order, its shifts summed: "SFM508513 · POPL00541 Viva
 * Backrest · 110 pcs". The press leads the line when the slice covers more
 * than one. `product` takes the order number trimmed and upper-cased.
 */
export function planListText(
  lines: ReadonlyArray<PlanLine>,
  product: (jobKey: string) => PlanProduct | undefined,
): string {
  if (!lines.length) return 'Nothing planned';
  const presses = new Set(lines.map((l) => l.machineCode.trim().toUpperCase()));
  const orders = new Map<string, PlanLine>();
  for (const line of lines) {
    const job = line.jobNumber.trim().toUpperCase();
    const key = [line.machineCode.trim().toUpperCase(), job || line.shiftId, line.standby ? 's' : ''].join('|');
    const seen = orders.get(key);
    if (!seen) orders.set(key, { ...line });
    else seen.pieces = seen.pieces == null || line.pieces == null ? null : seen.pieces + line.pieces;
  }
  const text = [...orders.values()].map((o) => {
    const own = o.jobNumber.trim();
    const job = own || (o.leadJob ?? '').trim();
    const p = job ? product(job.toUpperCase()) : undefined;
    const order = [own || !job ? job : `mainly ${job}`, [p?.partNumber.trim(), oneLine(p?.description ?? '')].filter(Boolean).join(' ')];
    const shift = `${o.shiftId.slice(8, 10)}/${o.shiftId.slice(5, 7)} ${parseShiftId(o.shiftId)?.code ?? ''}`.trim();
    const what = own ? order : [shift, ...(job ? order : ['other orders, not saved'])];
    return [
      ...(presses.size > 1 ? [o.machineCode.trim()] : []),
      ...what.filter(Boolean),
      o.pieces == null ? 'quantity not known' : `${Math.round(o.pieces)} pcs`,
    ].join(' · ') + (o.standby ? ' (standby press, not counted)' : '');
  });
  const more = text.length - MAX_LINES;
  return ['Planned:', ...text.slice(0, MAX_LINES), ...(more > 0 ? [`… and ${more} more order${more === 1 ? '' : 's'}`] : [])]
    .join('\n');
}

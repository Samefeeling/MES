/**
 * Changeover standards (floor-stated):
 *
 * - A die change is allowed 4 hours — 8 consecutive D slots.
 * - A colour change or an insert change is allowed 30 min — 1 slot.
 *
 * Standard, not actual, so a die change that dragged past 4h shows up as
 * a red changeover instead of silently lowering the bar. What a shift
 * should produce is core/kpi-attainment.ts.
 */
import { isHotStampPress } from './die-match';

export const DIE_CHANGE_STD_HRS = 4;
export const COLOR_CHANGE_STD_HRS = 0.5;
export const INSERT_CHANGE_STD_HRS = 0.5;

export interface SetupStd {
  dieStdHrs: number;
  colorStdHrs: number;
  insertStdHrs: number;
}

/** Standard changeover allowance for a slice: each D/C/I *changeover*
 *  (one per order, as counted by countSetupEvents) earns its standard
 *  duration. Per order, not per run of slots — a die change the sheet
 *  recorded in two pieces is one changeover with one 4 h allowance, not
 *  two with eight. */
export function setupStandardHours(counts: {
  dieChanges: number;
  colorChanges: number;
  insertChanges: number;
}): SetupStd {
  return {
    dieStdHrs: counts.dieChanges * DIE_CHANGE_STD_HRS,
    colorStdHrs: counts.colorChanges * COLOR_CHANGE_STD_HRS,
    insertStdHrs: counts.insertChanges * INSERT_CHANGE_STD_HRS,
  };
}

/** Judge actual changeover hours against the standard allowance:
 *  blue = met (within standard), amber = one slot (0.5 h) over, red =
 *  worse. '' when the slice had no changeover at all (nothing to judge)
 *  or the standard wasn't computed for it (null). */
export function setupJudgement(
  actualHrs: number,
  stdHrs: number | null,
): 'blue' | 'amber' | 'red' | '' {
  if (stdHrs == null) return '';
  if (actualHrs <= 0 && stdHrs <= 0) return '';
  const over = +(actualHrs - stdHrs).toFixed(2);
  if (over <= 0) return 'blue';
  if (over <= 0.5) return 'amber';
  return 'red';
}

// ---------------------------------------------------------------------

/**
 * Production standards the plan does not give.
 *
 * Planning.csv's JobOper_ProdStandard is often blank for hot-stamp orders,
 * and a run with no standard leaves Efficiency "—" — for the press, and for
 * every total it is part of, the floor's included. The plant's rule: an
 * order on the hot-stamp press with no standard is worth 2 minutes a piece.
 *
 * Moulding presses get no default: a moulding cycle is seconds and varies
 * with the part and the cavities, so a flat figure would make Efficiency
 * look measured when it is not. A moulding run with no standard stays "—".
 */
/** Minutes a hot-stamp piece is worth when the plan carries no standard. */
export const HOT_STAMP_DEFAULT_MINUTES_PER_PIECE = 2;

/** The same, as the app's internal hours per piece. */
export const HOT_STAMP_DEFAULT_HOURS_PER_PIECE = HOT_STAMP_DEFAULT_MINUTES_PER_PIECE / 60;

/**
 * Hours per piece for a Planning.csv row on `machine` (its Machine column)
 * with no standard; 0 when there is no default. Planning.csv calls the
 * hot-stamp press "HS".
 */
export function defaultPlanHoursPerPiece(machine: string | null | undefined): number {
  return isHotStampPress(machine) ? HOT_STAMP_DEFAULT_HOURS_PER_PIECE : 0;
}

/**
 * Hours per piece for a production record on the press `machineCode` (the
 * machine register's code) when neither the record nor the plan gives one;
 * 0 when there is no default. The register calls the hot-stamp press
 * "HSTAMP" — a bare "HS" there is not read as hot stamp, since a register
 * may use it for a moulding press (the demo's High-Speed Press does).
 */
export function defaultRecordHoursPerPiece(machineCode: string | null | undefined): number {
  const code = (machineCode ?? '').toUpperCase().replace(/[\s_-]/g, '');
  return code.includes('HSTAMP') || code.includes('HOTSTAMP') ? HOT_STAMP_DEFAULT_HOURS_PER_PIECE : 0;
}

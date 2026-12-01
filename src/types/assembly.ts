import type { AttendanceEntry } from '../core/attendance';
import type { HistoryRow } from '../core/assembly-history';
import type { LayoutSettings } from '../../assembly/src/domain/lineLayout';

/** Assembly uses job/day results; PMD uses machine/shift records. */
export interface AssemblyResult {
  workType?: string;
  laborHours?: number;
  description?: string;
  supportDepartment?: string;
  id: string;
  job: string;
  day: string;
  line: string;
  /**
   * The whole order's standard labour content, from `PlannedHours`. With
   * `orderQty` it turns a day's finished units back into hours, which is what
   * Efficiency is measured on. Absent on a record written before the board
   * started sending it — such a row is left out of Efficiency, not scored zero.
   */
  plannedHours?: number;
  /** Ordered quantity, the denominator of the standard above. */
  orderQty?: number;
  /**
   * Labour hours this day's booking actually consumed, from `BookedHour`:
   * how long the crew were on the order, times how many of them there were.
   * The denominator of Efficiency.
   *
   * `null` on a row written before the board recorded it — that is a day
   * nobody measured, not a day that took no time, so it is left out of
   * Efficiency rather than scored as infinitely efficient.
   */
  bookedHours?: number | null;
  operators: string;
  output: number;
  complete: number;
  reject: number;
  rework: number;
  completed: boolean;
  /**
   * What was left of the order after this day (`RemainingQty`), by Epicor's
   * running total when the completion was confirmed. `null` when the row has
   * none: the order's quantity was not known then (the board no longer held
   * the order and ASSY_Planning had no quantity for it), or the list has no
   * such column.
   */
  remainingQty?: number | null;
  due: string | null;
  completedAt: string | null;
  /** The part's description (`EpicorPartDescription`); '' on a row written before the board sent it. */
  partDescription?: string;
  /**
   * Temporary help on the order that day, not on the roster — agency, or lent
   * from another department — and the hours each spent on it (`TempWorkers`,
   * written by the board's completed-orders dialog). Empty on rows without.
   */
  temps?: Array<{ name: string; hours: number }>;
  /**
   * Epicor's completion of the order that day (`CompletedJobs.csv`), and who
   * the supervisor confirmed finished it — the `ASSY_CompletedJobs` row's own
   * columns, written by the board's completed-orders dialog. `null` on a row
   * without them (one added by hand), which is read from its standard columns.
   */
  epicor?: EpicorCompletion | null;
}

export interface EpicorCompletion {
  qty: number;
  /** Standard hours Epicor values the quantity at (`LaborDtl_LaborHrs`). */
  hours: number;
  partNum: string;
  at: string | null;
  /** The people confirmed as having finished it. */
  people: string[];
  confirmedBy: string;
  confirmedAt: string;
}

/** One crew window of the board's plan: a person on an order from `fromDay` up to (not including) `toDayExclusive`; null = open-ended. */
export interface AssemblyCrewWindow {
  workerId: string;
  fromDay: string | null;
  toDayExclusive: string | null;
}

/**
 * The board's actual arrangement, from its saved plan (`ASSY_Plans`): who is
 * on which order and which line each order sits on. What KPIs · Assembly
 * reads "planned" from — not `ASSY_Operator`, which is only a reference.
 */
export interface AssemblyBoardCrew {
  /** Order (job number) → the people on it, by day window (`orderCrewAssignments`). */
  crew: Record<string, AssemblyCrewWindow[]>;
  /** Line key → the orders placed on it by hand (`containers`; the pool left out). */
  containers: Record<string, string[]>;
  /** Order → the last day it was in a planning export, i.e. still open (`lastSeen`). */
  lastSeen: Record<string, string>;
}

/** One person on the Assembly roster (`ASSY_Operator`). */
export interface AssemblyRosterPerson {
  /** The `ASSY_Operator` item id — the key the board files leave under. */
  id: string;
  /** The name the board shows — and so the name completions carry. */
  name: string;
  position: string;
  /**
   * Days the board has them on leave (`YYYY-MM-DD`): booked annual leave
   * (`PlannedAnnualLeave`) and days marked off on the board (the saved plan's
   * `workerOnLeave`).
   */
  leaveDays: string[];
  /** Payroll's Employee Id (`ASSY_Operator.EmployeeId`): the key to their timesheet lines. '' when not filled in. */
  employeeId: string;
  /**
   * The line their hours count towards when the board's plan does not place
   * them: where the supervisor has put them (`workerLines`), else the first
   * line their Skills name, read with the board's own rule
   * (`assembly/src/data/sharepoint/skills.ts`). '' when neither says.
   */
  line: string;
  /** The lane the supervisor dragged them to on the board (`workerLines`); '' when none. */
  placed: string;
}

/** Payroll's timesheets as read from the Attendance folder. */
export interface AssemblyAttendance {
  entries: AttendanceEntry[];
  /** Lines or files that could not be read. */
  errors: string[];
  folder: string;
  files: string[];
}

export interface AssemblyDataLayer {
  results(from: string, to: string): Promise<AssemblyResult[]>;
  /**
   * The roster with each person's leave; absent off SharePoint. `warning`
   * says what could not be read (the board's leave), the roster still being
   * usable without it.
   */
  roster?(): Promise<{
    people: AssemblyRosterPerson[];
    warning: string | null;
    layout?: LayoutSettings | null;
    /** The board's crew plan; null when its saved plan could not be read. */
    crew?: AssemblyBoardCrew | null;
  }>;
  /** Every timesheet export in the Attendance folder; absent off SharePoint. */
  attendance?(): Promise<AssemblyAttendance>;
  /** Every entry of `CompletedJobs.csv` (standard hours by day and planner); absent off SharePoint. */
  history?(): Promise<{ rows: HistoryRow[]; errors: string[] }>;
}

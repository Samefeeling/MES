import type { AuditEntry } from '../core/audit';
import type { SavedShiftPlan } from '../core/kpi-attainment';
import type { DieComponent } from '../core/die';
import type { CalendarDay } from '../core/utilization';
import type {
  SocBundle,
  SocEvent,
  SocHistoryRow,
  SocInstruction,
  SocRead,
  SocReadResult,
  SocRecord,
  SocSearch,
  SocStandard,
  SocWeather,
} from '../core/soc';
import type { SocAnalysisData } from '../core/soc-calibrate';
import type { SocLayouts } from '../core/soc-layout';
import type { SocPhotoFilter, SocPhotoFolderRef } from '../core/soc/photo-history';
import type {
  BdCode,
  BreakdownLogDetail,
  DieChangeLog,
  DieMaintenanceRequest,
  MachineMaster,
  MachinePmEvent,
  DieMaster,
  Machine,
  Operator,
  ParetoFilter,
  ParetoSlice,
  PlanningFilter,
  PlanningOrder,
  ProductDieColor,
  ProductionCounterRecord,
  ProductionFilter,
  ProductionRecord,
  RejectCategory,
  RejectEvent,
  DowntimeEvent,
  Supervisor,
  UserContext,
} from '../types';

// §6.1 — the single seam every backend implements. The UI and core logic
// depend only on this interface, never on a concrete backend.
export interface PmdDataLayer {
  // Reference data (cached aggressively — §6.2)
  listMachines(): Promise<Machine[]>;
  listOperators(): Promise<Operator[]>;
  listSupervisors(): Promise<Supervisor[]>;
  listRejectCategories(): Promise<RejectCategory[]>;
  listBdCodes(): Promise<BdCode[]>;
  /** Die / paint colour per Part #. Used by the operator's Product
   *  Description swatch and the KPIs Color column. Optional — a tenant
   *  without PMD_ProductDieColor returns an empty list. */
  listProductDieColors?(opts?: { fresh?: boolean }): Promise<ProductDieColor[]>;
  /** Add one part's row to PMD_ProductDieColor — a new part placed on its
   *  die by description (core/die-match). Optional. */
  createProductDieColor?(row: ProductDieColor): Promise<void>;
  /** Part # (upper-cased) → its description, from every PMD_Production row
   *  that recorded one. PMD_ProductDieColor has no description column, and
   *  Planning.csv only holds the parts planned now. Optional. */
  listPartDescriptions?(): Promise<Map<string, string>>;
  /** The die ASSET register (PMD_DieMaster) — one row per physical tool:
   *  cavities, cycle time, weight, changeover minutes, expected life and
   *  the toolroom's ToolStatus verdict. Read-only from the app (the
   *  toolroom edits the list in SharePoint). Optional — a tenant without
   *  the list returns an empty array and the Status column shows "—". */
  listDieMaster?(): Promise<DieMaster[]>;
  /** Change a tool's condition verdict (and its audit dates) or its
   *  customised PM plan (MaintenanceLevel) on the die asset register. The
   *  UI stamps dateStamp on every change, lastServiceDate when the new
   *  status is 'serviced', and availableDate (the maintenance-confirmed
   *  return date) when the new status is 'in-service'; maintenanceLevel
   *  is supervisor-edited from the drilldown's Service Plan section.
   *  Optional — only backends that can write PMD_DieMaster implement it;
   *  without it the Status badge and PM plan are display-only. */
  updateDieMaster?(
    dieNumber: string,
    patch: Partial<
      Pick<
        DieMaster,
        | 'toolStatus'
        | 'dateStamp'
        | 'lastServiceDate'
        | 'availableDate'
        | 'maintenanceLevel'
        | 'notes'
        | 'changeOverMedian'
      >
    >,
  ): Promise<void>;
  /** Attach a SOC-note photo (already-compressed JPEG) to the die's
   *  PMD_DieMaster row. The note that shows it names `fileName` on its
   *  Notes line (see formatDieNoteLine). Optional — pairs with
   *  updateDieMaster. */
  attachDiePhoto?(dieNumber: string, fileName: string, data: Blob): Promise<void>;
  /** Every photo attached to the die's PMD_DieMaster row. */
  listDiePhotos?(dieNumber: string): Promise<Array<{ name: string; url: string }>>;

  // Die maintenance (Trace → 🛠 Die Management). Backed by the
  // PMD_DieMaintenance list on SharePoint (auto-provisioned on first
  // write — see the SharePoint DAL); MangoTicket on each request is the
  // future Mango-integration link. Optional as a group: a backend either
  // implements all three or none.
  /** All maintenance requests, newest first. Empty when the list doesn't
   *  exist yet (nothing has been requested). */
  listDieMaintenance?(): Promise<DieMaintenanceRequest[]>;
  /** The machine/plant half of the same Mango report: work orders whose
   *  Plant/Equipment names a press or other equipment rather than a die,
   *  with the raw asset on `asset` so the Die board's Machine column can
   *  match them to a press by code. Only the CSV mirror serves these;
   *  returns [] on backends/tenants without it. Newest first. */
  listMachineMaintenance?(): Promise<DieMaintenanceRequest[]>;
  /** MachinePM.csv — the plant-equipment register and its PM events, read
   *  from beside the Planning CSV. [] when the file isn't configured or
   *  can't be read. */
  listMachinePm?(): Promise<MachinePmEvent[]>;
  /** PMD_Machine's maintenance columns, one row per machine code. [] when
   *  the list can't be read. */
  listMachineMaster?(): Promise<MachineMaster[]>;
  /** Write a press's Status and/or the figures the Machine page works out.
   *  Columns the list lacks are added on first write (Manage Lists needed
   *  once). Optional — without it the Machine Status is display-only. */
  updateMachineMaster?(
    machineCode: string,
    patch: Partial<Omit<MachineMaster, 'machineCode'>>,
  ): Promise<void>;

  // Die change log (PMD_DieChangeLog) — the operator's die-change
  // condition report, popped up on the first D/I status of a tuple.
  /** All die-change reports, newest first. */
  listDieChangeLog?(): Promise<DieChangeLog[]>;
  /** The condition checks a Die Change Log asks — PMD_DieChangeLog's
   *  1 / 2 / 3 Choice columns. Absent: the built-in 13 (DIE_COMPONENTS). */
  listDieChangeComponents?(): Promise<DieComponent[]>;
  /** Persist a new report (id/createdAt assigned by the backend). */
  createDieChangeLog?(
    /** `signOffStatus` is not an input: the DAL derives it from the ratings
     *  so a stored status can never contradict the row it summarises. */
    log: Omit<DieChangeLog, 'id' | 'createdAt' | 'signOffStatus'>,
  ): Promise<DieChangeLog>;

  // Planning (read-only — the Epicor → Planning.csv pipeline owns writes)
  listPlanning(filter: PlanningFilter): Promise<PlanningOrder[]>;

  /** Persist an order the Epicor extract is missing (rush job, extract
   *  lag) so the operator can pick it. Supervisor-only in the UI. Stored
   *  outside the planning pipeline (PMD_ManualOrders on SharePoint) and
   *  merged into listPlanning with source 'Manual' — an ERP row for the
   *  same job number wins once Epicor catches up. The Operator dropdown
   *  ages the manual row out after 48 hours; the stored row is retained.
   *  Optional. */
  /** The PMD orders in Planning1.csv (the Assembly board's export of every
   *  open order): what the supervisor's Add order list offers beyond
   *  Planning.csv — an order the floor runs before Epicor schedules it on a
   *  press. Optional. */
  listPlanning1PmdOrders?(): Promise<PlanningOrder[]>;

  createManualOrder?(o: {
    jobNumber: string;
    partNumber: string;
    partDescription: string;
    orderQty: number;
    /** Hours per piece (the app's qtyPerHr), when the export gave one —
     *  Planning1.csv's JobOper_ProdStandard. Kept on the row (ProdStandard). */
    qtyPerHr?: number;
  }): Promise<PlanningOrder>;

  /** Reject quantity per defect code over a date range, for the KPI
   *  Reject Pareto. SharePoint reads PMD_Rejects directly (RejectCode +
   *  RejectCategory + RejectNumber); the memory backend derives it from
   *  its records. Each slice's `label` is the RejectCategory. Sorted
   *  value-descending. Optional — KPI hides the chart when absent. */
  listRejectPareto?(filter: ParetoFilter): Promise<ParetoSlice[]>;
  /** The reject entries behind the Reject Pareto, every press, one per
   *  PMD_Rejects row — the KPI page filters them by press, die and machine
   *  status itself. Optional: without it the chart has no filters. */
  listRejectEvents?(filter: ParetoFilter): Promise<RejectEvent[]>;
  /** The breakdowns behind the Downtime Pareto, every press, one per
   *  PMD_BreakDownlog row with a BDCode and breakdown hours. Optional. */
  listDowntimeEvents?(filter: ParetoFilter): Promise<DowntimeEvent[]>;
  /** Breakdown downtime hours per BDCode over a date range, for the KPI
   *  Downtime Pareto. SharePoint reads PMD_BreakDownlog (BDCode +
   *  B_BreakDown hours); `label` is the breakdown cause. Sorted
   *  value-descending. Optional — KPI hides the chart when absent. */
  listDowntimePareto?(filter: ParetoFilter): Promise<ParetoSlice[]>;
  /** Slot-level BDCode/Cause from PMD_BreakDownLog.BDCause. Live Status
   *  uses this list as the breakdown tooltip source of truth. */
  listBreakdownDetails?(filter: ProductionFilter): Promise<BreakdownLogDetail[]>;

  /** PMD_ShiftPlan: the plan of record of each press in each shift (see
   *  SavedShiftPlan). `from` / `to` are YYYY-MM-DD shift dates. Optional —
   *  [] / absent means Schedule Adherence falls back to what Planning.csv
   *  still holds. */
  listShiftPlans?(filter: { from: string; to: string }): Promise<SavedShiftPlan[]>;
  /** Keep the plan of every press in the shift that has none kept yet, from
   *  Planning.csv as it stands now; returns the shift's rows after it (null
   *  when they could not be read, and nothing was written). Kept rows are
   *  left as they are. */
  keepShiftPlans?(shiftId: string): Promise<SavedShiftPlan[] | null>;
  /** Replan the shift from Planning.csv as it stands now: a row for every
   *  press with none, and a kept row rewritten where the file asks for
   *  something else in what is left of the shift after `at` — what it asked
   *  for before `at` is never rewritten (see replannedShiftPlan).
   *  `planningVersion` (planningVersion()) lets devices that saw the same
   *  export skip what one of them already did. null when nothing could be
   *  read or Planning.csv holds no plan. */
  replanShiftPlans?(shiftId: string, at?: Date, planningVersion?: string | null): Promise<SavedShiftPlan[] | null>;
  /** Delete the kept plans of shifts dated before `before` (YYYY-MM-DD);
   *  returns how many went. */
  pruneShiftPlans?(before: string): Promise<number>;
  /** When Planning.csv was last written (any string that changes with it);
   *  null when it cannot be told. */
  planningVersion?(): Promise<string | null>;

  // Production (hot path)
  listProduction(filter: ProductionFilter): Promise<ProductionRecord[]>;
  /** Append a confirmed Mango reference to existing signed-off Handover notes only. */
  appendImpwHandover?(machineCode: string, shiftId: string, ticket: string): Promise<void>;
  /** Canonical slot-0 counters only. The Tool service planner uses this
   *  lightweight path for its rolling annual ledger so it does not have
   *  to download a year of status/reject event detail. */
  listProductionCounters?(filter: ProductionFilter): Promise<ProductionCounterRecord[]>;
  /** The FactoryCalendar list (holidays and RDOs), for Machine Utilization. */
  listFactoryCalendar?(): Promise<CalendarDay[]>;
  /** Signed-off history only — reads PMD_Production exclusively, with no
   *  in-progress PMD_LiveStatus mirror and no local editCache blended in.
   *  The Trace "Job Number Search" uses this so a historical lookup
   *  reflects the canonical source of truth. Optional — callers fall back
   *  to listProduction()+locked filter when a backend doesn't model the
   *  live/signed split (memory DAL). */
  listSignedOffProduction?(filter: ProductionFilter): Promise<ProductionRecord[]>;
  upsertProductionRecord(record: ProductionRecord): Promise<ProductionRecord>;
  /** Signs off records for a (machine, shift). When jobNumber is
   *  supplied, ONLY that job's records are signed off — other orders
   *  on the same shift (e.g. the next job an operator already started
   *  on the remaining timeline slots) stay live and editable. Omit to
   *  sign off every job on the shift (legacy whole-shift sign-off). */
  lockShift(machineCode: string, shiftId: string, supervisor: string, operator: string, jobNumber?: string, jobLeft?: number | null): Promise<void>;
  /** What the writes since the last call had and the backend would not
   *  take, one line each (`Column — why`), and forgets them. A sign-off
   *  still lands without such a value rather than fail outright; the
   *  operator sheet asks straight after lockShift so whoever signed is told
   *  what the record is missing. Optional — a backend that never drops a
   *  value omits it. */
  takeWriteWarnings?(): string[];
  /** Unlocks signed-off records for a (machine, shift). When jobNumber
   *  is supplied, only that job's rows are unlocked; otherwise the
   *  whole shift is unlocked. Per-job is the common path (one order
   *  signed off by mistake on a shift that holds several orders). */
  unlockShift(machineCode: string, shiftId: string, jobNumber?: string): Promise<void>;
  /** True when a (machine, shift, job) tuple has been unlocked from a
   *  signed-off state and is currently being edited (before the
   *  re-sign-off commits). The operator UI uses this to force-load the
   *  authoritative Operator / Supervisor (and other canonical totals)
   *  from the rehydrated PMD_Production row rather than keeping a
   *  leftover live selection. Optional — backends that don't model an
   *  unlock-edit window can omit it (treated as false). */
  isUnlockedTuple?(machineCode: string, shiftId: string, jobNumber: string): boolean;
  /** Attach a photo (already-compressed JPEG blob) to the PMD_Production
   *  header row for (machine, shift, job). Returns false when that row
   *  doesn't exist yet — the tuple hasn't been signed off — so callers
   *  keep the photo queued and retry after lockShift creates the row.
   *  Optional — backends without attachment storage omit it. */
  attachProductionPhoto?(
    machineCode: string,
    shiftId: string,
    jobNumber: string,
    fileName: string,
    data: Blob,
  ): Promise<boolean>;
  /** Photos already attached to the tuple's PMD_Production row, for the
   *  side panel's thumbnail strip. Empty when the row doesn't exist.
   *  Optional — pairs with attachProductionPhoto. */
  listProductionPhotos?(
    machineCode: string,
    shiftId: string,
    jobNumber: string,
  ): Promise<Array<{ name: string; url: string }>>;
  /** Flush every unsigned editCache entry to the backing store as a
   *  "live snapshot" so other clients can see this iPad's in-progress
   *  work without waiting for Sign Off & Save. Fire-and-forget; the
   *  operator poll calls this every 5 min. No-op for stores that
   *  share state in-process (memory DAL). */
  pushLiveSnapshot?(): Promise<void>;

  /** Install the live-mirror gate: pushLiveSnapshot only broadcasts a
   *  tuple the hook approves. The app wires this to the confirmed-tuple
   *  registry (core/confirm.ts) so un-confirmed browse artefacts never
   *  reach PMD_LiveStatus. Optional — in-process backends omit it. */
  setLiveGate?(gate: (machineCode: string, shiftId: string, jobNumber: string) => boolean): void;

  /** Discard a tuple's local unsigned edits (edit cache) and best-effort
   *  delete its already-mirrored PMD_LiveStatus row. The operator UI
   *  calls this when the worker navigates away from a (machine, shift,
   *  job) they never confirmed — that selection was a browse, not a run,
   *  and keeping it around is exactly how junk rows were born. Optional. */
  discardUnconfirmedTuple?(machineCode: string, shiftId: string, jobNumber: string): Promise<void>;

  /** Live-mirror health for the on-screen badge: whether this device is
   *  allowed to push, when its last snapshot fully succeeded, and the
   *  last failure's message. Optional — in-process backends omit it. */
  mirrorHealth?(): { writable: boolean; okAt: number | null; failAt: number | null; error: string };

  /** Add one line to the correction log (PMD_AuditLog). Rejects when it
   *  could not be written: whoever asked says so, and carries on. */
  addAudit?(entry: AuditEntry): Promise<void>;
  /** The correction log between two ISO times, oldest first. */
  listAudit?(filter: { from: string; to: string }): Promise<AuditEntry[]>;
  /** Size of the lists the app reads by date, and whether that column is
   *  indexed (SharePoint refuses the read past 5,000 items when it is not). */
  listHealth?(): Promise<ListHealth[]>;

  /** This client's stable device id. Stamped onto PMD_LiveStatus's
   *  OwnerDevice column for after-the-fact diagnostics ("which iPad
   *  last touched this press?"). Optional — single-device backends
   *  (memory) can omit it. */
  getDeviceId?(): string;

  // SOC — machine setting standards per die x press (x part). Optional as a
  // group: a backend implements all of them or none (the SOC button is then
  // hidden). See docs/SOC.md.
  /** Standards, this press's records, instructions and recent events of one
   *  die on one press. `partNum` picks the part standard when there is one. */
  getSocBundle?(die: string, press: string, partNum?: string): Promise<SocBundle>;
  /** Forget the cached SOC export so the next read takes the files again. */
  refreshSocData?(): void;
  /** A cheap fingerprint of the SOC data of one die (newest change in each
   *  SOC list, and the export's build): equal → nothing to read again. */
  socStamp?(die: string): Promise<string>;
  /** Search every record (retired presses included unless told otherwise). */
  searchSocRecords?(s: SocSearch): Promise<SocRecord[]>;
  /** The press screen layouts (PMDSOC/Export/layouts.json, else the copy
   *  bundled with the app). */
  getSocLayouts?(): Promise<SocLayouts>;
  /**
   * Save one change: the event first (state Saving), then one history row per
   * changed value, then the standard — refused with SocConflictError when the
   * stored standard is no longer the one `expectedEtag` names (another iPad
   * saved in between) — then the event is marked Done. A Note event has no
   * standard. Returns the standard as stored (new etag) and the event.
   */
  saveSoc?(save: {
    event: SocEvent;
    history: SocHistoryRow[];
    standard: SocStandard | null;
  }): Promise<{ standard: SocStandard | null; event: SocEvent }>;
  /** Recent events of a die (on every press), newest first. */
  listSocEvents?(f: { die?: string; press?: string; limit?: number }): Promise<SocEvent[]>;
  /** Every standard, record (export first) and event, all dies and presses: the analysis workbook. */
  getSocAnalysisData?(): Promise<SocAnalysisData>;
  /** Put a batch of SOC photos (compressed JPEGs) into PMDSOC/<folder> with
   *  its job.json, and add the PMD_SOCRead row (Waiting). */
  uploadSocPhotos?(read: SocRead, files: Array<{ name: string; data: Blob }>): Promise<SocRead>;
  /** Add ONE photo to a batch folder (the operator sheet's 📷, during the
   *  shift): the photo, then job.json with the folder's photo count, then the
   *  PMD_SOCRead row — set back to Waiting, so photos added after a reading
   *  are read too. Needs no signed-off row. */
  addSocPhoto?(read: SocRead, file: { name: string; data: Blob }): Promise<SocRead>;
  /** The photos in a folder of PMDSOC (relative path), for thumbnails. */
  listSocPhotos?(folder: string): Promise<Array<{ name: string; url: string }>>;
  /** The browser address of a folder of PMDSOC (relative path), to open it in SharePoint; '' when unknown. */
  socFolderUrl?(folder: string): string;
  /** Photo batches, newest first: of a die, a press, a part or a job, in a status. */
  listSocReads?(f?: SocReadFilter): Promise<SocRead[]>;
  /** Batch folders under PMDSOC/Photos/<die>/ (every press) — the photos
   *  kept there with no PMD_SOCRead row as well (the lookup page, older
   *  intake). Optional: without it, History lists the rows alone. */
  listSocPhotoFolders?(die: string): Promise<SocPhotoFolder[]>;
  /** The batch's read.json once the reader has written it; null before. */
  getSocReadResult?(read: SocRead): Promise<SocReadResult | null>;
  /** Mark a batch Read / Accepted / Rejected. */
  updateSocRead?(batchId: string, patch: Partial<Pick<SocRead, 'status' | 'reviewedBy' | 'reviewedAt' | 'eventId'>>): Promise<void>;
  /** Claims a waiting batch for taking in its reading on this device (ReviewedBy `auto:<device>`, If-Match on the row).
   *  False when it is no longer waiting, another device claimed it in the last 15 minutes, or lost the race. */
  claimSocRead?(batchId: string, device: string): Promise<boolean>;
  /** Air temperature / humidity now at the plant (Open-Meteo); null when it
   *  cannot be had (offline, blocked). */
  getWeatherNow?(): Promise<SocWeather | null>;
  /** Supervisor: write PMDSOC/Export/*.json into the SOC lists. Never
   *  overwrites a standard that has been edited or approved in the app. */
  importSocExport?(onProgress?: (done: number, total: number, what: string) => void): Promise<SocImportResult>;
  /** Special instructions of one die (every press). */
  listSocInstructions?(die: string): Promise<SocInstruction[]>;
  /** Add, change or retire (active: false) one special instruction. A new
   *  one comes with title ''; it is stored as `die|press|n`. */
  saveSocInstruction?(ins: SocInstruction): Promise<SocInstruction>;

  // Identity
  whoAmI(): Promise<UserContext>;
}

export interface ListHealth {
  title: string;
  items: number;
  /** The column the app filters it by. */
  column: string;
  /** null when it could not be read. */
  indexed: boolean | null;
}

/** What a list of photo batches is narrowed to. */
export type SocReadFilter = SocPhotoFilter;
/** One batch folder of PMDSOC/Photos/<die>/<press>/<name>. */
export type SocPhotoFolder = SocPhotoFolderRef;

export interface SocImportResult {
  standards: { created: number; updated: number; kept: number };
  records: { created: number; updated: number; same: number };
  instructions: { created: number; updated: number; same: number };
  built: string;
  errors: string[];
}

/** Thrown by saveSoc when another device changed the standard first. */
export class SocConflictError extends Error {
  constructor(title: string) {
    super(`${title} was changed on another device — reload it, then make your change again.`);
    this.name = 'SocConflictError';
  }
}

export type BackendKind = 'memory' | 'sharepoint';

import { dieLookup, lastJobsBefore } from '../core/schedule';
import { shiftBounds } from '../core/shifts';
import {
  keptPlanSnapshot,
  savedScheduleSnapshot,
  scheduleAdherenceForShift,
  scheduleSnapshotForShift,
  shiftPlanChanges,
  shiftPlanRevisions,
  snapshotToSave,
  type SavedShiftPlan,
} from '../core/kpi-attainment';
import { leftAtShiftStart } from '../core/jobgood';
import { appendHandoverLine } from '../core/handover';
import type { AuditEntry } from '../core/audit';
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
  StatusCode,
  Supervisor,
  UserContext,
} from '../types';
import type { PmdDataLayer } from './types';
import { MemorySocStore } from './memory-soc';
import {
  bdLabelFor,
  decodeBreakdownCauseMap,
  encodeBreakdownCauseMap,
} from '../core/breakdown';
import { dieChangeEventKey, dieSignOffStatus } from '../core/die';
import { isProductionMachine, pressCodeOf } from '../core/maint';
import {
  seedBdCodes,
  seedDieChangeLogs,
  seedDieMaintenance,
  seedDieMaster,
  seedMachineMaintenance,
  seedMachinePm,
  seedMachines,
  seedOperators,
  seedPlanning,
  seedProductDieColors,
  seedProduction,
  seedRejectCategories,
  seedSupervisors,
} from './seed';

/**
 * In-memory backend (Phase 0 / Mock). Implements the full PmdDataLayer
 * contract with last-write-wins semantics (§5.6). Data lives only for the
 * page session — used for the demo and as the contract reference for the
 * SharePoint / SQL / Azure adapters.
 */
export class MemoryDataLayer implements PmdDataLayer {
  private machines: Machine[];
  /** PMD_Machine's maintenance columns, one row per machine. */
  private machineMaster: MachineMaster[] = [];
  private operators: Operator[];
  private supervisors: Supervisor[];
  private rejectCategories: RejectCategory[];
  private bdCodes: BdCode[];
  private planning: PlanningOrder[];
  private production: ProductionRecord[];
  private dieColors: ProductDieColor[];
  private dieMaster: DieMaster[];
  private dieMaintenance: DieMaintenanceRequest[];
  private dieChangeLogs: DieChangeLog[] = [];
  /** PMD_ShiftPlan (see SavedShiftPlan). */
  private shiftPlans: SavedShiftPlan[] = [];
  private nextDclId = 1;
  private nextProdId: number;
  /** Tuples currently unlocked from a signed-off state (parity with the
   *  SharePoint DAL so the operator UI's force-load works in dev too). */
  private unlockedTuples = new Set<string>();
  /** Photos "attached" per signed tuple — object URLs standing in for the
   *  SharePoint attachment URLs, so the 📷 flow is testable in dev. */
  private photos = new Map<string, Array<{ name: string; url: string }>>();
  private diePhotos = new Map<string, Array<{ name: string; url: string }>>();
  /** SOC standards, records, events and photo batches (demo data). */
  readonly soc = new MemorySocStore();
  getSocBundle = this.soc.getSocBundle.bind(this.soc);
  searchSocRecords = this.soc.searchSocRecords.bind(this.soc);
  getSocLayouts = this.soc.getSocLayouts.bind(this.soc);
  saveSoc = this.soc.saveSoc.bind(this.soc);
  listSocEvents = this.soc.listSocEvents.bind(this.soc);
  getSocAnalysisData = this.soc.getSocAnalysisData.bind(this.soc);
  uploadSocPhotos = this.soc.uploadSocPhotos.bind(this.soc);
  addSocPhoto = this.soc.addSocPhoto.bind(this.soc);
  listSocPhotos = this.soc.listSocPhotos.bind(this.soc);
  listSocReads = this.soc.listSocReads.bind(this.soc);
  getSocReadResult = this.soc.getSocReadResult.bind(this.soc);
  updateSocRead = this.soc.updateSocRead.bind(this.soc);
  claimSocRead = this.soc.claimSocRead.bind(this.soc);
  getWeatherNow = this.soc.getWeatherNow.bind(this.soc);
  importSocExport = this.soc.importSocExport.bind(this.soc);
  listSocInstructions = this.soc.listSocInstructions.bind(this.soc);
  saveSocInstruction = this.soc.saveSocInstruction.bind(this.soc);
  socStamp = this.soc.socStamp.bind(this.soc);

  constructor(now: Date = new Date()) {
    this.machines = seedMachines();
    // PMD_Machine as the site keeps it: the production machines by code, the
    // rest of the plant under its Mango name (listMachines leaves those out).
    this.machineMaster = [
      ...this.machines.map((m) => m.machineCode),
      ...new Set(seedMachinePm(now).map((e) => e.asset).filter((a) => !pressCodeOf(a))),
    ].map((machineCode) => ({
      machineCode,
      status: '',
      lastService: '',
      mtbf: null,
      mttr: null,
      breakdowns: null,
      available: null,
      availableDate: '',
    }));
    this.operators = seedOperators();
    this.supervisors = seedSupervisors();
    this.rejectCategories = seedRejectCategories();
    this.bdCodes = seedBdCodes();
    this.planning = seedPlanning(now);
    this.production = seedProduction(now, this.planning);
    this.dieColors = seedProductDieColors();
    this.dieMaster = seedDieMaster(now);
    this.dieMaintenance = seedDieMaintenance(now);
    this.dieChangeLogs = seedDieChangeLogs(now);
    this.nextDclId = Math.max(0, ...this.dieChangeLogs.map((r) => r.id)) + 1;
    this.nextProdId = Math.max(0, ...this.production.map((r) => r.id)) + 1;
  }

  // Deep-copy on the way out so callers can't mutate internal state.
  private static clone<T>(v: T): T {
    return structuredClone(v);
  }

  async listMachines(): Promise<Machine[]> {
    return MemoryDataLayer.clone(this.machines.filter((m) => m.active && isProductionMachine(m.machineCode)));
  }

  async listShiftPlans(filter: { from: string; to: string }): Promise<SavedShiftPlan[]> {
    return MemoryDataLayer.clone(
      this.shiftPlans.filter((p) => {
        const date = p.shiftId.slice(0, 10);
        return date >= filter.from && date <= filter.to;
      }),
    );
  }

  /** What the plans of a shift are worked out from, as the SharePoint DAL
   *  reads it (shiftPlanInputs). */
  private shiftPlanInputs(shiftId: string, now: Date) {
    return {
      machines: this.machines.filter((m) => m.active && isProductionMachine(m.machineCode)).map((m) => m.machineCode),
      ctx: { dieOf: dieLookup(this.dieColors) },
      standing: {
        leftOf: (o: PlanningOrder) =>
          leftAtShiftStart(o, this.production.filter((r) => r.jobNumber === o.jobNumber), shiftId),
        lastJobs: (code: string) =>
          lastJobsBefore(this.production)(code, shiftBounds(shiftId)?.start.getTime() ?? now.getTime()),
      },
    };
  }

  /** The SharePoint DAL's keepShiftPlans: keep the plan of every press in
   *  the shift with none kept yet. */
  async keepShiftPlans(shiftId: string, now: Date = new Date()): Promise<SavedShiftPlan[]> {
    const { machines, ctx, standing } = this.shiftPlanInputs(shiftId, now);
    const { save, remove } = shiftPlanChanges(
      machines,
      this.shiftPlans.filter((p) => p.shiftId === shiftId),
      this.planning,
      shiftId,
      now,
      ctx,
      this.production,
      standing,
    );
    this.shiftPlans = this.shiftPlans.filter((p) => !remove.includes(p)).concat(save);
    return MemoryDataLayer.clone(this.shiftPlans.filter((p) => p.shiftId === shiftId));
  }

  /** The SharePoint DAL's replanShiftPlans: rewrite what is left of a kept
   *  shift where Planning.csv now asks for something else. */
  async replanShiftPlans(shiftId: string, at: Date = new Date()): Promise<SavedShiftPlan[]> {
    const { machines, ctx, standing } = this.shiftPlanInputs(shiftId, at);
    const { save, rewrite, remove } = shiftPlanRevisions(
      machines,
      this.shiftPlans.filter((p) => p.shiftId === shiftId),
      this.planning,
      shiftId,
      at,
      ctx,
      this.production,
      standing,
    );
    this.shiftPlans = this.shiftPlans
      .filter((p) => !remove.includes(p))
      .map((p) => rewrite.find((r) => r.row === p)?.plan ?? p)
      .concat(save);
    return MemoryDataLayer.clone(this.shiftPlans.filter((p) => p.shiftId === shiftId));
  }

  /** The SharePoint DAL's pruneShiftPlans: drop the shifts dated before `before`. */
  async pruneShiftPlans(before: string): Promise<number> {
    const n = this.shiftPlans.length;
    this.shiftPlans = this.shiftPlans.filter((p) => p.shiftId.slice(0, 10) >= before);
    return n - this.shiftPlans.length;
  }

  /** Demo Planning.csv never changes behind the page's back. */
  async planningVersion(): Promise<string | null> {
    return 'memory';
  }

  async listOperators(): Promise<Operator[]> {
    return MemoryDataLayer.clone(this.operators.filter((o) => o.active));
  }
  async listSupervisors(): Promise<Supervisor[]> {
    return MemoryDataLayer.clone(this.supervisors.filter((s) => s.active));
  }
  async listRejectCategories(): Promise<RejectCategory[]> {
    return MemoryDataLayer.clone(
      [...this.rejectCategories].sort((a, b) => a.sequence - b.sequence),
    );
  }
  async listBdCodes(): Promise<BdCode[]> {
    return MemoryDataLayer.clone([...this.bdCodes].sort((a, b) => a.sequence - b.sequence));
  }
  async listProductDieColors(): Promise<ProductDieColor[]> {
    return MemoryDataLayer.clone(this.dieColors);
  }
  async createProductDieColor(row: ProductDieColor): Promise<void> {
    const key = row.partNumber.trim().toUpperCase();
    if (this.dieColors.some((c) => c.partNumber.trim().toUpperCase() === key)) {
      throw new Error(`${row.partNumber} is already in PMD_ProductDieColor`);
    }
    this.dieColors.push(MemoryDataLayer.clone(row));
  }
  async listPartDescriptions(): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const r of this.production) {
      const part = r.partNumber.trim().toUpperCase();
      if (part && r.partDescription) out.set(part, r.partDescription);
    }
    return out;
  }
  async listDieMaster(): Promise<DieMaster[]> {
    return MemoryDataLayer.clone(this.dieMaster);
  }

  async updateDieMaster(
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
  ): Promise<void> {
    const key = dieNumber.trim().toUpperCase();
    const row = this.dieMaster.find((m) => m.dieNumber.trim().toUpperCase() === key);
    if (!row) throw new Error(`No PMD_DieMaster row for die ${dieNumber}`);
    if (patch.toolStatus !== undefined) row.toolStatus = patch.toolStatus;
    if (patch.dateStamp !== undefined) row.dateStamp = patch.dateStamp;
    if (patch.lastServiceDate !== undefined) row.lastServiceDate = patch.lastServiceDate;
    if (patch.availableDate !== undefined) row.availableDate = patch.availableDate;
    if (patch.maintenanceLevel !== undefined) row.maintenanceLevel = patch.maintenanceLevel;
    if (patch.notes !== undefined) row.notes = patch.notes;
    if (patch.changeOverMedian !== undefined) row.changeOverMedian = patch.changeOverMedian;
  }

  async attachDiePhoto(dieNumber: string, fileName: string, data: Blob): Promise<void> {
    const key = dieNumber.trim().toUpperCase();
    if (!this.dieMaster.some((m) => m.dieNumber.trim().toUpperCase() === key))
      throw new Error(`No PMD_DieMaster row for die ${dieNumber}`);
    const list = this.diePhotos.get(key) ?? [];
    if (!list.some((p) => p.name === fileName)) {
      list.push({ name: fileName, url: URL.createObjectURL(data) });
    }
    this.diePhotos.set(key, list);
  }

  async listDiePhotos(dieNumber: string): Promise<Array<{ name: string; url: string }>> {
    return [...(this.diePhotos.get(dieNumber.trim().toUpperCase()) ?? [])];
  }

  // ---- die maintenance (PMD_DieMaintenance parity) ---------------------

  async listMachineMaintenance(): Promise<DieMaintenanceRequest[]> {
    return MemoryDataLayer.clone(seedMachineMaintenance(new Date()));
  }

  async listMachinePm(): Promise<MachinePmEvent[]> {
    return MemoryDataLayer.clone(seedMachinePm(new Date()));
  }

  async listMachineMaster(): Promise<MachineMaster[]> {
    return MemoryDataLayer.clone(this.machineMaster);
  }

  async updateMachineMaster(
    machineCode: string,
    patch: Partial<Omit<MachineMaster, 'machineCode'>>,
  ): Promise<void> {
    const key = machineCode.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const row = this.machineMaster.find((m) => m.machineCode.toUpperCase().replace(/[^A-Z0-9]/g, '') === key);
    if (!row) throw new Error(`No PMD_Machine row for ${machineCode}`);
    Object.assign(row, MemoryDataLayer.clone(patch));
  }

  async listDieMaintenance(): Promise<DieMaintenanceRequest[]> {
    return MemoryDataLayer.clone(
      [...this.dieMaintenance].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)),
    );
  }

  async listDieChangeLog(): Promise<DieChangeLog[]> {
    return MemoryDataLayer.clone(
      [...this.dieChangeLogs].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)),
    );
  }

  async createDieChangeLog(
    log: Omit<DieChangeLog, 'id' | 'createdAt' | 'signOffStatus'>,
  ): Promise<DieChangeLog> {
    const eventKey = dieChangeEventKey(
      log.machineCode,
      log.date,
      log.shift,
      log.jobNumber,
      log.eventStartSlot,
    );
    const clean = {
      ...log,
      eventKey,
      eventStartSlot: Math.max(0, Math.floor(log.eventStartSlot)),
      eventEndSlot: Math.max(log.eventStartSlot, Math.floor(log.eventEndSlot)),
      // Derived here as well as in the form, for the same reason as the
      // SharePoint DAL: the stored status can never contradict the ratings.
      signOffStatus: dieSignOffStatus(log.components, log.componentsIn),
    };
    const existing = this.dieChangeLogs.find((r) => r.eventKey === eventKey);
    if (existing) {
      Object.assign(existing, MemoryDataLayer.clone({ ...clean, id: existing.id, createdAt: existing.createdAt }));
      return MemoryDataLayer.clone(existing);
    }
    const created: DieChangeLog = MemoryDataLayer.clone({
      ...clean,
      id: this.nextDclId++,
      createdAt: new Date().toISOString(),
    });
    this.dieChangeLogs.push(created);
    return MemoryDataLayer.clone(created);
  }

  async createManualOrder(o: {
    jobNumber: string;
    partNumber: string;
    partDescription: string;
    orderQty: number;
    qtyPerHr?: number;
  }): Promise<PlanningOrder> {
    const norm = o.jobNumber.trim().toUpperCase();
    // A job the plan holds already: opened to every press (see mergeManualOrders).
    const erp = this.planning.find((p) => p.jobNumber.trim().toUpperCase() === norm);
    if (erp) {
      if (erp.manuallyAdded) throw new Error(`Job ${o.jobNumber} is already in the order list`);
      erp.anyPressAt = new Date().toISOString();
      return MemoryDataLayer.clone(erp);
    }
    const created: PlanningOrder = {
      id: 900_000 + this.planning.length,
      jobNumber: o.jobNumber.trim(),
      machineCode: '',
      originalMachine: '',
      partNumber: o.partNumber,
      partDescription: o.partDescription,
      plannedStart: '',
      plannedEnd: '',
      orderQty: o.orderQty,
      jobRequired: o.orderQty,
      qtyPerHr: o.qtyPerHr && o.qtyPerHr > 0 ? o.qtyPerHr : 0,
      duration: 0,
      released: true,
      isDieChange: false,
      manuallyAdded: true,
      source: 'Manual',
      createdAt: new Date().toISOString(),
    };
    this.planning.push(created);
    return MemoryDataLayer.clone(created);
  }

  /** Demo Planning1.csv: the plan's ERP orders, plus two orders Epicor has not scheduled on a press yet. */
  async listPlanning1PmdOrders(): Promise<PlanningOrder[]> {
    const erp = this.planning.filter((p) => p.source === 'ERP' && !p.manuallyAdded && !p.isDieChange);
    const base = erp[0];
    const early = (job: string, days: number, part: string, desc: string, qty: number): PlanningOrder => ({
      ...(base ?? ({} as PlanningOrder)),
      id: 0,
      jobNumber: job,
      machineCode: '',
      originalMachine: '',
      partNumber: part,
      partDescription: desc,
      plannedStart: new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10),
      plannedEnd: new Date(Date.now() + (days + 2) * 86_400_000).toISOString().slice(0, 10),
      orderQty: qty,
      jobRequired: qty,
      qtyPerHr: 0,
      duration: 0,
      released: true,
      isDieChange: false,
      manuallyAdded: false,
      source: 'ERP',
    });
    const extra = [
      { ...early('SFM509124', 22, '400.410.70', 'Encore seat shell', 600), qtyPerHr: 1 / 65 },
      { ...early('SFM509131', 23, '7911FR', 'Encore back', 450), qtyPerHr: 1 / 40 },
    ];
    return MemoryDataLayer.clone([...erp.map((o) => ({ ...o, machineCode: '', originalMachine: '' })), ...extra]);
  }

  async listPlanning(filter: PlanningFilter): Promise<PlanningOrder[]> {
    let rows = this.planning;
    if (filter.machineCode) rows = rows.filter((p) => p.machineCode === filter.machineCode);
    if (filter.released !== undefined)
      rows = rows.filter((p) => p.released === filter.released);
    return MemoryDataLayer.clone(
      [...rows].sort(
        (a, b) => new Date(a.plannedStart).getTime() - new Date(b.plannedStart).getTime(),
      ),
    );
  }

  async listProduction(filter: ProductionFilter): Promise<ProductionRecord[]> {
    let rows = this.production;
    if (filter.machineCode) rows = rows.filter((r) => r.machineCode === filter.machineCode);
    if (filter.jobNumber) rows = rows.filter((r) => r.jobNumber === filter.jobNumber);
    if (filter.shiftId) rows = rows.filter((r) => r.shiftId === filter.shiftId);
    if (filter.shiftIdFrom) rows = rows.filter((r) => r.shiftId >= filter.shiftIdFrom!);
    if (filter.shiftIdTo) rows = rows.filter((r) => r.shiftId <= filter.shiftIdTo!);
    return MemoryDataLayer.clone(rows);
  }

  async listBreakdownDetails(filter: ProductionFilter): Promise<BreakdownLogDetail[]> {
    const rows = await this.listProduction(filter);
    const groups = new Map<string, ProductionRecord[]>();
    for (const row of rows) {
      const key = `${row.machineCode}|${row.shiftId}|${row.jobNumber}`;
      const group = groups.get(key) ?? [];
      group.push(row);
      groups.set(key, group);
    }
    return [...groups.entries()].map(([key, records]) => {
      const [machineCode, shiftId, jobNumber] = key.split('|');
      const timeline = Array.from({ length: 16 }, (_, slot) =>
        records.find((record) => record.slotIndex === slot)?.statusCode || '·',
      ).join('');
      const encoded = encodeBreakdownCauseMap(records);
      return {
        machineCode,
        shiftId,
        jobNumber,
        timeline,
        slots: decodeBreakdownCauseMap(encoded, '', timeline),
      };
    });
  }

  async listProductionCounters(filter: ProductionFilter): Promise<ProductionCounterRecord[]> {
    const rows = await this.listProduction(filter);
    const byTuple = new Map<string, ProductionRecord>();
    // One per tuple, as SharePoint keeps one header row per tuple: the
    // canonical slot when there is one, else whichever slot the tuple has —
    // an order that started mid-shift has no slot 0 here.
    for (const r of rows) {
      const key = `${r.machineCode}|${r.shiftId}|${r.jobNumber}`;
      const held = byTuple.get(key);
      if (!held || (r.slotIndex === 0 && held.slotIndex !== 0)) byTuple.set(key, r);
    }
    const timelines = new Map<string, string[]>();
    for (const r of rows) {
      const key = `${r.machineCode}|${r.shiftId}|${r.jobNumber}`;
      const tl = timelines.get(key) ?? Array.from({ length: 16 }, () => '·');
      if (r.statusCode && r.slotIndex >= 0 && r.slotIndex < 16) tl[r.slotIndex] = r.statusCode;
      timelines.set(key, tl);
    }
    return [...byTuple.entries()].map(([key, r]) => ({
      machineCode: r.machineCode,
      shiftId: r.shiftId,
      jobNumber: r.jobNumber,
      partNumber: r.partNumber,
      countStart: r.countStart,
      countEnd: r.countEnd,
      cavities: r.cavities,
      timeline: timelines.get(key)?.join(''),
    }));
  }

  /** Reject Pareto derived from the in-memory records' per-code reject
   *  maps — the mock stand-in for PMD_Rejects. Label resolves from the
   *  seeded RejectCategories (code → description). */
  async listRejectPareto(filter: ParetoFilter): Promise<ParetoSlice[]> {
    const labelByCode = new Map(this.rejectCategories.map((c) => [c.code, c.label]));
    const qty = new Map<string, number>();
    const statusQty = new Map<
      string,
      Partial<Record<StatusCode | 'Unknown', number>>
    >();
    for (const r of this.inWindow(filter)) {
      let obj: Record<string, number> = {};
      try {
        obj = r.rejects ? (JSON.parse(r.rejects) as Record<string, number>) : {};
      } catch {
        obj = {};
      }
      for (const [code, v] of Object.entries(obj)) {
        const n = Number(v) || 0;
        if (n <= 0) continue;
        qty.set(code, (qty.get(code) ?? 0) + n);
        const status: StatusCode | 'Unknown' = r.statusCode || 'Unknown';
        const statuses = statusQty.get(code) ?? {};
        statuses[status] = (statuses[status] ?? 0) + n;
        statusQty.set(code, statuses);
      }
    }
    return paretoSlices(
      qty,
      (code) => labelByCode.get(code) ?? code,
      (code) => statusQty.get(code),
    );
  }

  /** The memory stand-in for PMD_Rejects rows: each slot's rejects JSON,
   *  one entry per code, with the slot's status. */
  async listRejectEvents(filter: ParetoFilter): Promise<RejectEvent[]> {
    const out: RejectEvent[] = [];
    for (const r of this.inWindow(filter)) {
      let obj: Record<string, number> = {};
      try {
        obj = r.rejects ? (JSON.parse(r.rejects) as Record<string, number>) : {};
      } catch {
        obj = {};
      }
      const shift = r.shiftId.slice(11);
      for (const [code, v] of Object.entries(obj)) {
        const qty = Number(v) || 0;
        if (qty <= 0) continue;
        out.push({
          machineCode: r.machineCode,
          day: r.shiftId.slice(0, 10),
          shift: shift === 'Day' || shift === 'Afternoon' || shift === 'Night' ? shift : '',
          jobNumber: r.jobNumber,
          code: code.toUpperCase(),
          qty,
          status: r.statusCode || 'Unknown',
        });
      }
    }
    return out;
  }

  /** The memory stand-in for PMD_BreakDownlog rows: each B slot with a
   *  bdIssue is half an hour of that code. */
  async listDowntimeEvents(filter: ParetoFilter): Promise<DowntimeEvent[]> {
    return this.inWindow(filter)
      .filter((r) => r.statusCode === 'B' && r.bdIssue)
      .map((r) => ({ machineCode: r.machineCode, day: r.shiftId.slice(0, 10), jobNumber: r.jobNumber, code: r.bdIssue!, hours: 0.5 }));
  }

  /** Downtime Pareto derived from B-status slots' bdIssue — the mock
   *  stand-in for PMD_BreakDownlog (BDCode + breakdown hours). Each B
   *  slot is 0.5 h. */
  async listDowntimePareto(filter: ParetoFilter): Promise<ParetoSlice[]> {
    const hrs = new Map<string, number>();
    for (const r of this.inWindow(filter)) {
      if (r.statusCode !== 'B' || !r.bdIssue) continue;
      hrs.set(r.bdIssue, (hrs.get(r.bdIssue) ?? 0) + 0.5);
    }
    return paretoSlices(hrs, (code) => bdLabelFor(code) || code);
  }

  /** Records inside a Pareto date window (+ optional machine). */
  private inWindow(filter: ParetoFilter): ProductionRecord[] {
    return this.production.filter((r) => {
      if (filter.machineCode && r.machineCode !== filter.machineCode) return false;
      const day = r.shiftId.slice(0, 10);
      return day >= filter.from && day <= filter.to;
    });
  }

  // Last-write-wins (§5.6): match on composite key, no version check.
  async appendImpwHandover(machineCode: string, shiftId: string, ticket: string): Promise<void> {
    const rows = this.production.filter((r) => r.machineCode === machineCode && r.shiftId === shiftId && r.locked && r.slotIndex === 0);
    if (!rows.length || !ticket.trim()) throw new Error('Missing signed-off row or ticket number');
    for (const row of rows) row.handoverNote = appendHandoverLine(row.handoverNote, 'method', `IMPW: ${ticket.trim()}`);
  }

  async upsertProductionRecord(record: ProductionRecord): Promise<ProductionRecord> {
    const now = new Date().toISOString();
    const idx =
      record.id > 0
        ? this.production.findIndex((r) => r.id === record.id)
        : this.production.findIndex(
            (r) =>
              r.machineCode === record.machineCode &&
              r.shiftId === record.shiftId &&
              r.jobNumber === record.jobNumber &&
              r.slotIndex === record.slotIndex,
          );
    if (idx >= 0) {
      const merged = MemoryDataLayer.clone({
        ...record,
        id: this.production[idx].id,
        createdAt: this.production[idx].createdAt,
        updatedAt: now,
      });
      this.production[idx] = merged;
      return MemoryDataLayer.clone(merged);
    }
    const created = MemoryDataLayer.clone({
      ...record,
      id: this.nextProdId++,
      createdAt: now,
      updatedAt: now,
    });
    this.production.push(created);
    return MemoryDataLayer.clone(created);
  }

  /** Contract parity with the SharePoint backend: forget a tuple's
   *  UNSIGNED rows (a browse the worker never confirmed). Signed-off
   *  rows are the permanent record and are never discarded. */
  async discardUnconfirmedTuple(
    machineCode: string,
    shiftId: string,
    jobNumber: string,
  ): Promise<void> {
    this.production = this.production.filter(
      (r) =>
        r.locked ||
        r.machineCode !== machineCode ||
        r.shiftId !== shiftId ||
        r.jobNumber !== jobNumber,
    );
  }

  async lockShift(
    machineCode: string,
    shiftId: string,
    supervisor: string,
    operator: string,
    jobNumber?: string,
    /** Accepted for interface parity with the SharePoint DAL; the memory
     *  DAL doesn't persist a JobLeft column. */
    _jobLeft?: number | null,
  ): Promise<void> {
    const now = new Date().toISOString();
    // Per-job sign-off: other orders on the same shift stay editable
    // (matches the SharePoint DAL — see its lockShift for rationale).
    const rows = this.production.filter(
      (r) =>
        r.machineCode === machineCode &&
        r.shiftId === shiftId &&
        (!jobNumber || r.jobNumber === jobNumber),
    );
    if (rows.length === 0) {
      this.production.push({
        id: this.nextProdId++,
        machineCode,
        shiftId,
        jobNumber: jobNumber ?? '',
        partNumber: '',
        slotIndex: 0,
        statusCode: '',
        countStart: null,
        countEnd: null,
        rejectCount: 0,
        rejects: '{}',
        purgeKg: null,
        operator,
        supervisor,
        bdIssue: '',
        mangoTicket: '',
        handoverNote: '',
        qcBy: '',
        locked: true,
        reopened: false,
        lockedBy: supervisor,
        lockedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      return;
    }
    /*
     * The shift's Schedule % frozen onto its canonical rows, as the SharePoint
     * DAL writes it to PMD_Production.VSPLAN. Computed over the WHOLE
     * machine-shift, not just the tuple being signed: adherence is a question
     * about the shift's plan, and per-job sign-off only decides when it is
     * answered. Null when nothing on the shift was scheduled at all.
     */
    const shiftRows = this.production.filter(
      (r) => r.machineCode === machineCode && r.shiftId === shiftId,
    );
    const planCtx = { dieOf: dieLookup(this.dieColors) };
    const pressRows = this.production.filter((r) => r.machineCode === machineCode);
    // The plan of record (PMD_ShiftPlan), kept now if nobody kept it while
    // the shift ran — the SharePoint DAL's rule.
    await this.keepShiftPlans(shiftId);
    const kept = this.shiftPlans.find((p) => p.shiftId === shiftId && p.machineCode === machineCode);
    const vsPlan = kept
      ? keptPlanSnapshot(kept, shiftRows).pct
      : scheduleAdherenceForShift(
          pressRows,
          this.planning,
          machineCode,
          shiftId,
          new Date(),
          planCtx,
        ).pct;
    // ScheduleAttain / SchedulePlan, by the SharePoint DAL's rule: signed
    // output only, and the first plan kept once Planning.csv has dropped the
    // shift.
    const signing = new Set(rows);
    const snap = kept
      ? keptPlanSnapshot(kept, shiftRows.filter((r) => signing.has(r) || r.locked))
      : scheduleSnapshotForShift(
          pressRows.filter((r) => r.shiftId !== shiftId || signing.has(r) || r.locked),
          this.planning,
          machineCode,
          shiftId,
          new Date(),
          planCtx,
        );
    const schedule = snapshotToSave(snap, savedScheduleSnapshot(shiftRows));

    for (const r of rows) {
      r.locked = true;
      r.reopened = false;
      r.lockedBy = supervisor;
      r.lockedAt = now;
      r.supervisor = supervisor;
      if (operator) r.operator = operator;
      if (r.slotIndex === 0 && vsPlan != null) r.vsPlan = vsPlan;
      if (r.slotIndex === 0 && schedule) {
        r.schedulePlan = schedule.plan;
        if (schedule.pct == null) delete r.scheduleAttain;
        else r.scheduleAttain = schedule.pct;
      }
      r.updatedAt = now;
      this.unlockedTuples.delete(`${r.machineCode}|${r.shiftId}|${r.jobNumber}`);
    }
  }

  async unlockShift(
    machineCode: string,
    shiftId: string,
    jobNumber?: string,
  ): Promise<void> {
    const now = new Date().toISOString();
    for (const r of this.production) {
      if (r.machineCode !== machineCode || r.shiftId !== shiftId) continue;
      if (jobNumber && r.jobNumber !== jobNumber) continue;
      r.locked = false;
      r.reopened = true;
      r.lockedBy = '';
      r.lockedAt = '';
      r.updatedAt = now;
      this.unlockedTuples.add(`${r.machineCode}|${r.shiftId}|${r.jobNumber}`);
    }
  }

  private audit: AuditEntry[] = [];

  async addAudit(entry: AuditEntry): Promise<void> {
    this.audit.push(structuredClone(entry));
  }

  async listAudit(filter: { from: string; to: string }): Promise<AuditEntry[]> {
    return this.audit.filter((e) => e.at >= filter.from && e.at <= filter.to).map((e) => structuredClone(e));
  }

  isUnlockedTuple(machineCode: string, shiftId: string, jobNumber: string): boolean {
    return this.unlockedTuples.has(`${machineCode}|${shiftId}|${jobNumber}`);
  }

  async attachProductionPhoto(
    machineCode: string,
    shiftId: string,
    jobNumber: string,
    fileName: string,
    data: Blob,
  ): Promise<boolean> {
    // Same contract as SharePoint: attachments hang off the SIGNED header
    // row, so an unsigned tuple reports false and the caller keeps the
    // photo queued until lockShift.
    const signed = this.production.some(
      (r) =>
        r.machineCode === machineCode &&
        r.shiftId === shiftId &&
        r.jobNumber === jobNumber &&
        r.locked,
    );
    if (!signed) return false;
    const key = `${machineCode}|${shiftId}|${jobNumber}`;
    const list = this.photos.get(key) ?? [];
    if (!list.some((p) => p.name === fileName)) {
      list.push({ name: fileName, url: URL.createObjectURL(data) });
    }
    this.photos.set(key, list);
    return true;
  }

  async listProductionPhotos(
    machineCode: string,
    shiftId: string,
    jobNumber: string,
  ): Promise<Array<{ name: string; url: string }>> {
    return [...(this.photos.get(`${machineCode}|${shiftId}|${jobNumber}`) ?? [])];
  }

  async whoAmI(): Promise<UserContext> {
    // Mock identity. Real backends resolve this from the host platform (§2.4).
    return { name: 'Christopher King', role: 'supervisor' };
  }
}

/** Value-descending ParetoSlice[] from a code→value tally. */
function paretoSlices(
  tally: Map<string, number>,
  labelFor: (code: string) => string,
  byStatusFor?: (
    code: string,
  ) => Partial<Record<StatusCode | 'Unknown', number>> | undefined,
): ParetoSlice[] {
  return Array.from(tally.entries())
    .map(([code, value]) => {
      const slice: ParetoSlice = { code, label: labelFor(code), value: +value.toFixed(2) };
      const byStatus = byStatusFor?.(code);
      if (byStatus) slice.byStatus = byStatus;
      return slice;
    })
    .sort((a, b) => b.value - a.value);
}

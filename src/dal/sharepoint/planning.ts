// SharePoint data layer — what is to be made: the Epicor extract and the
// orders a supervisor added by hand.
import { LISTS } from './schema';
import type { PlanningFilter, PlanningOrder } from '../../types';
import { str, getId, num, isoDate, sharePointDateTimeIso } from './values';
import { parsePlanning1PmdCsv, parsePlanningCsv } from './csv';
import { mergeManualOrders } from '../../core/planning';
import { SharePointMaintenance } from './maintenance';

export class SharePointPlanning extends SharePointMaintenance {
  /**
   * Short-TTL `jobNumber → partNumber` map used by pushLiveSnapshot to
   * stamp PartNum onto every PMD_LiveStatus mirror. Without the cache,
   * every 60 s poll tick re-downloaded the full Planning CSV from SP
   * (cache-busted with `_t`) just to fill this one Map — on flaky iPad
   * Wi-Fi the recurring multi-second fetch piled up onto the next tick
   * and froze the page. Planning changes slowly (15-min Epicor sync),
   * so a 5-minute TTL is plenty fresh for the live mirror. User-facing
   * Planning reads still go through listPlanning() directly and stay
   * cache-bust-fresh.
   */
  protected partNumByJobCache: { value: Map<string, string>; expires: number } | null = null;

  protected static readonly PART_NUM_CACHE_TTL_MS = 5 * 60_000;

  async listPlanning(_filter: PlanningFilter): Promise<PlanningOrder[]> {
    // ERP orders + supervisor-added manual orders, ERP winning on a job
    // number collision (once Epicor picks the job up, its row takes over) —
    // and then that order is open to every press for 48 h (anyPressAt).
    const [erp, manual] = await Promise.all([
      this.listErpPlanning(),
      this.listManualOrders(),
    ]);
    // A manual row naming an ERP job opens that order to every press.
    return mergeManualOrders(erp, manual);
  }

  protected async listErpPlanning(): Promise<PlanningOrder[]> {
    // Two sources, picked by config:
    //  1. CSV file in a doc library (PREFERRED) — written by PowerShell on
    //     the shop-floor PC and uploaded via OneDrive sync. No SP write
    //     credentials needed anywhere; the script just touches the local
    //     synced folder. App reads via SP file REST.
    //  2. PMD_Planning list (legacy) — kept for tenants that haven't moved
    //     to the CSV pipeline yet.
    if (this.planningCsvPath) {
      return this.loadPlanningCsv(this.planningCsvPath);
    }
    const F = this.F.planning;
    const rows = await this.getAllItems(LISTS.planning, '');
    return rows.map((r) => {
      const start = isoDate(r[F.startDateTime]);
      const due = isoDate(r[F.dueDate]);
      const dur = num(r[F.duration]) || 0;
      const end = dur > 0 ? new Date(new Date(start).getTime() + dur * 3600_000).toISOString() : due;
      return {
        id: getId(r),
        jobNumber: str(r[F.jobNum]),
        machineCode: '',
        originalMachine: '',
        partNumber: str(r[F.partNum]),
        partDescription: str(r[F.partDesc]),
        plannedStart: start,
        plannedEnd: end,
        // Order Qty = total ProdQty; fall back to the remaining qty so the
        // field is never blank on a tenant that hasn't surfaced ProdQty yet.
        orderQty: num(r[F.prodQty]) || num(r[F.remaining]) || 0,
        jobRequired: num(r[F.remaining]) || 0,
        qtyPerHr: num(r[F.qtyHour]) || 0,
        duration: dur,
        released: true,
        isDieChange: false,
        manuallyAdded: false,
        source: 'ERP',
      };
    });
  }

  /** Planning1.csv's PMD orders, read at most every 5 minutes. */
  protected planning1Read: { at: number; value: Promise<PlanningOrder[]> } | null = null;

  async listPlanning1PmdOrders(): Promise<PlanningOrder[]> {
    if (!this.planning1CsvPath) return [];
    const fresh = this.planning1Read && Date.now() - this.planning1Read.at < SharePointPlanning.PART_NUM_CACHE_TTL_MS;
    if (!fresh) {
      const value = this.fetchSiteFile(this.planning1FilePath(), 'Planning1 CSV').then(parsePlanning1PmdCsv);
      this.planning1Read = { at: Date.now(), value };
      value.catch(() => {
        if (this.planning1Read?.value === value) this.planning1Read = null;
      });
    }
    return this.planning1Read!.value;
  }

  /**
   * Planning1.csv's path as a server-relative one. The board gives it
   * site-relative ("/Shared Documents/Planning1.csv"); a path that already
   * names a site, or a full URL, stands as it is.
   */
  protected planning1FilePath(): string {
    const p = (this.planning1CsvPath ?? '').trim();
    if (/^https?:\/\//i.test(p) || /^\/?(sites|teams)\//i.test(p)) return p;
    let root = '';
    try {
      root = new URL(this.siteUrl).pathname.replace(/\/$/, '');
    } catch {
      /* no site URL: the path as given */
    }
    return `${root}/${p.replace(/^\//, '')}`;
  }

  protected async loadPlanningCsv(rawPath: string): Promise<PlanningOrder[]> {
    return parsePlanningCsv(await this.fetchSiteFile(rawPath, 'Planning CSV'));
  }

  // ---- manual orders (PMD_ManualOrders) --------------------------------

  /** Set true once the list is known to exist so the ensure probe runs
   *  at most once per page load (same pattern as PMD_DieMaintenance). */
  protected manualOrdersEnsured = false;

  protected static manualPlanningOrder(o: {
    id: number;
    jobNumber: string;
    partNumber: string;
    partDescription: string;
    orderQty: number;
    createdAt: string;
    qtyPerHr?: number;
  }): PlanningOrder {
    return {
      id: o.id,
      jobNumber: o.jobNumber,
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
      createdAt: o.createdAt,
    };
  }

  /** Supervisor-added orders as PlanningOrder rows; [] when the list
   *  hasn't been created yet (nothing manual to merge). */
  protected async listManualOrders(): Promise<PlanningOrder[]> {
    try {
      const rows = await this.getAllItems<Record<string, unknown>>(LISTS.manualOrders);
      this.manualOrdersEnsured = true;
      return rows
        .map((r) =>
          SharePointPlanning.manualPlanningOrder({
            id: getId(r),
            jobNumber: str(r['Title']).trim(),
            partNumber: str(r['PartNumber']).trim(),
            partDescription: str(r['PartDescription']).trim(),
            orderQty: num(r['OrderQty']) || 0,
            createdAt: sharePointDateTimeIso(r['Created']),
            // Hours per piece, from Planning1.csv; absent on older rows.
            qtyPerHr: num(r['ProdStandard']) || 0,
          }),
        )
        .filter((o) => o.jobNumber);
    } catch {
      return []; // no list yet — created on the first add
    }
  }

  protected async ensureManualOrdersList(): Promise<void> {
    if (this.manualOrdersEnsured) return;
    try {
      await this.getJson(`${this.listUrl(LISTS.manualOrders)}?$select=Title`);
      this.manualOrdersEnsured = true;
      return;
    } catch {
      /* not there — create it */
    }
    await this.post(`${this.siteUrl}/_api/web/lists`, {
      __metadata: { type: 'SP.List' },
      Title: LISTS.manualOrders,
      BaseTemplate: 100, // generic list
      Description:
        'Orders added by a supervisor on the PMD Operator Sheet when a job is missing from the Epicor planning extract. Title holds the JobNumber.',
    });
    const fieldsUrl = `${this.listUrl(LISTS.manualOrders)}/fields`;
    for (const title of ['PartNumber', 'PartDescription']) {
      await this.post(fieldsUrl, {
        __metadata: { type: 'SP.Field' },
        Title: title,
        FieldTypeKind: 2, // single-line text
      });
    }
    for (const title of ['OrderQty', 'ProdStandard']) {
      await this.post(fieldsUrl, {
        __metadata: { type: 'SP.Field' },
        Title: title,
        FieldTypeKind: 9, // number
      });
    }
    this.manualStdColumn = true;
    console.info('[pmd] PMD_ManualOrders list created (auto-provisioned)');
    this.manualOrdersEnsured = true;
  }

  /** Whether PMD_ManualOrders has its ProdStandard column: null until asked. */
  protected manualStdColumn: boolean | null = null;

  /**
   * Make sure PMD_ManualOrders has ProdStandard (hours per piece). Lists
   * made before it existed lack it; it is added on the first order that has
   * a rate. Adding a column needs Manage Lists: without it the order is
   * still added, without its rate, and the console says so.
   */
  protected async ensureManualStdColumn(): Promise<boolean> {
    if (this.manualStdColumn !== null) return this.manualStdColumn;
    const fieldsUrl = `${this.listUrl(LISTS.manualOrders)}/fields`;
    try {
      await this.getJson(`${fieldsUrl}/getbyinternalnameortitle('ProdStandard')`);
      this.manualStdColumn = true;
    } catch {
      try {
        await this.post(fieldsUrl, { __metadata: { type: 'SP.Field' }, Title: 'ProdStandard', FieldTypeKind: 9 });
        this.manualStdColumn = true;
        console.info('[pmd] PMD_ManualOrders: ProdStandard column added');
      } catch (e) {
        this.manualStdColumn = false;
        console.warn('[pmd] PMD_ManualOrders has no ProdStandard column and it could not be added — orders are kept without their rate:', e);
      }
    }
    return this.manualStdColumn;
  }

  async createManualOrder(o: {
    jobNumber: string;
    partNumber: string;
    partDescription: string;
    orderQty: number;
    qtyPerHr?: number;
  }): Promise<PlanningOrder> {
    await this.ensureManualOrdersList();
    const rate = o.qtyPerHr && o.qtyPerHr > 0 && (await this.ensureManualStdColumn()) ? o.qtyPerHr : 0;
    const res = await this.post(`${this.listUrl(LISTS.manualOrders)}/items`, {
      __metadata: { type: await this.itemType(LISTS.manualOrders) },
      Title: o.jobNumber,
      PartNumber: o.partNumber,
      PartDescription: o.partDescription,
      OrderQty: o.orderQty,
      ...(rate > 0 ? { ProdStandard: rate } : {}),
    });
    const j = (await res.json()) as { d?: { ID?: number; Id?: number; Created?: string } };
    return SharePointPlanning.manualPlanningOrder({
      id: j.d?.ID ?? j.d?.Id ?? 0,
      createdAt: sharePointDateTimeIso(j.d?.Created) || new Date().toISOString(),
      ...o,
      qtyPerHr: rate,
    });
  }

  /**
   * 5-minute-TTL cache for the snapshot push's PartNum lookup. See
   * partNumByJobCache field comment for why this exists.
   */
  protected async getPartNumByJob(): Promise<Map<string, string>> {
    const c = this.partNumByJobCache;
    if (c && c.expires > Date.now()) return c.value;
    const planning = await this.listPlanning({}).catch(() => [] as PlanningOrder[]);
    const m = new Map<string, string>();
    for (const o of planning) m.set(o.jobNumber, o.partNumber);
    this.partNumByJobCache = { value: m, expires: Date.now() + SharePointPlanning.PART_NUM_CACHE_TTL_MS };
    return m;
  }
}

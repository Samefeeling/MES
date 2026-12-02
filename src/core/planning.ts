import type { PlanningOrder } from '../types';

// Auto die-change generation between consecutive same-machine orders
// with different part numbers (§5.3). Used by the memory DAL's seed so
// the demo data carries realistic DC pseudo-orders; the live planning
// pipeline (Epicor BAQ → Planning.csv → loadPlanningCsv) provides its
// own die-change rows.

const DC_MIN_HOURS = 0.5; // §5.3 — DC orders have a fixed minimum 0.5h duration

/**
 * Whether two job numbers name the same order: equal, or one is the bare
 * number of the other — "508308" typed for Epicor's "SFM508308". Only a
 * letter prefix is allowed to differ, and only when one side has none, so
 * "SFM508308" and "SFQ508308" stay two orders.
 */
export function sameOrderNumber(a: string, b: string): boolean {
  const x = a.trim().toUpperCase();
  const y = b.trim().toUpperCase();
  if (!x || !y) return false;
  if (x === y) return true;
  const bare = (n: string, full: string): boolean => /^\d+$/.test(n) && full.length > n.length && full.endsWith(n) && /^[A-Z]+$/.test(full.slice(0, -n.length));
  return bare(x, y) || bare(y, x);
}

/**
 * Chronological order for the operator Job# dropdown: earliest planned start
 * (JobHead_StartDate + StartHour, already merged into plannedStart by the
 * planning-CSV parser) first. Orders with no / unparseable start sort last,
 * with the job number as a stable tie-break.
 */
export function compareOrdersByStart(a: PlanningOrder, b: PlanningOrder): number {
  const ta = Date.parse(a.plannedStart);
  const tb = Date.parse(b.plannedStart);
  const va = isNaN(ta) ? Infinity : ta;
  const vb = isNaN(tb) ? Infinity : tb;
  if (va !== vb) return va - vb;
  return a.jobNumber.localeCompare(b.jobNumber);
}

/**
 * Planning.csv's orders and the supervisor's PMD_ManualOrders rows, as one
 * list. A manual row for a job Planning.csv does not hold is an order of its
 * own, on no press. A manual row for a job it does hold opens that order to
 * every press (`anyPressAt`, the newest such row's time): the ERP row keeps
 * its facts, and nothing is listed twice.
 */
export function mergeManualOrders(erp: readonly PlanningOrder[], manual: readonly PlanningOrder[]): PlanningOrder[] {
  if (manual.length === 0) return [...erp];
  const key = (o: PlanningOrder): string => o.jobNumber.trim().toUpperCase();
  const opened = new Map<string, string>();
  const known = new Set(erp.map(key));
  for (const m of manual) {
    if (!known.has(key(m)) || !m.createdAt) continue;
    if ((opened.get(key(m)) ?? '') < m.createdAt) opened.set(key(m), m.createdAt);
  }
  return [
    ...erp.map((o) => (opened.has(key(o)) ? { ...o, anyPressAt: opened.get(key(o)) } : o)),
    ...manual.filter((m) => !known.has(key(m))),
  ];
}

/**
 * Insert Auto-DC pseudo-orders between consecutive same-machine orders whose
 * PartNumber differs (§5.3). Input order is preserved by PlannedStart.
 */
export function generateDieChanges(orders: PlanningOrder[]): PlanningOrder[] {
  const byMachine = new Map<string, PlanningOrder[]>();
  for (const o of orders) {
    if (o.isDieChange) continue;
    if (!byMachine.has(o.machineCode)) byMachine.set(o.machineCode, []);
    byMachine.get(o.machineCode)!.push(o);
  }
  const result: PlanningOrder[] = [...orders];
  let syntheticId = -1;
  for (const list of byMachine.values()) {
    list.sort(
      (a, b) => new Date(a.plannedStart).getTime() - new Date(b.plannedStart).getTime(),
    );
    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1];
      const next = list[i];
      if (prev.partNumber === next.partNumber) continue;
      result.push({
        id: syntheticId--,
        jobNumber: `DC_${prev.jobNumber}_${next.jobNumber}`,
        machineCode: next.machineCode,
        originalMachine: next.machineCode,
        partNumber: '',
        partDescription: `Die change ${prev.partNumber} → ${next.partNumber}`,
        plannedStart: prev.plannedEnd,
        plannedEnd: new Date(
          new Date(prev.plannedEnd).getTime() + DC_MIN_HOURS * 3600_000,
        ).toISOString(),
        orderQty: 0,
        jobRequired: 0,
        qtyPerHr: 0,
        duration: DC_MIN_HOURS,
        released: next.released,
        isDieChange: true,
        manuallyAdded: false,
        source: 'Auto-DC',
      });
    }
  }
  return result;
}

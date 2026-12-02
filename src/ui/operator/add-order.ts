// Operator sheet — adding an order to this press that its plan does not give it.
import { isSupervisor } from '../supervisor-auth';
import { dalRef, S, saveView } from './state';
import { escapeHtml, openModal, closeModal } from '../modal';
import { toast } from '../toast';
import { reload } from './data';
import { compareOrdersByStart } from '../../core/planning';
import { normaliseMachineCode, planningOrderMatchesMachine } from '../../core/schedule';
import { manualOrderDropdownVisible, openedToAnyPress } from './sheet';
import type { PlanningOrder } from '../../types';

// ---------------------------------------------------------------------
// Supervisor-only. Every PMD order Epicor has, from two exports:
//
// 1. Planning.csv — the press plan. The floor moves jobs between presses
//    (550T → 850T) before the plan catches up; the Job# dropdown only lists
//    the press's own orders, so the supervisor picks it here. That writes a
//    PMD_ManualOrders row naming the job, which opens the ERP order to every
//    press for 48 hours (mergeManualOrders) — with Epicor's part, quantity
//    and rate.
// 2. Planning1.csv — the Assembly board's export of every open order. Its
//    PMD rows include orders Epicor has not put on a press yet: an order
//    due 24/12 the floor runs on 2/12 is there and not in Planning.csv.
//    Picking one writes a PMD_ManualOrders row with Planning1.csv's job,
//    part, description, quantity and rate (JobOper_ProdStandard, hours per
//    piece — ProdStandard on the row): selectable on every press for 48
//    hours, until Planning.csv carries it and its ERP row takes over.
//
// Nothing is typed by hand: an order is picked from an Epicor export, so a
// sheet never names a job Epicor does not have ("508308" for SFM508308).

/** Most rows the list draws at once; the search narrows it. */
const LIST_MAX = 150;

const dayOf = (iso: string): string => {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  const d = new Date(t);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const jobKey = (job: string): string => job.trim().toUpperCase();

/** An order the list offers, and where it came from. */
interface Offer {
  order: PlanningOrder;
  /** Only in Planning1.csv: not on any press plan yet. */
  planning1Only: boolean;
}

/** Planning1.csv's PMD orders, once read: null while reading, an Error when the read failed. */
let planning1: PlanningOrder[] | Error | null = null;

/** Planning.csv's orders, every press, then Planning1.csv's PMD orders the plan does not hold. */
function offers(): Offer[] {
  const plan = S!.planning.filter((o) => o.source === 'ERP' && !o.manuallyAdded && !o.isDieChange);
  // Planning.csv's own jobs are listed from it; Planning1.csv adds the rest.
  const known = new Set(plan.map((o) => jobKey(o.jobNumber)));
  const extra = Array.isArray(planning1) ? planning1.filter((o) => !known.has(jobKey(o.jobNumber))) : [];
  return [
    ...plan.map((order) => ({ order, planning1Only: false })),
    ...extra.map((order) => ({ order, planning1Only: true })),
  ].sort((a, b) => compareOrdersByStart(a.order, b.order));
}

const onThisPress = (o: PlanningOrder): boolean => planningOrderMatchesMachine(o, S!.mc);

function statusLine(): string {
  if (planning1 === null) return '<div class="ao-empty">Reading Planning1.csv…</div>';
  if (planning1 instanceof Error)
    return `<div class="ao-empty ao-warn">Planning1.csv could not be read (${escapeHtml(planning1.message)}) — Planning.csv's orders only.</div>`;
  return '';
}

function listRows(query: string): string {
  const q = query.trim().toUpperCase();
  const all = offers().filter(
    ({ order: o }) =>
      !q ||
      [o.jobNumber, o.partNumber, o.partDescription, o.machineCode].some((v) => (v ?? '').toUpperCase().includes(q)),
  );
  if (!all.length) {
    return (
      statusLine() +
      `<div class="ao-empty">${
        q
          ? 'No PMD order in Planning.csv or Planning1.csv matches. An order Epicor has not exported yet appears with the next export.'
          : 'Planning.csv holds no orders.'
      }</div>`
    );
  }
  const rows = all
    .slice(0, LIST_MAX)
    .map(({ order: o, planning1Only }) => {
      const here = !planning1Only && onThisPress(o);
      const open = !planning1Only && openedToAnyPress(o);
      const tag = planning1Only
        ? '<span class="ao-tag ao-tag-p1" title="In Planning1.csv, not on any press in Planning.csv yet">Planning1 only</span>'
        : here
          ? '<span class="ao-tag">this press</span>'
          : open
            ? '<span class="ao-tag">every press</span>'
            : '';
      const title = here || open
        ? `Select ${o.jobNumber} on ${S!.mc}`
        : planning1Only
          ? `Run ${o.jobNumber} on ${S!.mc}: from Planning1.csv, selectable on every press for 48 hours`
          : `Run ${o.jobNumber} on ${S!.mc}: open it to every press for 48 hours`;
      return `<button type="button" class="ao-row${here ? ' is-here' : ''}" data-ao-pick="${escapeHtml(o.jobNumber)}" title="${escapeHtml(title)}">
        <b>${escapeHtml(o.jobNumber)}</b>
        <span class="ao-press">${escapeHtml(planning1Only ? normaliseMachineCode(o.machineCode) || 'PMD' : normaliseMachineCode(o.machineCode) || '—')}</span>
        <span class="ao-part">${escapeHtml(o.partNumber)}</span>
        <span class="ao-desc">${escapeHtml(o.partDescription)}</span>
        <span class="ao-qty">${o.orderQty ? o.orderQty.toLocaleString('en-AU') : '—'}</span>
        <span class="ao-rate" title="Standard rate, pieces an hour">${o.qtyPerHr > 0 ? `${Math.round(1 / o.qtyPerHr)}/h` : '—'}</span>
        <span class="ao-start">${dayOf(o.plannedStart)}</span>
        ${tag}
      </button>`;
    })
    .join('');
  return statusLine() + rows + (all.length > LIST_MAX ? `<div class="ao-empty">${all.length - LIST_MAX} more — search to narrow.</div>` : '');
}

/** Select `offer` on this press, first opening it to every press when no plan puts it here. */
async function pick({ order, planning1Only }: Offer): Promise<void> {
  // Picked before and still in the Job# list (its 48 hours): just select it.
  const listed = S!.planning.find(
    (o) => o.source === 'Manual' && jobKey(o.jobNumber) === jobKey(order.jobNumber) && manualOrderDropdownVisible(o),
  );
  if (planning1Only && !listed) {
    const created = await dalRef.createManualOrder!({
      jobNumber: order.jobNumber,
      partNumber: order.partNumber,
      partDescription: order.partDescription,
      orderQty: order.orderQty,
      // Planning1.csv's JobOper_ProdStandard, hours per piece.
      qtyPerHr: order.qtyPerHr,
    });
    S!.planning.push(created);
    toast(`${order.jobNumber} (from Planning1.csv) is selectable on every press for 48 hours`, 'ok');
  } else if (!planning1Only && !onThisPress(order) && !openedToAnyPress(order)) {
    const created = await dalRef.createManualOrder!({
      jobNumber: order.jobNumber,
      partNumber: order.partNumber,
      partDescription: order.partDescription,
      orderQty: order.orderQty,
    });
    order.anyPressAt = created.anyPressAt ?? created.createdAt ?? new Date().toISOString();
    toast(`${order.jobNumber} (planned on ${order.machineCode || 'no press'}) is open on every press for 48 hours`, 'ok');
  }
  S!.selJob = order.jobNumber;
  saveView();
  closeModal();
  void reload();
}

export function openAddOrderModal(): void {
  if (!isSupervisor() || !dalRef.createManualOrder) return;
  const mc = openModal(`<div class="bd-modal add-ord-modal">
    <h2 class="bd-title">➕ Add order to ${escapeHtml(S!.mc)}</h2>
    <p class="bd-sub">Every PMD order Epicor has: Planning.csv's press plan, and Planning1.csv's PMD orders not on a press yet (an order run ahead of its date). Pick one, and it is selectable on every press for 48 hours, with Epicor's part, quantity and rate.</p>
    <input type="search" class="ao-search" data-ao-search placeholder="Search job, part, description or press" autocomplete="off">
    <div class="ao-list" data-ao-list></div>
    <div class="bd-actions">
      <button class="btn-ghost-big" data-ao-cancel>Close</button>
    </div>
  </div>`);
  const list = mc.querySelector<HTMLElement>('[data-ao-list]')!;
  const search = mc.querySelector<HTMLInputElement>('[data-ao-search]')!;
  const draw = (): void => {
    list.innerHTML = listRows(search.value);
  };
  // Planning1.csv is read every time the list opens (the DAL keeps it 5
  // minutes); Planning.csv's orders show while it loads.
  if (!Array.isArray(planning1)) planning1 = null;
  draw();
  if (dalRef.listPlanning1PmdOrders) {
    dalRef
      .listPlanning1PmdOrders()
      .then((rows) => {
        planning1 = rows;
      })
      .catch((e) => {
        console.warn('[pmd] Planning1.csv read failed:', e);
        planning1 = e instanceof Error ? e : new Error(String(e));
      })
      .finally(() => {
        if (list.isConnected) draw();
      });
  } else planning1 = [];
  let busy = false;
  list.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-ao-pick]');
    if (!b || busy) return;
    const offer = offers().find(({ order }) => order.jobNumber === b.dataset.aoPick);
    if (!offer) return;
    busy = true;
    list.classList.add('is-busy');
    pick(offer).catch((err) => {
      console.error('[pmd] adding order failed:', err);
      toast(`Could not add: ${err instanceof Error ? err.message : err}`, 'err');
      busy = false;
      list.classList.remove('is-busy');
    });
  });
  search.addEventListener('input', draw);
  mc.querySelector('[data-ao-cancel]')?.addEventListener('click', () => closeModal());
}

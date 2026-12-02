// Operator sheet — adding an order to this press that its plan does not give it.
import { isSupervisor } from '../supervisor-auth';
import { dalRef, S, saveView } from './state';
import { escapeHtml, openModal, closeModal } from '../modal';
import { toast } from '../toast';
import { reload } from './data';
import { compareOrdersByStart, sameOrderNumber } from '../../core/planning';
import { normaliseMachineCode, planningOrderMatchesMachine } from '../../core/schedule';
import { openedToAnyPress } from './sheet';
import type { PlanningOrder } from '../../types';

// ---------------------------------------------------------------------
// Supervisor-only, two ways:
//
// 1. An order Planning.csv holds for another press. The floor moves jobs
//    between presses (550T → 850T) before the plan catches up; the Job#
//    dropdown only lists the press's own orders, so the supervisor picks it
//    from every press's orders here. That writes a PMD_ManualOrders row
//    naming the job, which opens the ERP order to every press for 48 hours
//    (mergeManualOrders) — with Epicor's own part, quantity and rate.
// 2. A job the Epicor planning extract does not carry at all (rush order,
//    extract lag): typed in, it persists to PMD_ManualOrders so every
//    press's Job# dropdown sees it for up to 48 hours; once Epicor picks the
//    job up, the ERP row wins.

/** Most rows the list draws at once; the search narrows it. */
const LIST_MAX = 150;

const dayOf = (iso: string): string => {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  const d = new Date(t);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
};

/** Planning.csv's orders, every press: what the list offers. */
function erpOrders(): PlanningOrder[] {
  return S!.planning.filter((o) => o.source === 'ERP' && !o.manuallyAdded && !o.isDieChange).sort(compareOrdersByStart);
}

const onThisPress = (o: PlanningOrder): boolean => planningOrderMatchesMachine(o, S!.mc);

function listRows(query: string): string {
  const q = query.trim().toUpperCase();
  const all = erpOrders().filter(
    (o) =>
      !q ||
      [o.jobNumber, o.partNumber, o.partDescription, o.machineCode].some((v) => (v ?? '').toUpperCase().includes(q)),
  );
  if (!all.length) return `<div class="ao-empty">${q ? 'No order in Planning.csv matches.' : 'Planning.csv holds no orders.'}</div>`;
  const rows = all
    .slice(0, LIST_MAX)
    .map((o) => {
      const here = onThisPress(o);
      const open = openedToAnyPress(o);
      const tag = here ? '<span class="ao-tag">this press</span>' : open ? '<span class="ao-tag">every press</span>' : '';
      return `<button type="button" class="ao-row${here ? ' is-here' : ''}" data-ao-pick="${escapeHtml(o.jobNumber)}" title="${escapeHtml(
        here || open ? `Select ${o.jobNumber} on ${S!.mc}` : `Run ${o.jobNumber} on ${S!.mc}: open it to every press for 48 hours`,
      )}">
        <b>${escapeHtml(o.jobNumber)}</b>
        <span class="ao-press">${escapeHtml(normaliseMachineCode(o.machineCode) || '—')}</span>
        <span class="ao-part">${escapeHtml(o.partNumber)}</span>
        <span class="ao-desc">${escapeHtml(o.partDescription)}</span>
        <span class="ao-qty">${o.orderQty ? o.orderQty.toLocaleString('en-AU') : '—'}</span>
        <span class="ao-start">${dayOf(o.plannedStart)}</span>
        ${tag}
      </button>`;
    })
    .join('');
  return rows + (all.length > LIST_MAX ? `<div class="ao-empty">${all.length - LIST_MAX} more — search to narrow.</div>` : '');
}

/** Select `job` on this press, opening it to every press first when its plan puts it elsewhere. */
async function pick(order: PlanningOrder): Promise<void> {
  if (!onThisPress(order) && !openedToAnyPress(order)) {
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
    <h3 class="ao-head">From Planning.csv — every press</h3>
    <p class="bd-sub">An order moved here from another press before the plan caught up: pick it, and it is open on every press for 48 hours, with Epicor's part, quantity and rate.</p>
    <input type="search" class="ao-search" data-ao-search placeholder="Search job, part, description or press" autocomplete="off">
    <div class="ao-list" data-ao-list>${listRows('')}</div>
    <h3 class="ao-head">Not in Planning.csv</h3>
    <p class="bd-sub">For a job missing from the Epicor planning extract. It appears in every press's Job# list for up to 48 hours, or until Epicor catches up and its ERP row takes over.</p>
    <div class="dcl-row">
      <label>Job # *<input type="text" data-ao="job" placeholder="e.g. SFM507147" autocomplete="off"></label>
      <label>Part #<input type="text" data-ao="part" placeholder="e.g. 400.410.70" autocomplete="off"></label>
    </div>
    <div class="dcl-row">
      <label>Product description<input type="text" data-ao="desc" autocomplete="off"></label>
      <label>Order Qty *<input type="number" data-ao="qty" min="1" step="1" inputmode="numeric"></label>
    </div>
    <div class="bd-actions">
      <button class="btn-primary-big" data-ao-save>Add order</button>
      <button class="btn-ghost-big" data-ao-cancel>Cancel</button>
    </div>
  </div>`);
  const list = mc.querySelector<HTMLElement>('[data-ao-list]')!;
  let busy = false;
  const choose = (job: string): void => {
    const order = S!.planning.find((o) => o.jobNumber === job && o.source === 'ERP');
    if (!order || busy) return;
    busy = true;
    list.classList.add('is-busy');
    pick(order).catch((e) => {
      console.error('[pmd] opening order to every press failed:', e);
      toast(`Could not add: ${e instanceof Error ? e.message : e}`, 'err');
      busy = false;
      list.classList.remove('is-busy');
    });
  };
  list.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-ao-pick]');
    if (b) choose(b.dataset.aoPick!);
  });
  mc.querySelector<HTMLInputElement>('[data-ao-search]')?.addEventListener('input', (e) => {
    list.innerHTML = listRows((e.target as HTMLInputElement).value);
  });
  mc.querySelector('[data-ao-cancel]')?.addEventListener('click', () => closeModal());
  mc.querySelector<HTMLButtonElement>('[data-ao-save]')?.addEventListener('click', () => {
    void (async () => {
      const v = (k: string): string =>
        (mc.querySelector<HTMLInputElement>(`[data-ao="${k}"]`)?.value ?? '').trim();
      const job = v('job');
      const qty = Math.floor(Number(v('qty')) || 0);
      if (!job) {
        toast('Job # is required', 'warn');
        return;
      }
      const known = S!.planning.find((o) => o.jobNumber.trim().toUpperCase() === job.toUpperCase());
      if (known?.source === 'ERP') {
        // In Planning.csv after all: the order itself, with Epicor's facts.
        choose(known.jobNumber);
        return;
      }
      // The number without its prefix ("508308" for "SFM508308"): that order,
      // not a second one beside it — a second order is a second sheet, signed
      // apart, and left unsigned when the work is signed under the real one.
      if (!known) {
        const erp = S!.planning.filter((o) => o.source === 'ERP' && !o.isDieChange && sameOrderNumber(o.jobNumber, job));
        const jobs = [...new Set(erp.map((o) => o.jobNumber))];
        if (jobs.length === 1) {
          toast(`${job} is ${jobs[0]} in Planning.csv — using that order`, 'ok');
          choose(jobs[0]);
          return;
        }
        if (jobs.length > 1) {
          toast(`${job} matches ${jobs.join(', ')} — type the full job number`, 'warn');
          return;
        }
      }
      if (known) {
        toast(`${job} is already in the order list — pick it from the Job# dropdown`, 'warn');
        return;
      }
      if (qty <= 0) {
        toast('Order Qty must be a positive number', 'warn');
        return;
      }
      const btn = mc.querySelector<HTMLButtonElement>('[data-ao-save]');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Adding…';
      }
      try {
        const created = await dalRef.createManualOrder!({
          jobNumber: job,
          partNumber: v('part'),
          partDescription: v('desc'),
          orderQty: qty,
        });
        S!.planning.push(created);
        S!.selJob = created.jobNumber;
        saveView();
        closeModal();
        toast(`Order ${created.jobNumber} added — selectable on every press for 48 hours`, 'ok');
        void reload();
      } catch (e) {
        console.error('[pmd] manual order add failed:', e);
        toast(`Could not add: ${e instanceof Error ? e.message : e}`, 'err');
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'Add order';
        }
      }
    })();
  });
}

// Operator sheet — Sign off & Save, and the supervisor's Unlock.
import { isFutureShift, slotGapsForSignoff, canonical, selectedOrder, sid, partNumberForJob } from './sheet';
import { toast } from '../toast';
import { S, dalRef } from './state';
import {
  refreshPressState,
  cavities,
  shiftOutputWarning,
  isReadOnlyDevice,
  needsConfirm,
  reload,
  coRunCandidates,
  copyStatusToCoRunner,
  cavitySourceForJob,
  upsertSlotForJob,
} from './data';
import { coRunJoinTargets } from '../../core/corun';
import { runningCavities } from '../../core/cavities';
import { UNLOCK_REASONS, auditFigures, type AuditEntry, type AuditFigures } from '../../core/audit';
import { otherShiftNames, rosterNames } from './view';
import { confirmTuple } from '../../core/confirm';
import { isSupervisor, clearSupervisor } from '../supervisor-auth';
import { reopenedForCorrection, isJobLocked, lockInfo } from './lock';
import { jobTotals } from './index';
import { openModal, escapeHtml, closeModal, markModalEdited } from '../modal';
import { multiFillApply } from './status-picker';
import type { StatusCode } from '../../types';
import { flushPhotoQueue } from './photos';
import { batchCompanions, openBatchSignoffModal } from './batch';

// Guard against a double Sign Off. On a laggy iPad the supervisor used
// to tap the confirm button repeatedly (no feedback while lockShift's
// slow network round-trip ran) — each tap fired a fresh lockShift, and
// because editCache is cleared only at the END of lockShift the MERGE
// lookup couldn't see the in-flight POSTed row yet, so every tap POSTed
// a NEW PMD_Production row (SFM507208 landed 11× identical). The confirm
// button is also disabled on click; this flag is the belt-and-braces.
let signoffInFlight = false;

/**
 * Sign-off + Save in one modal (§5). Replaces the separate checkbox.
 * Pre-flight = same gates as the .bas btnSaveAndClear_Click:
 *   - Supervisor selected
 *   - Machine Status has at least one filled slot (a shift with no
 *     status timeline records nothing useful and writes an empty
 *     header that later reads back as a blank, confusing record)
 *   - Count Start AND Count End are both entered — explicitly. Zero
 *     is valid data ("counter reset / no parts"); a blank field is
 *     not, because we can't tell "no parts" from "forgot to fill in".
 *   - countEnd >= countStart
 *   - Total Good above 130% of Shift Target is a WARNING only, never a
 *     gate: the side panel shows it while the counts are typed and the
 *     modal repeats it, so a counter typo is still caught, but the
 *     operator signs off without a supervisor — genuine over-target
 *     output (a better cycle than the standard, an extra cavity) is
 *     common enough that the gate only held shifts up.
 * Confirming locks the shift records and clears the in-form selection.
 */
export async function openSaveSignoffModal(): Promise<void> {
  // A shift that hasn't started can't have real production — block sign-off
  // outright (supervisor included) so this morning's Night work never gets
  // locked onto tonight's not-yet-started shift. The banner above offers the
  // one-tap jump to the running shift.
  if (isFutureShift()) {
    toast(
      "This shift hasn't started yet — switch to the running shift before signing off",
      'err',
    );
    return;
  }
  if (!S!.selSupervisor) {
    toast('Pick a Supervisor before signing off', 'err');
    return;
  }
  // Local gates are done; everything below reads the press's shared
  // timeline, so re-read it from the server first.
  await refreshPressState();
  const hasStatus = S!.prod.some(
    (r) => r.jobNumber === S!.selJob && r.statusCode,
  );
  if (!hasStatus) {
    toast('Machine Status is empty — fill in at least one time slot before signing off', 'err');
    return;
  }
  // No-gaps gate: every Machine-Status slot up to now (live) / all 16
  // (past) must be filled before sign-off, so a half-recorded shift
  // can't be locked in (the reported "worker skips slots, Job Left
  // data is wrong" problem). Slots held by another job on this press
  // are that job's responsibility and don't count as gaps here.
  // A signed-in supervisor bypasses the gate — they can sign off an
  // exceptional / partially-recorded shift when correcting data.
  // A reopened-for-correction order is also exempt: its timeline was
  // already accepted by the original sign-off, and re-signing later
  // (e.g. after the shift ended) must not demand MORE slots than that
  // acceptance did — slots the correction mode may not even allow adding.
  const gaps = isSupervisor() || reopenedForCorrection() ? [] : slotGapsForSignoff();
  if (gaps.length) {
    const list = gaps.map((i) => i + 1).join(', ');
    toast(
      `Fill every time slot up to now before signing off — missing slot ${list}`,
      'err',
    );
    return;
  }
  // A hot stamp batch signs off as one list: Good and Reject per order, no
  // Count Start / End — see ./batch and core/hs-batch.
  if (batchCompanions().length) {
    openBatchSignoffModal();
    return;
  }
  const c = canonical();
  if (c?.countStart == null || c?.countEnd == null) {
    toast('Count Start and Count End are required — enter 0 if no parts were counted', 'err');
    return;
  }
  const cs = Number(c.countStart);
  const ce = Number(c.countEnd);
  if (ce < cs) {
    toast('Count End must be ≥ Count Start', 'err');
    return;
  }
  const cav = cavities();
  const totalRej = jobTotals();
  const good = Math.max(0, (ce - cs) * cav - totalRej);
  const outputWarning = shiftOutputWarning(good);
  const o = selectedOrder();
  const coRun = coRunSignoffRows(cs, ce);

  const mc = openModal(`<div class="bd-modal">
    <h2 class="bd-title">✅ Sign off &amp; Save</h2>
    <p class="bd-sub">${escapeHtml(sid())} · ${escapeHtml(S!.mc)} · job ${escapeHtml(S!.selJob || '—')}</p>
    <div class="signoff-summary">
      <div><span>Operator</span><b>${escapeHtml(S!.selOperator || '—')}</b></div>
      <div><span>Supervisor</span><b>${escapeHtml(S!.selSupervisor)}</b></div>
      <div><span>Part</span><b>${escapeHtml(o?.partNumber ?? '—')}</b></div>
      <div><span>Order Qty</span><b>${o && !o.isDieChange ? o.orderQty : '—'}</b></div>
      <div><span>Count Start → End</span><b>${cs} → ${ce}${cav > 1 ? ` <span class="cavity-tag">×${cav}</span>` : ''}</b></div>
      <div><span>Good (this shift)</span><b class="g">${good}</b></div>
      <div><span>Total Reject</span><b class="r">${totalRej}</b></div>
    </div>
    ${
      outputWarning
        ? `<div class="count-warning" role="alert">${escapeHtml(
            outputWarning.message,
          )} Signing off records this output as it stands.</div>`
        : ''
    }
    ${coRunSignoffHtml(coRun)}
    <p class="bd-sub">By signing off you confirm the above figures are correct and lock the shift records.</p>
    <div class="bd-actions">
      <button class="btn-ghost-big" data-cancel>Cancel</button>
      <button class="btn-primary-big" data-confirm-save>Sign off as ${escapeHtml(S!.selSupervisor)}</button>
    </div>
  </div>`);
  mc.querySelector('[data-cancel]')?.addEventListener('click', closeModal);
  wireCoRunRows(mc, coRun);
  const confirmBtn = mc.querySelector<HTMLButtonElement>('[data-confirm-save]');
  confirmBtn?.addEventListener('click', () => {
    const partners = readCoRunRows(mc, coRun);
    if (typeof partners === 'string') {
      toast(partners, 'err');
      return;
    }
    // Disable immediately so a second tap on a laggy iPad can't fire a
    // second lockShift (the duplicate-row cause). doSignoffSave keeps the
    // modal open until the network round-trip resolves; on failure it
    // re-enables so the supervisor can retry.
    if (confirmBtn.disabled) return;
    confirmBtn.disabled = true;
    confirmBtn.textContent = 'Saving…';
    void doSignoffSave(confirmBtn, partners);
  });
}

// ---------------------------------------------------------------------
// ⛓ Co-run orders signed off together. The orders running with this one on
// the same die (and the ones of its other parts that were never started on
// this sheet — the floor forgot them) are listed under the summary, ticked:
// Count Start / End default to this order's (one shot, one piece per part)
// and can be changed; Reject is what each order's own sheet holds.
// ---------------------------------------------------------------------

interface CoRunSignRow {
  job: string;
  part: string;
  /** Already running on this sheet; false = never started, joins now. */
  started: boolean;
  cs: number | null;
  ce: number | null;
  cav: number;
  rej: number;
}

/** What the sign-off writes for one co-runner. */
export interface CoRunSignoff {
  job: string;
  cs: number;
  ce: number;
}

function coRunSignoffRows(cs: number, ce: number): CoRunSignRow[] {
  const cands = coRunCandidates();
  const started = cands.filter((c) => c.running && !c.locked).map((c) => c.jobNumber);
  const joining = coRunJoinTargets(partNumberForJob(S!.selJob), cands);
  return [...started.map((j) => [j, true] as const), ...joining.map((j) => [j, false] as const)].map(([job, isStarted]) => {
    const p = S!.prod.find((r) => r.jobNumber === job && r.slotIndex === 0);
    return {
      job,
      part: partNumberForJob(job),
      started: isStarted,
      cs: p?.countStart ?? cs,
      ce: p?.countEnd ?? ce,
      cav: runningCavities(p?.cavities, cavitySourceForJob(job)),
      rej: jobTotals(job),
    };
  });
}

const goodOf = (cs: number, ce: number, cav: number, rej: number): number => Math.max(0, (ce - cs) * cav - rej);

function coRunSignoffHtml(rows: CoRunSignRow[]): string {
  if (!rows.length) return '';
  const tr = rows
    .map((r) => {
      const good = r.cs != null && r.ce != null ? goodOf(r.cs, r.ce, r.cav, r.rej) : '—';
      return `<tr data-corun-row="${escapeHtml(r.job)}">
        <td><input type="checkbox" data-corun-on checked aria-label="Sign off ${escapeHtml(r.job)} too"></td>
        <td><b>${escapeHtml(r.job)}</b><div class="corun-so-part">${escapeHtml(r.part || '—')}${
          r.started ? '' : ' · <span class="corun-so-new">not started on this sheet — takes this order\'s machine status</span>'
        }</div></td>
        <td><input type="text" inputmode="numeric" pattern="[0-9]*" data-corun-cs value="${r.cs ?? ''}" aria-label="Count Start ${escapeHtml(r.job)}"></td>
        <td><input type="text" inputmode="numeric" pattern="[0-9]*" data-corun-ce value="${r.ce ?? ''}" aria-label="Count End ${escapeHtml(r.job)}">${
          r.cav > 1 ? ` <span class="cavity-tag">×${r.cav}</span>` : ''
        }</td>
        <td class="r">${r.rej}</td>
        <td class="g" data-corun-good>${good}</td>
      </tr>`;
    })
    .join('');
  return `<div class="corun-signoff">
    <div class="corun-so-h">⛓ Co-run on this die — signed off together</div>
    <table class="corun-so-tab"><tr><th></th><th>Job</th><th>Count Start</th><th>Count End</th><th>Reject</th><th>Good</th></tr>${tr}</table>
    <p class="bd-sub">Counts are this order's by default (same shots); change them if this part ran differently, or untick an order that did not run.</p>
  </div>`;
}

const numOf = (v: string | undefined): number | null => {
  const t = (v ?? '').trim();
  if (t === '' || !/^\d+$/.test(t)) return null;
  return Number(t);
};

function wireCoRunRows(mc: HTMLElement, rows: CoRunSignRow[]): void {
  for (const r of rows) {
    const tr = mc.querySelector<HTMLElement>(`[data-corun-row="${CSS.escape(r.job)}"]`);
    if (!tr) continue;
    const paint = (): void => {
      const cs = numOf(tr.querySelector<HTMLInputElement>('[data-corun-cs]')?.value);
      const ce = numOf(tr.querySelector<HTMLInputElement>('[data-corun-ce]')?.value);
      const on = !!tr.querySelector<HTMLInputElement>('[data-corun-on]')?.checked;
      tr.classList.toggle('off', !on);
      const g = tr.querySelector<HTMLElement>('[data-corun-good]');
      if (g) g.textContent = cs != null && ce != null && ce >= cs ? String(goodOf(cs, ce, r.cav, r.rej)) : '—';
    };
    tr.querySelectorAll('input').forEach((i) => i.addEventListener('input', paint));
  }
}

/** The ticked co-runners and their counts, or what is wrong with them. */
function readCoRunRows(mc: HTMLElement, rows: CoRunSignRow[]): CoRunSignoff[] | string {
  const out: CoRunSignoff[] = [];
  for (const r of rows) {
    const tr = mc.querySelector<HTMLElement>(`[data-corun-row="${CSS.escape(r.job)}"]`);
    if (!tr?.querySelector<HTMLInputElement>('[data-corun-on]')?.checked) continue;
    const cs = numOf(tr.querySelector<HTMLInputElement>('[data-corun-cs]')?.value);
    const ce = numOf(tr.querySelector<HTMLInputElement>('[data-corun-ce]')?.value);
    if (cs == null || ce == null) return `${r.job}: Count Start and Count End are required — enter 0 if no parts were counted, or untick it`;
    if (ce < cs) return `${r.job}: Count End must be ≥ Count Start`;
    out.push({ job: r.job, cs, ce });
  }
  return out;
}

/**
 * "🏁 End order / shift" shortcut from the Set Status popup. Fills every empty
 * slot up to the current half-hour with R (Running) for the selected job —
 * exactly the gaps the sign-off gate would block on — then opens Sign off. Use
 * when the order or shift is finished and the operator just wants to close it
 * out without painting each remaining cell by hand.
 */
export async function endOrderAndSignoff(): Promise<void> {
  if (!S!.selJob) {
    toast('Pick a Job# first', 'warn');
    return;
  }
  if (isReadOnlyDevice()) {
    toast('Read only — sign in as supervisor to edit', 'warn');
    return;
  }
  if (isJobLocked()) {
    toast('Order signed off — Unlock as supervisor to edit', 'warn');
    return;
  }
  if (needsConfirm()) {
    toast('Tap ✅ Confirm first — order, press, operator & supervisor', 'warn');
    return;
  }
  // This paints R onto the gaps, so the gaps had better be real: re-read
  // the press first or a half-hour another order already recorded gets a
  // second, contradicting R written over it.
  await refreshPressState();
  // In reopened-for-correction mode the order already ran and was signed —
  // don't paint R onto empty slots (that would add new production). Just route
  // to sign-off so the corrected counts/slots can be re-locked.
  const gaps = reopenedForCorrection() ? [] : slotGapsForSignoff();
  if (gaps.length) await multiFillApply(gaps, 'R' as StatusCode, '', '');
  await openSaveSignoffModal();
}

async function doSignoffSave(confirmBtn?: HTMLButtonElement, partners: CoRunSignoff[] = []): Promise<void> {
  if (isReadOnlyDevice()) {
    toast('Read only — sign in as supervisor to sign off here', 'warn');
    return;
  }
  // Reentrancy guard — a second concurrent sign-off would POST a
  // duplicate PMD_Production row (see signoffInFlight comment).
  if (signoffInFlight) return;
  signoffInFlight = true;
  try {
    // Scope sign-off to the order being reviewed: another job already
    // running on this press's remaining timeline slots (operator
    // started the next order mid-shift) must stay live and editable.
    // The JobLeft column is recomputed inside lockShift from signed
    // rows; the canonical row's value (legacy frozen data, if any) rides
    // along only as a deep fallback for when that read fails.
    // ⛓ Co-runners first get what they sign with: their counts, the crew,
    // and this order's machine status in any half-hour they have none of.
    for (const p of partners) {
      confirmTuple(S!.mc, sid(), p.job);
      await upsertSlotForJob(p.job, 0, (r) => {
        r.countStart = p.cs;
        r.countEnd = p.ce;
        if (!r.operator) r.operator = S!.selOperator;
        if (!r.supervisor) r.supervisor = S!.selSupervisor;
      });
      await copyStatusToCoRunner(p.job);
    }
    // Signing a reopened order closes its correction: its figures go into the
    // log beside the ones it was unlocked with.
    const closeCorrection = correctionToClose(S!.selJob);
    await dalRef.lockShift(
      S!.mc,
      sid(),
      S!.selSupervisor,
      S!.selOperator,
      S!.selJob || undefined,
      canonical()?.jobLeft ?? null,
    );
    closeCorrection();
    const signed = [S!.selJob];
    const failed: string[] = [];
    for (const p of partners) {
      try {
        const pc = S!.prod.find((r) => r.jobNumber === p.job && r.slotIndex === 0);
        const closePartner = correctionToClose(p.job);
        await dalRef.lockShift(S!.mc, sid(), S!.selSupervisor, S!.selOperator, p.job, pc?.jobLeft ?? null);
        closePartner();
        signed.push(p.job);
      } catch (e) {
        console.error(`[signoff] co-run ${p.job} lockShift failed:`, e);
        failed.push(`${p.job}: ${((e as Error)?.message ?? String(e)).slice(0, 80)}`);
      }
    }
    closeModal();
    toast(`Signed off · ${signed.filter(Boolean).join(' + ') || 'shift'} saved to Master`, 'ok');
    if (failed.length) toast(`Co-run not signed off — open it and sign it off: ${failed.join('; ')}`, 'err');
    // What the list would not take. The shift is signed without it, and
    // nobody would know from the toast above.
    const notSaved = dalRef.takeWriteWarnings?.() ?? [];
    // Keep selJob: the next shift on the same job continues seamlessly
    // (operator keeps clicking ▶ to advance). Matches how Machine sticks
    // across shift navigation.
    // Supervisor sign-in is intentionally per-action: once a shift is
    // signed off and saved, the supervisor's elevated permission ends
    // automatically. They need to sign in again from the top nav for
    // the next unlock.
    if (isSupervisor()) clearSupervisor();
    await reload();
    // The PMD_Production row exists now — ship any photos the operator
    // queued during the shift onto it as attachments.
    void flushPhotoQueue();
    if (notSaved.length) showNotSavedNotice(notSaved);
  } catch (e) {
    // Surface the actual SP/Graph failure so we don't blindly blame "network".
    // The full stack is in console; toast shows the first line for triage.
    console.error('[signoff] lockShift failed:', e);
    const msg = (e as Error)?.message ?? String(e);
    toast(`Save failed: ${msg.slice(0, 140)}`, 'err');
    // Re-enable the confirm button so the supervisor can retry after a
    // transient failure (the modal is still open on this path).
    if (confirmBtn) {
      confirmBtn.disabled = false;
      confirmBtn.textContent = `Sign off as ${S!.selSupervisor}`;
    }
  } finally {
    signoffInFlight = false;
  }
}

/**
 * The shift is signed, and SharePoint refused part of it. A toast is gone in
 * three seconds; this stays until it is acknowledged, because the record is
 * missing something only the people at the press can still supply.
 */
function showNotSavedNotice(lines: string[]): void {
  const mc = openModal(`<div class="bd-modal">
    <h3 class="bd-title">⚠ Signed off — but not everything was saved</h3>
    <p class="bd-sub">The shift is signed and its counts are saved. SharePoint would not take the values below, so the record is missing them. Tell your supervisor before the sheet is cleared:</p>
    <ul class="not-saved-list">${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>
    <div class="bd-actions">
      <button type="button" class="btn-primary-big" data-ack>OK</button>
    </div>
  </div>`);
  mc.querySelector('[data-ack]')?.addEventListener('click', closeModal);
}

export function openUnlockModal(): void {
  const info = lockInfo();
  if (!info) return;
  const when = info.lockedAt
    ? new Date(info.lockedAt).toLocaleString('en-AU', {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : '';
  const names = rosterNames(S!.supervisors, S!.shiftCode, '');
  const opt = (n: string): string => `<option>${escapeHtml(n)}</option>`;
  const mc = openModal(`<div class="bd-modal">
    <h3 class="bd-title">🔓 Unlock this shift?</h3>
    <p class="bd-sub">
      Signed off by <b>${escapeHtml(info.lockedBy || '—')}</b>${when ? ' at ' + escapeHtml(when) : ''}.
      Unlocking lets operators edit the shift again. Someone must sign it off
      a second time once the changes are done — otherwise the master roll-up
      won't include the new numbers.
    </p>
    <label class="unlock-who">Unlocked by
      <select data-unlock-who>
        <option value="">— who are you? —</option>
        ${names.map(opt).join('')}
        ${otherShiftNames(S!.supervisors, names).map(opt).join('')}
      </select>
    </label>
    <div class="unlock-why" role="group" aria-label="What is wrong">
      ${UNLOCK_REASONS.map((r) => `<button type="button" class="unlock-reason" data-reason="${escapeHtml(r)}" aria-pressed="false">${escapeHtml(r)}</button>`).join('')}
    </div>
    <input type="text" class="unlock-note" data-unlock-note maxlength="200" placeholder="Anything to add (needed when none of the above fits)" aria-label="Reason in your own words">
    <div class="bd-actions">
      <button type="button" class="btn-ghost-big" data-mod="cancel">Cancel</button>
      <button type="button" class="btn-primary-big" data-mod="confirm">🔓 Unlock</button>
    </div>
  </div>`);
  mc.querySelector('[data-mod="cancel"]')?.addEventListener('click', () => closeModal());
  mc.querySelectorAll<HTMLButtonElement>('[data-reason]').forEach((b) =>
    b.addEventListener('click', () => {
      const on = b.classList.toggle('on');
      b.setAttribute('aria-pressed', String(on));
      markModalEdited();
    }),
  );
  const btn = mc.querySelector<HTMLButtonElement>('[data-mod="confirm"]');
  btn?.addEventListener('click', () => {
    const who = mc.querySelector<HTMLSelectElement>('[data-unlock-who]')?.value ?? '';
    const note = (mc.querySelector<HTMLInputElement>('[data-unlock-note]')?.value ?? '').trim();
    const reasons = [...mc.querySelectorAll<HTMLElement>('[data-reason].on')].map((b) => b.dataset.reason!);
    if (!who && S!.supervisors.length) {
      toast('Pick who is unlocking it', 'warn');
      return;
    }
    if (!reasons.length && !note) {
      toast('Tap what is wrong, or type it', 'warn');
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Unlocking…';
    void doUnlock(who, [reasons.join(', '), note].filter(Boolean).join(' — ')).then((ok) => {
      if (ok) return;
      btn.disabled = false;
      btn.textContent = '🔓 Unlock';
    });
  });
}

/** One line of the correction log for an order on this press and shift. Never
 *  in the way of the work: when it cannot be kept, that is said and no more. */
async function logCorrection(entry: Pick<AuditEntry, 'action' | 'who' | 'reason' | 'jobNumber' | 'figures'>): Promise<void> {
  if (!dalRef.addAudit) return;
  try {
    await dalRef.addAudit({
      at: new Date().toISOString(),
      machineCode: S!.mc,
      shiftId: sid(),
      device: dalRef.getDeviceId?.() ?? '',
      ...entry,
    });
  } catch (e) {
    console.warn('[pmd] PMD_AuditLog not written:', e);
    toast(`${entry.action === 'Unlock' ? 'Unlocked' : 'Signed off'}, but the correction log (PMD_AuditLog) could not be written`, 'warn');
  }
}

/** The figures of one order as they stand on this sheet. */
function figuresOf(job: string): AuditFigures {
  const rows = S!.prod.filter((r) => r.jobNumber === job);
  const head = rows.find((r) => r.slotIndex === 0);
  return auditFigures(rows, runningCavities(head?.cavities, cavitySourceForJob(job)));
}

/** Taken before an order is signed: what to call once it is, so a reopened
 *  one gets its Re-sign line. Does nothing for an order that was not. */
export function correctionToClose(job: string): () => void {
  if (!S!.prod.some((r) => r.jobNumber === job && r.reopened)) return () => {};
  const figures = figuresOf(job);
  const who = S!.selSupervisor;
  return () => void logCorrection({ action: 'Re-sign', who, reason: '', jobNumber: job, figures });
}

async function doUnlock(who: string, reason: string): Promise<boolean> {
  const job = S!.selJob;
  const figures = figuresOf(job);
  try {
    // Scope the unlock to the currently-viewed job so other signed-off
    // orders on the same shift stay locked — supervisor is unlocking
    // the order they're looking at, not the whole press.
    await dalRef.unlockShift(S!.mc, sid(), S!.selJob || undefined);
    void logCorrection({ action: 'Unlock', who, reason, jobNumber: job, figures });
    closeModal();
    toast(
      S!.selJob
        ? `Unlocked ${S!.selJob}. Make your fixes, then sign off again.`
        : 'Shift unlocked. Make your fixes, then sign off again.',
      'ok',
    );
    await reload();
    return true;
  } catch (e) {
    console.error('[unlock] failed', e);
    const msg = (e as Error)?.message ?? String(e);
    toast(`Unlock failed: ${msg.slice(0, 140)}`, 'err');
    return false;
  }
}

// SOC review (supervisor) — photo batches and their AI readings, value by
// value against the current standard, and the import of the SOC export.
// Accepted values open on the SOC page as a draft (event type AIRead); the
// standard changes only when that draft is saved. #/soc/review
import type { PmdDataLayer } from '../dal/types';
import { type SocChange, type SocRead, labelOf, pickSoc, readProposals, standardFromRecord, uncertainKeys } from '../core/soc';
import { socAnalysisSheets } from '../core/soc-calibrate';
import { writeXlsxPacked } from '../core/xlsx-write';
import { escapeHtml } from './modal';
import { toast } from './toast';
import { isSupervisor } from './supervisor-auth';
import { openSocWithReading } from './soc';

export async function renderSocReview(dal: PmdDataLayer, host: HTMLElement): Promise<void> {
  if (!isSupervisor()) {
    host.innerHTML = '<div class="soc"><div class="soc-banner soc-warn">SOC review is for supervisors — sign in with 🔓 Supervisor first.</div></div>';
    return;
  }
  host.innerHTML = `<div class="soc"><header class="soc-head"><a class="soc-back" href="#/">← MES</a><div class="soc-title"><b>SOC review &amp; import</b></div></header>
    <section class="soc-imp"><div class="soc-h">Analysis</div>
      <p class="soc-mu">Every standard (each box and where its value came from), every change (old, new, delta, why, who, shift, weather, material, first-off), every reading of every record, and the range of each box per press.</p>
      <button type="button" class="btn-load" data-analysis>Download SOC analysis (Excel)</button><span data-an-msg class="soc-mu"></span></section>
    <section class="soc-imp"><div class="soc-h">Import SOC data</div>
      <p class="soc-mu">Not needed for the SOC pages: they read PMDSOC/Export by themselves. This only copies the export into the SharePoint lists (for list views and Power Automate). Standards edited or approved in the MES are never overwritten.</p>
      <button type="button" class="btn-load" data-import>Import SOC data</button><span data-imp-msg class="soc-mu"></span></section>
    <section><div class="soc-h">Photo batches</div><div data-list>Loading…</div></section>
    <section data-detail></section></div>`;
  host.querySelector('[data-import]')!.addEventListener('click', () => void runImport(dal, host));
  host.querySelector('[data-analysis]')!.addEventListener('click', () => void downloadAnalysis(dal, host));
  await paintList(dal, host);
}

async function paintList(dal: PmdDataLayer, host: HTMLElement): Promise<void> {
  const el = host.querySelector<HTMLElement>('[data-list]')!;
  if (!dal.listSocReads) {
    el.textContent = 'Not available on this backend.';
    return;
  }
  try {
    const rs = await dal.listSocReads();
    const open = rs.filter((r) => r.status === 'Waiting' || r.status === 'Read');
    const done = rs.filter((r) => r.status === 'Accepted' || r.status === 'Rejected').slice(0, 20);
    const row = (r: SocRead): string =>
      `<li><button type="button" class="soc-link" data-batch="${escapeHtml(r.batchId)}">${escapeHtml(r.takenAt.replace('T', ' ').slice(0, 16))} · Die <b>${escapeHtml(r.die)}</b> · ${escapeHtml(r.press)}${
        r.partNum ? ' · ' + escapeHtml(r.partNum) : ''
      }${r.jobNumber ? ' · ' + escapeHtml(r.jobNumber) : ''} · ${r.photoCount} photos${r.setter ? ' · ' + escapeHtml(r.setter) : ''}${
        r.source === 'operator' ? ' · <i>operator sheet</i>' : r.source === 'manual' ? ' · <i>typed in</i>' : ''
      }</button> <b>${escapeHtml(r.status)}</b></li>`;
    el.innerHTML = `${open.length ? `<ul class="soc-results">${open.map(row).join('')}</ul>` : '<p class="soc-mu">Nothing waiting.</p>'}${
      done.length ? `<details><summary>Done (${done.length})</summary><ul class="soc-results">${done.map(row).join('')}</ul></details>` : ''
    }`;
    el.querySelectorAll<HTMLElement>('[data-batch]').forEach((b) =>
      b.addEventListener('click', () => {
        const r = rs.find((x) => x.batchId === b.dataset.batch);
        if (r) void openBatch(dal, host, r);
      }),
    );
  } catch (e) {
    el.textContent = `Could not read the batches: ${(e as Error).message}`;
  }
}

async function openBatch(dal: PmdDataLayer, host: HTMLElement, r: SocRead): Promise<void> {
  const el = host.querySelector<HTMLElement>('[data-detail]')!;
  el.innerHTML = 'Loading the reading…';
  const read = await dal.getSocReadResult?.(r).catch(() => null);
  if (!read) {
    el.innerHTML = `<div class="soc-banner soc-info">Batch ${escapeHtml(r.batchId)}: not read yet. The reading runs on the office PC (intake.py import → read → readback) and writes read.json beside the photos (${escapeHtml(r.photosFolder)}).</div>
      <button type="button" class="btn-ghost-big" data-reject>Reject batch</button>`;
    el.querySelector('[data-reject]')!.addEventListener('click', () => void reject(dal, host, r));
    return;
  }
  if (r.status === 'Waiting') await dal.updateSocRead?.(r.batchId, { status: 'Read' }).catch(() => undefined);
  const bundle = await dal.getSocBundle!(r.die, r.press, r.partNum);
  const choice = pickSoc(bundle);
  const cur = choice.standard ?? (choice.record ? standardFromRecord(choice.record, r.die, r.press, '') : null) ?? {
    values: {},
    ms: {},
  };
  const props = readProposals(cur, read);
  const unsure = uncertainKeys(read);
  el.innerHTML = `<div class="soc-h">Reading of ${escapeHtml(r.batchId)} — Die ${escapeHtml(r.die)} on ${escapeHtml(r.press)} (${escapeHtml(read.reader)}, ${escapeHtml(read.readAt.slice(0, 16))})</div>
    <p class="soc-mu">Compared with ${choice.standard ? escapeHtml(choice.standard.title) + ' r' + choice.standard.revision : choice.record ? 'the latest record' : 'nothing (no SOC on this press yet)'}. Yellow = the reader was unsure. Tick what is right.</p>
    ${
      props.length
        ? `<table class="soc-chtab"><tr><th></th><th>Value</th><th>Standard</th><th>Read</th></tr>${props
            .map(
              (p, i) =>
                `<tr class="${unsure.has(p.key) ? 'unsure' : ''}"><td><input type="checkbox" data-acc="${i}" ${unsure.has(p.key) ? '' : 'checked'}></td><td><code>${escapeHtml(labelOf(p.key))}</code></td><td>${escapeHtml(String(p.from ?? '—'))}</td><td><b>${escapeHtml(String(p.to ?? '—'))}</b></td></tr>`,
            )
            .join('')}</table>`
        : read.noSettings
          ? '<p>No machine setting screen among these photos (defects, labels…) — nothing to read.</p>'
          : '<p>The reading matches the standard — nothing to change.</p>'
    }
    <div class="soc-actions"><button type="button" class="btn-primary-big" data-apply ${props.length ? '' : 'disabled'}>Open ticked values on the SOC page</button>
    <button type="button" class="btn-ghost-big" data-match ${props.length ? 'disabled' : ''}>Mark checked (no change)</button>
    <button type="button" class="btn-ghost-big" data-reject>Reject reading</button></div>`;
  el.querySelector('[data-apply]')?.addEventListener('click', () => {
    const picked: SocChange[] = props.filter((_, i) => el.querySelector<HTMLInputElement>(`[data-acc="${i}"]`)?.checked);
    if (!picked.length) return toast('Nothing ticked', 'warn');
    openSocWithReading({ press: r.press, die: r.die, part: r.partNum, job: r.jobNumber }, { batchId: r.batchId, folder: r.photosFolder, recordId: read.recordId, changes: picked });
  });
  el.querySelector('[data-match]')?.addEventListener('click', () => {
    void dal.updateSocRead?.(r.batchId, { status: 'Accepted', reviewedAt: new Date().toISOString() }).then(() => paintList(dal, host));
    el.innerHTML = '';
  });
  el.querySelector('[data-reject]')!.addEventListener('click', () => void reject(dal, host, r));
}

async function reject(dal: PmdDataLayer, host: HTMLElement, r: SocRead): Promise<void> {
  if (!confirm(`Reject batch ${r.batchId}? The photos stay in PMDSOC.`)) return;
  await dal.updateSocRead?.(r.batchId, { status: 'Rejected', reviewedAt: new Date().toISOString() });
  host.querySelector<HTMLElement>('[data-detail]')!.innerHTML = '';
  await paintList(dal, host);
}

async function runImport(dal: PmdDataLayer, host: HTMLElement): Promise<void> {
  const msg = host.querySelector<HTMLElement>('[data-imp-msg]')!;
  const btn = host.querySelector<HTMLButtonElement>('[data-import]')!;
  if (!dal.importSocExport) return;
  if (!confirm('Import the SOC export into the SharePoint SOC lists now? This takes a few minutes; keep this page open.')) return;
  btn.disabled = true;
  try {
    const r = await dal.importSocExport((done, total, what) => {
      msg.textContent = ` ${done} / ${total} (${what})…`;
    });
    msg.textContent = ` Done (export of ${r.built}): standards +${r.standards.created} / ${r.standards.updated} updated / ${r.standards.kept} kept; records +${r.records.created} / ${r.records.updated} updated; instructions +${r.instructions.created} / ${r.instructions.updated} updated.${r.errors.length ? ` ${r.errors.length} error(s) — see the console.` : ''}`;
    if (r.errors.length) console.warn('[pmd] SOC import errors', r.errors);
    toast('SOC data imported', r.errors.length ? 'warn' : 'ok');
  } catch (e) {
    msg.textContent = ` Import failed: ${(e as Error).message}`;
  }
  btn.disabled = false;
}

/** The analysis workbook (src/core/soc-calibrate.ts socAnalysisSheets), downloaded as .xlsx. */
async function downloadAnalysis(dal: PmdDataLayer, host: HTMLElement): Promise<void> {
  const msg = host.querySelector<HTMLElement>('[data-an-msg]')!;
  const btn = host.querySelector<HTMLButtonElement>('[data-analysis]')!;
  if (!dal.getSocAnalysisData || !dal.getSocLayouts) {
    msg.textContent = ' Not available on this backend.';
    return;
  }
  btn.disabled = true;
  msg.textContent = ' Reading…';
  try {
    const [data, layouts] = await Promise.all([dal.getSocAnalysisData(), dal.getSocLayouts()]);
    msg.textContent = ' Building…';
    const sheets = socAnalysisSheets(layouts, data);
    const bytes = await writeXlsxPacked(sheets);
    const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `SOC analysis ${new Date().toISOString().slice(0, 10)}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    msg.textContent = ` ${sheets.map((sh) => `${sh.name} ${sh.rows.length - 1}`).join(' · ')}`;
  } catch (e) {
    msg.textContent = ` Not built: ${(e as Error).message}`;
  }
  btn.disabled = false;
}

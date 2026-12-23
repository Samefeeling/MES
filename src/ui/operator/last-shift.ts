// Operator sheet — what the shift before left for this crew: its 4M handover
// notes, what broke down, and what the press was doing when it ended. The
// notes were typed on this sheet and then could only be read on the KPI page,
// which nobody opens at the start of a shift.
import { currentSlotIndex, parseShiftId } from '../../core/shifts';
import { lastShiftHasNews, lastShiftStamp, type LastShift } from '../../core/shift-handover';
import { STATUS_MAP } from '../../core/status';
import { breakdownDetailFor } from '../../core/breakdown';
import type { StatusCode } from '../../types';
import { closeModal, escapeHtml, openModal } from '../modal';
import { S } from './state';
import { sid } from './sheet';
import { render } from './render';

/** How long a read of the last shift stands: its crew may still be typing. */
const REREAD_MS = 10 * 60_000;
/** After this many half-hours the last crew has gone home. */
const SETTLED_SLOT = 4;

export function lastShiftStale(readAt: number): boolean {
  const slot = currentSlotIndex(sid(), new Date());
  return slot != null && slot < SETTLED_SLOT && Date.now() - readAt > REREAD_MS;
}

const READ_KEY = 'pmd_last_shift_read_v1';

function readStamps(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(READ_KEY) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

/** The last shift of the press on screen, when there is something in it. */
function news(): LastShift | null {
  const c = S!.carried;
  if (!c?.last || !c.key.startsWith(`${S!.mc}|`) || c.forShift !== sid()) return null;
  return lastShiftHasNews(c.last) ? c.last : null;
}

const isRead = (s: LastShift): boolean => readStamps()[S!.mc] === lastShiftStamp(s);

function markRead(s: LastShift): void {
  try {
    localStorage.setItem(READ_KEY, JSON.stringify({ ...readStamps(), [S!.mc]: lastShiftStamp(s) }));
  } catch {
    /* asked again next time */
  }
}

const FIELDS = [
  ['machine', '🛠', 'Machine'],
  ['mold', '🧩', 'Mold'],
  ['material', '📦', 'Material'],
  ['method', '📋', 'Method'],
] as const;

const shiftName = (s: LastShift): string => parseShiftId(s.shiftId)?.code ?? 'last';

const bdText = (b: LastShift['breakdowns'][number]): string => {
  const cause = b.cause || breakdownDetailFor(b.code, S!.bdCodes).cause;
  return `${b.code || 'Breakdown'}${cause ? ` ${cause}` : ''} — ${b.hours} h`;
};

/** The unread bar over the sheet: one line, and the button that opens it. */
export function buildLastShiftBar(): string {
  const s = news();
  if (!s || isRead(s)) return '';
  const safety = s.breakdowns.some((b) => b.safety);
  const parts = [
    ...s.breakdowns.map((b) => `${b.safety ? '🛑' : '🔴'} ${bdText(b)}`),
    ...s.notes.flatMap((n) => FIELDS.filter(([k]) => n.note[k].trim()).map(([k, icon]) => `${icon} ${n.note[k].replace(/\s*\n\s*/g, ' / ')}`)),
  ];
  const ended = 'BDCI'.includes(s.lastStatus || '-')
    ? `Ended on ${s.lastStatus} ${STATUS_MAP[s.lastStatus as StatusCode]?.label ?? ''}`
    : '';
  return `<div class="last-shift-bar${safety ? ' is-safety' : ''}">
    <b>📋 From ${escapeHtml(shiftName(s))} shift</b>
    <span>${escapeHtml([ended, ...parts].filter(Boolean).join('  ·  '))}</span>
    <button type="button" class="last-shift-open" data-last-shift>Read</button>
  </div>`;
}

/** The way back to it once read, beside the sheet's own Handover title. */
export function lastShiftLink(): string {
  return news() ? '<button type="button" class="last-shift-link" data-last-shift>‹ Last shift</button>' : '';
}

export function openLastShift(): void {
  const s = news();
  if (!s) return;
  const breakdowns = s.breakdowns.length
    ? `<h4>Breakdowns</h4><ul>${s.breakdowns
        .map((b) => `<li${b.safety ? ' class="is-safety"' : ''}>${b.safety ? '🛑 ' : ''}${escapeHtml(bdText(b))}</li>`)
        .join('')}</ul>`
    : '';
  const notes = s.notes
    .map((n) => {
      const people = [n.operator, n.supervisor && `Supervisor ${n.supervisor}`].filter(Boolean).join(' · ');
      return `<h4>${escapeHtml(n.jobNumber || 'Handover')}${people ? ` <small>${escapeHtml(people)}</small>` : ''}</h4>
        <dl>${FIELDS.filter(([k]) => n.note[k].trim())
          .map(([k, icon, label]) => `<dt>${icon} ${label}</dt><dd>${escapeHtml(n.note[k].trim())}</dd>`)
          .join('')}</dl>`;
    })
    .join('');
  const status = s.lastStatus
    ? `<p class="bd-sub">Ended on <b>${escapeHtml(s.lastStatus)} ${escapeHtml(STATUS_MAP[s.lastStatus as StatusCode]?.label ?? '')}</b>${
        s.lastJob ? `, ${escapeHtml(s.lastJob)}` : ''
      }.</p>`
    : '';
  const mc = openModal(`<div class="bd-modal last-shift-modal">
    <h2 class="bd-title">📋 ${escapeHtml(S!.mc)} — from ${escapeHtml(shiftName(s))} shift</h2>
    ${status}
    <div class="last-shift-body">${breakdowns}${notes}</div>
    <div class="bd-actions">
      <button type="button" class="btn-ghost-big" data-close>Close</button>
      <button type="button" class="btn-primary-big" data-read>✅ I have read it</button>
    </div>
  </div>`);
  mc.querySelector('[data-close]')?.addEventListener('click', closeModal);
  mc.querySelector('[data-read]')?.addEventListener('click', () => {
    markRead(s);
    closeModal();
    render();
  });
}

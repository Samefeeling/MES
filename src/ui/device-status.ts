// What is wrong with THIS device, said on the device: it cannot reach
// SharePoint, or its clock is out. Both used to be visible only to a
// supervisor who knew to look at the pill in the corner, while the operator
// went on entering a shift nobody else could see, or filing it under the
// wrong half-hour. Also the supervisor's System check behind that pill.
import { clockProblem, clockSkewMs, PLANT_TIME_ZONE } from '../core/clock';
import type { PmdDataLayer } from '../dal';
import { closeModal, escapeHtml, openModal } from './modal';

/** A failed push is tried again after this long before anybody is told. */
export const RETRY_MS = 30_000;

export type MirrorHealth = NonNullable<ReturnType<NonNullable<PmdDataLayer['mirrorHealth']>>>;

export const mirrorFailing = (h: MirrorHealth | null): boolean =>
  !!h && h.writable && h.failAt != null && (h.okAt == null || h.failAt > h.okAt);

const hhmm = (ms: number): string =>
  new Date(ms).toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit', hour12: false });

let failingSince: number | null = null;
let retry: ReturnType<typeof setTimeout> | undefined;

/** Call after every push. `push` sends again (and calls this again). */
export function trackMirror(h: MirrorHealth | null, push: () => void): void {
  clearTimeout(retry);
  if (!mirrorFailing(h)) {
    failingSince = null;
  } else if (failingSince == null) {
    // One failure can be a lift door between the iPad and the Wi-Fi.
    failingSince = h!.failAt!;
    retry = setTimeout(push, RETRY_MS);
    return;
  }
  paintDeviceBanner(h, push);
}

/** The banner over the page: both problems, or nothing. */
export function paintDeviceBanner(h: MirrorHealth | null, push: () => void): void {
  const lines: string[] = [];
  if (failingSince != null && mirrorFailing(h)) {
    lines.push(
      `<span><b>⚠ This device is not reaching SharePoint since ${hhmm(failingSince)}.</b> What you enter is kept on this device — carry on, keep this page open, and tell your supervisor.</span>
       <button type="button" data-device-retry>Try again</button>`,
    );
  }
  const clock = clockProblem();
  if (clock) {
    lines.push(
      `<span><b>🕑 ${escapeHtml(clock)}.</b> Entries would go under the wrong half-hour or shift. Set Date &amp; Time to automatic in the device's settings, then reload this page.</span>`,
    );
  }
  let el = document.getElementById('deviceBanner');
  // The operator sheet sizes itself to the room under the banner.
  const refit = (): void => void window.dispatchEvent(new Event('resize'));
  if (!lines.length) {
    if (el) {
      el.remove();
      refit();
    }
    return;
  }
  if (!el) {
    el = document.createElement('div');
    el.id = 'deviceBanner';
    el.setAttribute('role', 'alert');
    // Beside #app, so it is inside the SharePoint page's full-screen layer.
    document.getElementById('app')?.before(el);
  }
  const was = el.childElementCount;
  el.innerHTML = lines.map((l) => `<div>${l}</div>`).join('');
  if (el.childElementCount !== was) refit();
  el.querySelector<HTMLButtonElement>('[data-device-retry]')?.addEventListener('click', (e) => {
    const b = e.currentTarget as HTMLButtonElement;
    b.disabled = true;
    b.textContent = 'Trying…';
    push();
  });
}

/** SharePoint refuses a filter on a column with no index past this many. */
export const LIST_LIMIT = 5000;
const NEAR_LIMIT = 4000;

/** The supervisor's System check: build, link, clock, and the lists' size. */
export function openSystemCheck(dal: PmdDataLayer, build: string): void {
  const h = dal.mirrorHealth?.() ?? null;
  const skew = clockSkewMs();
  const clock = clockProblem();
  const row = (ok: boolean | null, name: string, text: string): string =>
    `<tr class="${ok === null ? '' : ok ? 'ok' : 'bad'}"><td>${ok === null ? '•' : ok ? '✅' : '⚠'}</td><th>${escapeHtml(name)}</th><td>${escapeHtml(text)}</td></tr>`;
  const link = !h
    ? row(null, 'Live status', 'Demo data — nothing is sent')
    : !h.writable
      ? row(null, 'Live status', 'View-only device: it never sends')
      : mirrorFailing(h)
        ? row(false, 'Live status', `Not sent since ${hhmm(h.failAt!)} — ${h.error}`)
        : row(true, 'Live status', h.okAt ? `Last sent ${hhmm(h.okAt)}` : 'Nothing to send yet');
  const mc = openModal(`<div class="bd-modal sys-check">
    <h2 class="bd-title">🩺 System check</h2>
    <table class="sys-check-tab"><tbody>
      ${row(null, 'Version', build)}
      ${link}
      ${row(!clock, 'Clock', clock || (skew == null ? `Time zone matches ${PLANT_TIME_ZONE}; not compared with a server yet` : `Within ${Math.max(1, Math.ceil(Math.abs(skew) / 1000))} s of SharePoint, time zone matches ${PLANT_TIME_ZONE}`))}
    </tbody></table>
    <h4>SharePoint lists</h4>
    <div data-lists class="bd-sub">${dal.listHealth ? 'Reading…' : 'Demo data — no lists'}</div>
    <div class="bd-actions"><button type="button" class="btn-primary-big" data-close>Close</button></div>
  </div>`);
  mc.querySelector('[data-close]')?.addEventListener('click', closeModal);
  const box = mc.querySelector<HTMLElement>('[data-lists]');
  if (!dal.listHealth || !box) return;
  dal
    .listHealth()
    .then((lists) => {
      const risky = lists.some((l) => l.indexed === false);
      box.innerHTML = `<table class="sys-check-tab"><tbody>${lists
        .map((l) => {
          const n = l.items.toLocaleString('en-AU');
          if (l.indexed === null) return row(null, l.title, `${n} rows · could not read whether ${l.column} is indexed`);
          if (l.indexed) return row(true, l.title, `${n} rows · ${l.column} indexed`);
          return row(
            l.items < NEAR_LIMIT ? null : false,
            l.title,
            `${n} rows · ${l.column} is NOT indexed${l.items >= LIST_LIMIT ? ' — reads by date are refused now' : ''}`,
          );
        })
        .join('')}</tbody></table>${
        risky
          ? `<p class="bd-sub">Past ${LIST_LIMIT.toLocaleString('en-AU')} rows SharePoint refuses to filter a list by a column that is not indexed, and KPIs and past shifts stop loading. Fix: List settings → Indexed columns → Create a new index → the column above. Do it before the list gets there.</p>`
          : ''
      }`;
    })
    .catch((e) => {
      box.textContent = `Could not read the lists: ${(e as Error).message}`;
    });
}

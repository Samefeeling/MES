import { backendWarning, createDataLayer, resolveMangoCsvPath, type PmdDataLayer } from './dal';
import {
  renderOperator,
  operatorPollTick,
  loadSavedOperatorView,
  loadDeviceMachine,
} from './ui/operator';
import { unmountTracePanel } from './ui/trace';
import { createAssemblyDataLayer } from './dal/assembly';
import { showAssembly } from './ui/assembly';
import { renderKpi, unmountKpi } from './ui/kpi';
import { mountDieTab, type MaintTab } from './ui/die';
import { parseSocRoute, socHasDraft, renderSoc, socTick, unmountSoc, type SocRoute } from './ui/soc';
import { socIntakeTick } from './ui/soc-intake';
import { LIVE_TICK_MS } from './core/cadence';
import { renderSocReview } from './ui/soc-review';
import { closeModal, openModal } from './ui/modal';
import {
  IPAD_IDLE_MS,
  PC_IDLE_MS,
  clearSupervisor,
  noteSupervisorActivity,
  supervisorIdle,
  supervisorWaitSec,
  isSupervisor,
  isSupervisorConfigured,
  onSupervisorChange,
  tryEnterSupervisor,
} from './ui/supervisor-auth';
import { toast } from './ui/toast';
import { openSystemCheck, paintDeviceBanner, trackMirror } from './ui/device-status';
import { currentBuildId, replacedStaleBuild, replaceIfStale, startAutoUpdate } from './ui/auto-update';
import { isTupleConfirmed } from './core/confirm';
import { isIpadDevice } from './core/device';
import { syncNewPartDies } from './ui/die-sync';
import { startShiftPlanKeeper } from './ui/shift-plan-keeper';

// Start-up waits for one check: is this the live build, or an old copy a
// cache handed the page? An old copy loads the live build and does not start
// (replaceIfStale, ui/auto-update.ts). Everything below is the app's start,
// kept at its old indentation inside start().
void replaceIfStale().then((replaced) => {
  if (!replaced) start();
});

function start(): void {

const assemblyDal = createAssemblyDataLayer(import.meta.env as Record<string, string>);

const dal: PmdDataLayer = createDataLayer(import.meta.env as Record<string, string>);

// Live-mirror gate: only tuples the worker CONFIRMED on this device
// ("this order runs on this press, by these people" — the ✅ button on
// the operator sheet) are broadcast to PMD_LiveStatus. Wired here, at
// DAL creation, so the gate also covers app start on a non-operator
// page with a stale edit cache.
dal.setLiveGate?.(isTupleConfirmed);

// Which backend got baked in at build time. If this logs "memory" on a
// deployed page, the build was missing VITE_BACKEND=sharepoint — rebuild
// with .env.local set (see docs/known-issues.md).
console.info(
  `[pmd] backend = ${import.meta.env.VITE_BACKEND ?? 'memory'} · site = ${
    import.meta.env.VITE_SITE_URL ?? '(none)'
  } · mango WO CSV = ${
    resolveMangoCsvPath(import.meta.env as Record<string, string>) || '(none)'
  }`,
);

// A build that is not on SharePoint — no .env.local at build time, a mistyped
// VITE_BACKEND — runs on seeded demo data, looks entirely healthy, takes a
// shift's entries and keeps none of them. The console line above is where
// that used to be found out; this says it on the page, across the top, for
// as long as the page is open.
const backendProblem = backendWarning(
  import.meta.env as Record<string, string>,
  import.meta.env.PROD,
);
if (backendProblem) {
  const banner = document.createElement('div');
  banner.id = 'backendBanner';
  banner.setAttribute('role', 'alert');
  banner.textContent = `\u26A0 ${backendProblem}`;
  // Beside #app, so it is inside whatever the host page wraps the app in
  // (the SPFx shell's full-screen layer) rather than behind it.
  const app = document.getElementById('app');
  if (app) app.before(banner);
  else document.body.prepend(banner);
}

// Expose the DAL on window so the smoke-test / diagnoseFields() snippets in
// docs/ work from the browser console — including on the deployed SPFx page,
// which is exactly where field-name mismatches need diagnosing. Internal LOB
// app; callers already have their own SharePoint permissions.
(window as unknown as { __pmdDal: PmdDataLayer }).__pmdDal = dal;


const POLL_MS = 60_000; // §6.2 — active shift refresh
let pollTimer: ReturnType<typeof setInterval> | undefined;

// ---------------------------------------------------------------------
// PMD_LiveStatus mirror — app-lifetime, independent of the active view.
// It used to ride the operator page's poll timer, which route() clears:
// an iPad parked on KPIs/Trace (or mid-navigation) silently stopped
// mirroring its editCache and every other device read stale data. The
// DAL's pushLiveSnapshot no-ops on read-only devices, skips non-authored
// tuples, and carries its own stuck-guard watchdog, so an unconditional
// tick here is safe and cheap.
// The same beat takes in SOC photo readings plant-wide (soc-intake: one
// PMD_SOCRead query, then read.json only for batches still waiting), then
// checks an open SOC page for new SOC data. No timers of their own.
const MIRROR_MS = LIVE_TICK_MS;
function mirrorTick(): void {
  void socIntakeTick(dal).finally(socTick);
  if (!dal.pushLiveSnapshot) return;
  void dal.pushLiveSnapshot()
    .catch(() => {})
    .finally(() => {
      updateMirrorBadge();
      trackMirror(dal.mirrorHealth?.() ?? null, mirrorPush);
    });
}
/** The push alone, for a retry: none of the SOC work of a full tick. */
function mirrorPush(): void {
  void dal.pushLiveSnapshot?.()
    .catch(() => {})
    .finally(() => {
      updateMirrorBadge();
      trackMirror(dal.mirrorHealth?.() ?? null, mirrorPush);
    });
}
// The clock is held against SharePoint's as soon as it has answered.
setTimeout(() => paintDeviceBanner(dal.mirrorHealth?.() ?? null, mirrorPush), 8000);
setInterval(mirrorTick, MIRROR_MS);
// Immediate catch-up push when the iPad wakes / the tab regains focus —
// Safari throttles or suspends interval timers in the background, so the
// first tick after a wake could otherwise be a minute away.
let lastWakePushMs = 0;
function pushMirrorOnWake(): void {
  if (document.visibilityState !== 'visible') return;
  if (Date.now() - lastWakePushMs < 10_000) return;
  lastWakePushMs = Date.now();
  mirrorTick();
}
document.addEventListener('visibilitychange', pushMirrorOnWake);
window.addEventListener('focus', pushMirrorOnWake);
window.addEventListener('pageshow', pushMirrorOnWake);

/**
 * Mirror-health badge: build id + this device's last successful
 * live-mirror push (or its failure). "One iPad never gets its data onto
 * SharePoint" was invisible on the device itself — an old build id, a
 * 👁 view-only tag, or a red ⚠ each name the problem directly. Lives as
 * a small FIXED pill in the bottom-right corner and only while
 * supervisor mode is on: it's an admin diagnostic, not something the
 * operators should be reading (they used to ask what "synchronising"
 * meant on the old top-bar status).
 */
function updateMirrorBadge(): void {
  let el = document.getElementById('mirrorBadge');
  if (!el) {
    el = document.createElement('button');
    el.setAttribute('type', 'button');
    el.id = 'mirrorBadge';
    el.addEventListener('click', () => openSystemCheck(dal, currentBuildId()));
    // Beside #app: the SharePoint page's full-screen layer hides the body.
    const app = document.getElementById('app');
    if (app) app.after(el);
    else document.body.appendChild(el);
  }
  el.style.display = isSupervisor() ? '' : 'none';
  if (!isSupervisor()) return;
  const stale = replacedStaleBuild();
  // ↻: this page started on an old cached copy and swapped in the live build.
  const build = currentBuildId().slice(-5) + (stale ? ' ↻' : '');
  const note = stale ? ` · a cache served old build ${stale} at start; replaced with this one` : '';
  const h = dal.mirrorHealth ? dal.mirrorHealth() : null;
  const hhmm = (ms: number): string =>
    new Date(ms).toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit', hour12: false });
  if (!h) {
    el.textContent = `${build}`;
    el.className = 'mb-idle';
    el.title = `Build ${currentBuildId()}${note}`;
    return;
  }
  if (!h.writable) {
    el.textContent = `${build} 👁`;
    el.className = 'mb-idle';
    el.title = `Build ${currentBuildId()}${note} · view-only device (no supervisor signed in) — never mirrors`;
  } else if (h.failAt != null && (h.okAt == null || h.failAt > h.okAt)) {
    el.textContent = `${build} ⚠ ${hhmm(h.failAt)}`;
    el.className = 'mb-bad';
    el.title = `Build ${currentBuildId()}${note} · live-mirror push FAILED at ${hhmm(h.failAt)}: ${h.error}`;
  } else if (h.okAt != null) {
    el.textContent = `${build} ⇅ ${hhmm(h.okAt)}`;
    el.className = 'mb-ok';
    el.title = `Build ${currentBuildId()}${note} · live mirror last pushed ${hhmm(h.okAt)}`;
  } else {
    el.textContent = `${build} ⇅ —`;
    el.className = 'mb-idle';
    el.title = `Build ${currentBuildId()}${note} · no mirror push yet this session`;
  }
}
updateMirrorBadge();

interface Route {
  view: 'operator' | 'tool' | 'kpi' | 'assembly' | 'dispatch' | 'soc' | 'soc-review';
  /** #/soc/<press>/<die>?part=&job= — the SOC page of one die on one press. */
  soc?: SocRoute;
  machineCode?: string;
  /** Which page of Maint: the die board, the machine board or the team. */
  maintTab?: MaintTab;
  /** Die to auto-open in the Tool board's drilldown, from a
   *  `#/tool/die/<dieNumber>` deep link (the operator sheet's Die# pill). */
  openDie?: string;
}

function parseRoute(): Route {
  const h = window.location.hash || '#/';
  // Keep the old #/trace URL working for saved bookmarks, but the page is
  // now the dedicated Tool board rather than a three-view Trace shell.
  // Maint is the old Tool page grown into three: Tool (dies), Machine and
  // Team. #/tool and #/trace stay working for saved bookmarks and the
  // operator sheet's Die# deep link.
  if (h.startsWith('#/maint') || h.startsWith('#/tool') || h.startsWith('#/trace')) {
    // Deep link from the operator sheet: open this die's drilldown once the
    // board has loaded.
    const d = /^#\/(?:tool|maint\/tool)\/die\/(.+)$/.exec(h);
    const tab = /^#\/maint\/(machine|team)\b/.exec(h)?.[1] as MaintTab | undefined;
    return { view: 'tool', maintTab: tab ?? 'tool', openDie: d ? decodeURIComponent(d[1]) : undefined };
  }
  if (h.startsWith('#/soc/review')) return { view: 'soc-review' };
  if (h.startsWith('#/soc/')) {
    const soc = parseSocRoute(h);
    if (soc) return { view: 'soc', soc };
  }
  if (h.startsWith('#/assembly')) return { view: 'assembly' };
  if (h.startsWith('#/dispatch')) return { view: 'dispatch' };
  if (h.startsWith('#/kpi')) return { view: 'kpi' };
  const m = /^#\/op\/(.+)$/.exec(h);
  if (m) return { view: 'operator', machineCode: decodeURIComponent(m[1]) };
  return { view: 'operator' };
}

// The top-nav links are baked into the SPFx shell's static HTML (in the
// .sppkg), so a shell packaged before a view was added (e.g. KPIs) won't
// show its link. Re-render the nav from the app on boot so new views are
// reachable after `npm run deploy` alone — no .sppkg rebuild / IT needed.
// The same boot pass also strips chrome an OLD shell may still carry
// (the retired ☁ status pill lives in already-deployed static HTML).
function ensureNav(): void {
  document.getElementById('ss')?.remove();
  // Short title — the full "PMD Operator Sheet" ate half a phone's top
  // bar. Set from JS so the already-deployed SPFx shell (which bakes the
  // long title into its static HTML) shortens without an .sppkg rebuild.
  const pt = document.getElementById('pt');
  if (pt) {
    // The build's commit beside the title: which code this screen runs.
    // Supervisors only (the nav is redrawn when supervisor mode turns on or
    // off): operators have no use for it.
    const commit = typeof __BUILD_COMMIT__ === 'string' ? __BUILD_COMMIT__ : '';
    const branch = typeof __BUILD_BRANCH__ === 'string' ? __BUILD_BRANCH__ : '';
    const id = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : '';
    const built = id && /^[0-9a-z]+$/.test(id) ? new Date(parseInt(id, 36)) : null;
    pt.textContent = 'MES';
    if (commit && isSupervisor()) {
      const tag = document.createElement('small');
      tag.className = 'build-tag';
      tag.textContent = commit;
      tag.title = `Build ${commit}${branch ? ` (${branch})` : ''}${built ? `, built ${built.toLocaleString('en-AU')}` : ''}`;
      pt.append(' ', tag);
    }
  }
  const nav = document.querySelector('.top-nav');
  if (!nav) return;
  const sv = isSupervisor();
  nav.innerHTML =
    // Each nav link gets a leading glyph so the row reads as a
    // consistent icon column on the SPFx top bar. Operator was a bare
    // word — visually shorter and lower, which made the icons of the
    // other links land below its baseline. ✏️ matches the "filling in
    // the sheet" mental model the operator already has.
    '<a href="#/" data-nav data-view="operator">\u{270F}\u{FE0F} PMD</a>' +
    '<a href="#/assembly" data-nav data-view="assembly">Assembly</a>' +
    // Dispatch is a supervisor's page: the link is there only while signed
    // in. The page itself also refuses anybody else (the frame's DispatchGate),
    // which is what a bookmarked #/dispatch meets.
    (sv ? '<a href="#/dispatch" data-nav data-view="dispatch">\u{1F69A} Dispatch</a>' : '') +
    '<a href="#/maint" data-nav data-view="tool">\u{1F6E0} Maint</a>' +
    '<a href="#/kpi" data-nav data-view="kpi">\u{1F4CA} KPIs</a>' +
    `<button type="button" class="nav-btn sv-toggle${sv ? ' on' : ''}" data-supervisor title="${
      sv ? 'Supervisor mode is on — tap to sign out' : 'Sign in as supervisor to unlock signed-off shifts'
    }">${sv ? '🔒 Supervisor (on)' : '🔓 Supervisor'}</button>`;
  nav
    .querySelector<HTMLButtonElement>('[data-supervisor]')
    ?.addEventListener('click', onSupervisorClick);
  markNav();
}

// Which of the four the reader is looking at. The top bar is the only chrome
// the whole application shares, so it is the only honest place to say where
// you are — and once it says so, an inner page repeating its own name in a
// band of its own is a second title bar for nothing. Assembly dropped exactly
// that band, so this has to be right for the board to still be identifiable.
function markNav(): void {
  const view = parseRoute().view;
  for (const link of document.querySelectorAll<HTMLAnchorElement>(
    '.top-nav a[data-view]',
  )) {
    if (link.dataset.view === view) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}

function onSupervisorClick(): void {
  if (isSupervisor()) {
    // Already signed in — confirm sign-out (cheap one-liner, no full modal).
    if (window.confirm('Sign out of Supervisor mode?')) {
      clearSupervisor();
      toast('Signed out of Supervisor mode', 'ok');
    }
    return;
  }
  if (!isSupervisorConfigured()) {
    toast(
      'Supervisor sign-in is unavailable — set VITE_SUPERVISOR_PASSWORD and rebuild',
      'err',
    );
    return;
  }
  const waiting = (): boolean => {
    const sec = supervisorWaitSec();
    if (sec) toast(`Too many wrong passwords — try again in ${sec < 60 ? `${sec} s` : `${Math.ceil(sec / 60)} min`}`, 'err');
    return sec > 0;
  };
  if (waiting()) return;
  promptSupervisorPassword((pwd) => {
    if (tryEnterSupervisor(pwd)) toast('Supervisor mode on', 'ok');
    else if (!waiting()) toast('Wrong password', 'err');
  });
}

function promptSupervisorPassword(cb: (password: string) => void): void {
  openModal(`<div class="bd-modal sv-login">
    <h3 class="bd-title">🔒 Supervisor sign-in</h3>
    <p class="bd-sub">Enter the supervisor password to enable Unlock and other supervisor actions for this session. You are signed out after the next Sign Off &amp; Save, or when the device is not used for ${(isIpadDevice() ? IPAD_IDLE_MS : PC_IDLE_MS) / 60_000} minutes.</p>
    <input type="password" data-pwd class="sv-pwd-input" placeholder="Password" autofocus autocomplete="off">
    <div class="bd-actions">
      <button type="button" class="btn-ghost-big" data-mod="cancel">Cancel</button>
      <button type="button" class="btn-primary-big" data-mod="ok">Sign in</button>
    </div>
  </div>`);
  const inp = document.querySelector<HTMLInputElement>('[data-pwd]')!;
  const submit = (): void => {
    const value = inp.value;
    closeModal();
    cb(value);
  };
  document
    .querySelector<HTMLButtonElement>('[data-mod="cancel"]')!
    .addEventListener('click', () => closeModal());
  document
    .querySelector<HTMLButtonElement>('[data-mod="ok"]')!
    .addEventListener('click', submit);
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submit();
  });
}

// Supervisor mode ends by itself on a device nobody has touched for a while
// (15 min on an iPad, 60 on a PC). The time runs on while the iPad sleeps, so
// it is checked on waking and before the first touch counts as activity.
// Signing out redraws the page: an open dialog or a SOC being edited holds it.
function endIdleSupervisor(): boolean {
  const limit = isIpadDevice() ? IPAD_IDLE_MS : PC_IDLE_MS;
  if (!supervisorIdle(limit)) return false;
  if (socHasDraft() || document.getElementById('modal')?.classList.contains('open')) return false;
  clearSupervisor();
  toast(`Supervisor mode ended — not used for ${limit / 60_000} min`, 'warn');
  return true;
}
for (const ev of ['pointerdown', 'keydown'] as const) {
  document.addEventListener(
    ev,
    () => {
      if (!endIdleSupervisor()) noteSupervisorActivity();
    },
    { capture: true, passive: true },
  );
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') endIdleSupervisor();
});
setInterval(endIdleSupervisor, 60_000);
endIdleSupervisor();

// Re-render the nav (and any operator-view chrome that depends on the
// mode flag) whenever supervisor mode toggles, so the button label and
// the lock-banner Unlock visibility stay in sync.
onSupervisorChange(() => {
  // Signing out on Dispatch leaves for the board: the page is a supervisor's
  // and its link has just gone from the bar.
  if (!isSupervisor() && parseRoute().view === 'dispatch') {
    window.location.hash = '#/assembly';
  }
  ensureNav();
  // The bottom-right mirror-health pill is supervisor-only diagnostics —
  // show/hide it with the mode.
  updateMirrorBadge();
  // The lock banner inside the operator view caches its render decision
  // on the supervisor state too. Re-route to re-render the active view.
  void route();
});

// True only for the very first route() of this page load. A hash present
// THEN is whatever URL the page was (re)opened with — a stale bookmark,
// the SPFx wrapper's baked link, or a pre-switch URL — not a press the
// worker just tapped, so the device's own memory may override it. Every
// later route() is user navigation and the hash is honoured as-is.
let initialNav = true;

async function route(): Promise<void> {
  const firstNav = initialNav;
  initialNav = false;
  // Stop an embedded KPI Live Status poll before replacing #app. KPI will
  // mount a fresh panel if the destination is #/kpi/live.
  unmountTracePanel();
  unmountKpi();
  unmountSoc();
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = undefined;
  }
  try {
    const r = parseRoute();
    markNav();
    // Assembly and Dispatch are the two pages of one planning frame.
    const planning = r.view === 'assembly' || r.view === 'dispatch';
    showAssembly(planning, r.view === 'dispatch' ? 'dispatch' : 'assembly');
    if (planning) {
      document.body.className = 'shift-day';
      return;
    }
    if (r.view === 'soc' || r.view === 'soc-review') {
      document.body.className = 'shift-day';
      const app = document.getElementById('app')!;
      if (r.view === 'soc') await renderSoc(dal, app, r.soc!);
      else await renderSocReview(dal, app);
    } else if (r.view === 'tool') {
      document.body.className = 'shift-day';
      const app = document.getElementById('app')!;
      app.innerHTML = '<div class="die-host"></div>';
      await mountDieTab(dal, app.querySelector<HTMLElement>('.die-host')!, r.openDie, r.maintTab);
    } else if (r.view === 'kpi') {
      await renderKpi(dal, assemblyDal);
    } else {
      let mc = r.machineCode ?? '';
      // The press this device was last WORKING on: the per-tab state
      // (exact, survives an in-tab reload) first, then the per-device
      // localStorage memory (survives Safari killing the tab and asset
      // redeploys — the auto-updater never touches localStorage).
      const remembered = loadSavedOperatorView()?.mc || loadDeviceMachine();
      if (!mc) {
        // Operator nav link is bare `#/`. Prefer the remembered press so
        // a KPI→Operator round-trip (or a fresh tab on a floor iPad)
        // doesn't drop the worker on machines[0]. First machine only
        // when this device has no memory at all (fresh device).
        const machines = await dal.listMachines();
        const rememberedValid =
          !!remembered && machines.some((m) => m.machineCode === remembered);
        mc = rememberedValid ? remembered : machines[0]?.machineCode ?? '';
        if (mc) {
          window.location.hash = `#/op/${encodeURIComponent(mc)}`;
          return; // hashchange re-enters route()
        }
      } else if (firstNav && remembered && remembered !== mc) {
        // Page (re)opened with an explicit #/op/<press> that is NOT the
        // press this device last worked on — a stale bookmark or the URL
        // from before a dropdown switch. The device's memory wins so a
        // redeploy/reload can never flip a floor iPad onto the wrong
        // press mid-shift; tapping the Machine dropdown still switches
        // freely (that path is user navigation and updates the memory).
        const machines = await dal.listMachines();
        if (machines.some((m) => m.machineCode === remembered)) {
          window.location.hash = `#/op/${encodeURIComponent(remembered)}`;
          return; // hashchange re-enters route()
        }
      }
      await renderOperator(dal, mc);
      pollTimer = setInterval(operatorPollTick, POLL_MS);
    }
  } catch (e) {
    // No top-bar status pill any more (operators kept asking what
    // "synchronising" meant); comms health is the supervisor-only
    // bottom-right mirror badge, and route failures land here.
    console.error(e);
  }
}

// Excel→Planning sync runs server-side via Power Automate now —
// PMD_Schedule_master is too heavy for in-browser Graph reads
// (10MB+, VLOOKUPs, macros → 504 every time). The flow keeps
// PMD_Planning fresh on a schedule; the app just reads it.
// See docs/DEPLOYMENT.md § C.

window.addEventListener('hashchange', () => void route());
document.getElementById('refreshBtn')?.addEventListener('click', () => void route());

ensureNav();
trackTopBarHeight();
void route();

/**
 * Keep --topbar-h at the fixed top bar's real height on every page, so what
 * pins itself under the bar (the KPI toolbar, the operator grid's header
 * rows) sits right below it even when the bar wraps onto two lines.
 */
function trackTopBarHeight(): void {
  const bar = document.querySelector<HTMLElement>('.top');
  if (!bar) return;
  const set = (): void => document.body.style.setProperty('--topbar-h', `${bar.offsetHeight}px`);
  set();
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(set).observe(bar);
  else window.addEventListener('resize', set);
}

// New parts in Planning.csv onto their dies (PMD_ProductDieColor), once per
// page load and after the first view is up. Written only from a device that
// writes — an iPad, or with a supervisor signed in; anywhere else the parts
// are only listed on the Tool page.
setTimeout(() => {
  syncNewPartDies(dal, { write: isIpadDevice() || isSupervisor() }).catch((e) =>
    console.warn('[pmd] new-part die check failed:', e),
  );
}, 5000);

// Each shift's plan of record (PMD_ShiftPlan) for Schedule Adherence: written
// an hour before the shift, kept up with Planning.csv while it runs (what is
// left of the shift only), and two months kept — from a device that writes,
// as above.
startShiftPlanKeeper(dal, () => isIpadDevice() || isSupervisor());

// Poll for new deploys and self-update the iPad clients without a manual
// cache clear (which was wiping the SharePoint auth session).
startAutoUpdate();
} // start()

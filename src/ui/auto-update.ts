// Self-update for the iPad clients.
//
// The app ships with fixed asset filenames (assets/index.js/.css) so the
// browser caches them under a stable URL forever. Manually forcing an update
// meant clearing browser data on the iPad — which also wiped the SharePoint
// auth session and forced a re-login. This module removes that chore:
//
//   1. The build bakes a unique __BUILD_ID__ into the bundle and writes the
//      same id to assets/version.json (see vite.config.ts).
//   2. The running app polls version.json (cache-busted, so it always sees the
//      freshly-deployed file) and compares it to its own baked id.
//   3. When they differ, a new build is live. It refreshes the browser's cache
//      entry for its own fixed asset URLs (fetch cache:'reload'), then reloads.
//      This works in the SPFx Web-part host too, where the shell loads
//      assets/index.js at a fixed URL baked in the .sppkg: refreshing that
//      exact cache entry means the reload's request for it gets the NEW code
//      without any .sppkg change. localStorage is never touched, so the auth
//      session (and the operator's editCache) survive.

// Baked in at build time; 'dev' under vitest / a non-defined build.
const BUILD_ID = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev';

/** The build id baked into THIS running bundle. Shown in the mirror-health
 *  badge so the floor can tell at a glance whether an iPad is on the
 *  current deploy or stuck on a cached bundle. */
export function currentBuildId(): string {
  return BUILD_ID;
}

// How often to check for a new deploy. 3 min is frequent enough that a fresh
// build reaches the floor within a few minutes, cheap enough to be invisible.
const CHECK_MS = 3 * 60_000;

/** The index.css URL that sits next to a given index.js URL, preserving any
 *  query / fragment. Pure so it can be unit-tested. */
export function siblingCssUrl(jsUrl: string): string {
  return jsUrl.replace(/index\.js(\?|#|$)/, 'index.css$1');
}

/** URL of the deployed version.json, resolved next to this script (assets/).
 *  Built by string concat rather than `new URL(literal, import.meta.url)` so
 *  Vite doesn't inline it as a bundled asset — we need a live network read. */
function versionUrl(cacheBust: number): string {
  let dir = '';
  try {
    dir = import.meta.url.replace(/[^/]*$/, ''); // strip 'index.js' → assets/
  } catch {
    /* import.meta.url unavailable — fall back to a document-relative path */
  }
  return `${dir}version.json?cb=${cacheBust}`;
}

// ---- the start-up check -------------------------------------------------
//
// The bundle's URL is fixed (assets/index.js), so whatever sits between the
// page and SharePoint — the browser's memory or disk cache, a service worker,
// a proxy — can hand a reload an OLD copy of it. Ctrl+F5 skips those caches,
// which is why it "brings the features back", and nothing the page does
// before a reload is sure to reach every one of them.
//
// So the bundle checks itself as it starts, before anything is drawn: it
// reads version.json past every cache, and if the live build is not the one
// it carries, it loads the live build from a URL no cache has ever seen
// (index.js?v=<build>&r=<now>) and does not start. The fresh copy runs the
// same check, finds itself current, and starts. Cache behaviour no longer
// matters.

/** How long start-up waits for version.json before starting anyway. */
const START_CHECK_MS = 4000;

interface HealMark {
  /** The build the fresh copy was loaded for. */
  to: string;
  /** The stale build a cache served first. */
  from: string;
}
type HealWindow = Window & { __pmdHeal?: HealMark };

/**
 * The URL to load `build` from instead of the cached `url`: the same file
 * with a query no cache can hold. Pure so it can be unit-tested.
 */
export function freshAssetUrl(url: string, build: string, nonce: string): string {
  const m = /^([^?#]*)/.exec(url);
  return `${m ? m[1] : url}?v=${encodeURIComponent(build)}&r=${encodeURIComponent(nonce)}`;
}

/**
 * What start-up should do, given this bundle's build, the live build and a
 * heal already under way in this window. Pure so it can be unit-tested.
 * - 'start': this bundle is current (or nothing better is known) — run it.
 * - 'heal':  a cache served an old bundle — load the live one instead.
 * A copy loaded by a heal always starts, even if it is still not the live
 * build (a cache that ignores the query): one attempt, never a loop.
 */
export function startDecision(own: string, live: string | null, healing: HealMark | undefined): 'start' | 'heal' {
  if (own === 'dev' || !live || live === own) return 'start';
  return healing?.to === live ? 'start' : 'heal';
}

async function liveBuild(): Promise<string | null> {
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = setTimeout(() => ctl?.abort(), START_CHECK_MS);
  try {
    const res = await fetch(versionUrl(Date.now()), { cache: 'no-store', signal: ctl?.signal });
    if (!res.ok) return null;
    const data = (await res.json()) as { build?: string };
    return typeof data.build === 'string' && data.build ? data.build : null;
  } catch {
    return null; // offline, slow, or not deployed: start what we have
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Run at start-up, before the app draws anything. Resolves true when this
 * bundle is stale and the live build has been loaded in its place — the
 * caller must then not start. Never rejects.
 */
export async function replaceIfStale(): Promise<boolean> {
  if (BUILD_ID === 'dev') return false;
  const live = await liveBuild();
  const w = window as HealWindow;
  if (startDecision(BUILD_ID, live, w.__pmdHeal) === 'start') {
    if (live && live !== BUILD_ID) {
      console.warn(`[pmd] still build ${BUILD_ID} after loading ${live} fresh — a cache ignores the query; starting anyway`);
    }
    return false;
  }
  let js = '';
  try {
    js = import.meta.url;
  } catch {
    return false;
  }
  if (!/^https?:/i.test(js)) return false;
  const nonce = Date.now().toString(36);
  w.__pmdHeal = { to: live!, from: BUILD_ID };
  console.warn(`[pmd] a cache served build ${BUILD_ID}; the live build is ${live} — loading it`);
  // The stylesheet the host linked is as stale as the script: point it at
  // the live build's copy too.
  const cssHref = freshAssetUrl(siblingCssUrl(js), live!, nonce);
  const links = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')).filter((l) =>
    /\/assets\/index\.css(\?|#|$)/.test(l.href),
  );
  if (links.length) for (const l of links) l.href = cssHref;
  else {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = cssHref;
    document.head.appendChild(link);
  }
  const script = document.createElement('script');
  script.type = 'module';
  script.src = freshAssetUrl(js, live!, nonce);
  document.body.appendChild(script);
  return true;
}

/** When this copy was loaded because a cache served an old one: the old build's id. */
export function replacedStaleBuild(): string | null {
  const mark = (window as HealWindow).__pmdHeal;
  return mark && mark.to === BUILD_ID ? mark.from : null;
}

let pendingBuild: string | null = null;
let started = false;
let applying = false;

// We may auto-reload at most ONCE per target build per tab session. If the
// reload comes back still running the OLD bundle — SharePoint / the CDN is
// still serving the stale asset for its fixed URL — reloading again would
// just loop forever ("page keeps refreshing"). Remembering which build we
// last reloaded toward, in sessionStorage (survives the reload, clears when
// the tab closes), breaks that loop: we try once, and if it didn't take we
// stop and let the version badge prompt a manual refresh.
const RELOAD_KEY = 'pmd.autoUpdate.reloadedFor';

/** Whether an auto-reload should fire for `pending`, given the build we last
 *  reloaded toward this session. False once we've already reloaded for this
 *  exact build (the loop-breaker). Pure so it can be unit-tested. */
export function shouldAutoReload(
  pending: string | null,
  alreadyReloadedFor: string,
): boolean {
  return !!pending && pending !== alreadyReloadedFor;
}

function reloadedFor(): string {
  try {
    return sessionStorage.getItem(RELOAD_KEY) ?? '';
  } catch {
    return '';
  }
}
function rememberReload(build: string): void {
  try {
    sessionStorage.setItem(RELOAD_KEY, build);
  } catch {
    /* private mode / storage disabled — the `applying` flag still guards
       against a same-load double reload; we just can't survive the reload */
  }
}

/** An operator is mid-entry — don't yank the page out from under them. */
function isTyping(): boolean {
  const el = document.activeElement;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
}

/**
 * Refresh the browser's HTTP-cache entry for THIS bundle's own asset URLs.
 *
 * In the SPFx Web-part host the shell loads assets/index.js at a fixed URL
 * baked into the .sppkg — a plain reload just re-requests that cached URL and
 * gets the OLD code (why a manual cache-clear was needed). `fetch(url,
 * {cache:'reload'})` bypasses the cache for the request AND rewrites the cache
 * entry with the fresh response, so the subsequent reload's request for the
 * same fixed URL is served the NEW code. We refresh the exact URL this module
 * was loaded from (import.meta.url = the loader's cache key) plus its sibling
 * CSS, so it matches whatever URL — query or not — the shell used.
 */
async function refreshAssetCaches(): Promise<void> {
  let js = '';
  try {
    js = import.meta.url;
  } catch {
    return; // no module URL (classic script host) — nothing we can refresh
  }
  if (!js || !/^https?:/i.test(js)) return;
  await purgeStoredCopies();
  await Promise.allSettled([
    fetch(js, { cache: 'reload' }),
    fetch(siblingCssUrl(js), { cache: 'reload' }),
  ]);
}

/**
 * Whether a stored request URL is one of this app's own files (its JS, CSS,
 * version.json, the Assembly board's files), given the folder this bundle
 * was loaded from (`…/SiteAssets/pmd/assets/`). Pure so it can be unit-tested.
 */
export function isAppAssetUrl(url: string, assetDir: string): boolean {
  const root = assetDir.replace(/assets\/?$/i, '').split(/[?#]/)[0].toLowerCase();
  const u = url.split(/[?#]/)[0].toLowerCase();
  return !!root && u.startsWith(root) && /\.(js|css|json)$/.test(u);
}

/**
 * Delete this app's files from the origin's Cache Storage.
 *
 * Cache Storage is where a service worker keeps the responses it answers
 * with — SharePoint registers its own on the site. A service worker sits in
 * front of every normal load and survives a restart; Ctrl+F5 goes round it
 * but never updates what it keeps. An old copy of index.js kept there would
 * come back on every normal open, the start-up check included, since that
 * old copy predates it. Deleting our own entries — never SharePoint's —
 * leaves the service worker nothing old of ours to answer with. Logs what it
 * found: that line is also the evidence of where the old copy came from.
 */
export async function purgeStoredCopies(): Promise<number> {
  if (typeof caches === 'undefined') return 0;
  let dir = '';
  try {
    dir = import.meta.url.replace(/[^/]*$/, '');
  } catch {
    return 0;
  }
  if (!/^https?:/i.test(dir)) return 0;
  let removed = 0;
  try {
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const req of await cache.keys()) {
        if (!isAppAssetUrl(req.url, dir)) continue;
        if (await cache.delete(req)) {
          removed++;
          console.warn(`[pmd] removed a stored copy of ${req.url} from Cache Storage "${name}"`);
        }
      }
    }
  } catch (e) {
    console.warn('[pmd] Cache Storage could not be read:', e);
  }
  return removed;
}

/** Apply a detected update, but only at a moment that won't interrupt data
 *  entry. editCache is persisted to localStorage so a reload never loses work;
 *  this guard just avoids reloading while a finger is on a field. */
function maybeReload(): void {
  if (applying) return;
  if (!document.hidden && isTyping()) return;
  // Already reloaded once toward this exact build and we're STILL on the old
  // one → the new asset hasn't propagated. Don't loop; wait for a manual
  // refresh (or the next, different build).
  if (!shouldAutoReload(pendingBuild, reloadedFor())) return;
  applying = true;
  rememberReload(pendingBuild!);
  // Refresh the fixed-URL asset cache entries FIRST (see refreshAssetCaches),
  // then reload — the reload's request for the same fixed URL is now served
  // the fresh code. Works for both the SPFx Web-part host (fixed URL in the
  // shell) and a plain index.html host (fixed URL in the markup).
  void refreshAssetCaches().finally(() => window.location.reload());
}

async function check(): Promise<void> {
  try {
    const res = await fetch(versionUrl(Date.now()), { cache: 'no-store' });
    if (!res.ok) return;
    const data = (await res.json()) as { build?: string };
    if (data.build && data.build !== BUILD_ID) {
      pendingBuild = data.build;
      maybeReload();
    }
  } catch {
    /* offline, or version.json not deployed yet — retry next tick */
  }
}

// ---- the hourly refresh ------------------------------------------------
//
// Every screen reloads itself once an hour, so a page left open all day (a
// wall screen, a supervisor's KPI tab) shows this hour's data and the
// current build without anybody pressing refresh. It waits for a quiet
// moment: not while a field has focus, a dialog is open, or someone touched
// the screen in the last two minutes — it asks again every minute until then.

/** Minutes between refreshes: `VITE_AUTO_REFRESH_MINUTES` (0 turns it off), else 60. */
export function refreshMinutes(raw: string | undefined): number {
  const n = Number(raw);
  return raw !== undefined && raw.trim() !== '' && Number.isFinite(n) && n >= 0 ? n : 60;
}

/** How long the screen must have been left alone before it may reload. */
export const QUIET_MS = 2 * 60_000;

/**
 * May the hourly refresh reload now? Pure so it can be unit-tested: due when
 * `every` ms have passed since the page loaded, and only at a quiet moment.
 */
export function refreshDue(
  now: number,
  loadedAt: number,
  lastActivity: number,
  every: number,
  busy: boolean,
  hidden: boolean,
): boolean {
  if (every <= 0 || now - loadedAt < every || busy) return false;
  return hidden || now - lastActivity >= QUIET_MS;
}

/** A field with focus or an open dialog, here or in a same-origin frame (the Assembly board). */
function busyScreen(doc: Document = document, depth = 0): boolean {
  const el = doc.activeElement;
  if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el as HTMLElement).isContentEditable)) return true;
  if (doc.querySelector('dialog[open], [role="dialog"], [aria-modal="true"], .modal-backdrop, .modal-overlay')) return true;
  if (depth > 2) return false;
  for (const frame of Array.from(doc.querySelectorAll('iframe'))) {
    try {
      const inner = frame.contentDocument;
      if (inner && busyScreen(inner, depth + 1)) return true;
    } catch {
      /* another origin: nothing to see */
    }
  }
  return false;
}

let lastActivity = Date.now();
const ACTIVITY = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
const watched = new WeakSet<Document>();

/** Count touches in the page and in any same-origin frame. */
function watchActivity(doc: Document = document): void {
  if (watched.has(doc)) return;
  watched.add(doc);
  const mark = (): void => {
    lastActivity = Date.now();
  };
  for (const type of ACTIVITY) doc.addEventListener(type, mark, { capture: true, passive: true });
}

function startHourlyRefresh(): void {
  const every = refreshMinutes(import.meta.env?.VITE_AUTO_REFRESH_MINUTES as string | undefined) * 60_000;
  if (every <= 0) return;
  const loadedAt = Date.now();
  watchActivity();
  setInterval(() => {
    for (const frame of Array.from(document.querySelectorAll('iframe'))) {
      try {
        if (frame.contentDocument) watchActivity(frame.contentDocument);
      } catch {
        /* another origin */
      }
    }
    if (applying || !refreshDue(Date.now(), loadedAt, lastActivity, every, busyScreen(), document.hidden)) return;
    applying = true;
    void refreshAssetCaches().finally(() => window.location.reload());
  }, 60_000);
}

/**
 * Start polling for new deploys. Safe to call once at boot. Checks on a timer,
 * whenever the tab regains focus/visibility (iPad woken / app foregrounded),
 * and applies a pending update when a field is blurred or the tab is hidden.
 */
export function startAutoUpdate(): void {
  if (started) return;
  started = true;
  setInterval(() => void check(), CHECK_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void check();
    else maybeReload(); // tab hidden → safe moment to apply
  });
  window.addEventListener('focus', () => void check());
  window.addEventListener('focusout', () => maybeReload());
  void check();
  startHourlyRefresh();
  // Once per start, after the page is up: no old copy of ours left where a
  // service worker could answer the next normal open with it.
  setTimeout(() => void purgeStoredCopies(), 5000);
}

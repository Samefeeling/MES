// Supervisor mode — a session-scoped auth gate for unlock + admin actions.
// The shared password is compile-time configuration. There is deliberately
// no fallback: deployments must set VITE_SUPERVISOR_PASSWORD and rebuild.
// The "auth" is intentionally light — this is an internal LOB app on a
// trusted SharePoint site, and the gate exists to stop operators from
// accidentally tapping Unlock rather than to replace server-side access
// control.

const KEY = 'pmd_supervisor_mode';

/** Supervisor mode ends by itself after this long without a touch. The floor
 *  iPads are shared: one left signed in is everybody's supervisor. An office
 *  PC is one person's, so it is given longer. */
export const IPAD_IDLE_MS = 15 * 60_000;
export const PC_IDLE_MS = 60 * 60_000;
const ACTIVE_KEY = 'pmd_supervisor_active';

/** Wrong passwords in a row before the sign-in waits, and how long: half a
 *  minute, doubling with each further one up to ten. Kept on the device, so
 *  a reload does not start it over. */
const FREE_TRIES = 5;
const TRIES_KEY = 'pmd_supervisor_tries';

function readTries(): { wrong: number; until: number } {
  try {
    const t = JSON.parse(localStorage.getItem(TRIES_KEY) ?? '{}') as { wrong?: number; until?: number };
    return { wrong: Number(t.wrong) || 0, until: Number(t.until) || 0 };
  } catch {
    return { wrong: 0, until: 0 };
  }
}

function writeTries(t: { wrong: number; until: number } | null): void {
  try {
    if (t) localStorage.setItem(TRIES_KEY, JSON.stringify(t));
    else localStorage.removeItem(TRIES_KEY);
  } catch {
    /* no storage: every try stands alone */
  }
}

/** Seconds until another password is taken; 0 when one may be tried now. */
export function supervisorWaitSec(now: number = Date.now()): number {
  // A clock set back must not lock the sign-in for hours.
  const left = Math.min(readTries().until - now, 10 * 60_000);
  return left > 0 ? Math.ceil(left / 1000) : 0;
}

/** Something was done on the page: the idle time starts over. */
export function noteSupervisorActivity(now: number = Date.now()): void {
  try {
    if (sessionStorage.getItem(KEY) === '1') sessionStorage.setItem(ACTIVE_KEY, String(now));
  } catch {
    /* nothing to keep */
  }
}

/** Has supervisor mode been left alone longer than `limitMs`? */
export function supervisorIdle(limitMs: number, now: number = Date.now()): boolean {
  try {
    if (sessionStorage.getItem(KEY) !== '1') return false;
    const at = Number(sessionStorage.getItem(ACTIVE_KEY));
    return at > 0 && now - at > limitMs;
  } catch {
    return false;
  }
}

function configuredPassword(): string | undefined {
  const value = (import.meta.env as Record<string, string | undefined>)
    .VITE_SUPERVISOR_PASSWORD;
  return value && value.trim() ? value : undefined;
}

type Listener = () => void;
const listeners = new Set<Listener>();

export function isSupervisor(): boolean {
  try {
    return sessionStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function clearSupervisor(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* private mode / blocked — nothing to clear */
  }
  notify();
}

/** Whether this build has a usable supervisor password configured. */
export function isSupervisorConfigured(): boolean {
  return configuredPassword() !== undefined;
}

export function tryEnterSupervisor(password: string): boolean {
  const expected = configuredPassword();
  if (!expected || supervisorWaitSec() > 0) return false;
  if (password !== expected) {
    const wrong = readTries().wrong + 1;
    const over = wrong - FREE_TRIES;
    writeTries({ wrong, until: over < 0 ? 0 : Date.now() + Math.min(30_000 * 2 ** over, 10 * 60_000) });
    return false;
  }
  try {
    sessionStorage.setItem(KEY, '1');
    // Storage can be blocked (private mode / policy) or can silently refuse
    // the write. Never report a successful login when the very next
    // isSupervisor() check remains false.
    if (sessionStorage.getItem(KEY) !== '1') return false;
  } catch {
    return false;
  }
  writeTries(null);
  noteSupervisorActivity();
  notify();
  return true;
}

/** Subscribe to mode changes. Returns an unsubscribe function. */
export function onSupervisorChange(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function notify(): void {
  for (const fn of listeners) fn();
}

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  IPAD_IDLE_MS,
  noteSupervisorActivity,
  supervisorIdle,
  supervisorWaitSec,
  isSupervisor,
  isSupervisorConfigured,
  tryEnterSupervisor,
} from '../src/ui/supervisor-auth';

/** Browser storage, as far as the gate uses it. */
function storage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const held = new Map<string, string>();
  return {
    getItem: (k) => held.get(k) ?? null,
    setItem: (k, v) => void held.set(k, v),
    removeItem: (k) => void held.delete(k),
  };
}

afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
  vi.useRealTimers();
  delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
  vi.unstubAllEnvs();
});

describe('supervisor session gate', () => {
  it('is disabled when the build has no configured password', () => {
    vi.stubEnv('VITE_SUPERVISOR_PASSWORD', '');
    expect(isSupervisorConfigured()).toBe(false);
    expect(tryEnterSupervisor('any-value')).toBe(false);
  });

  it('returns false when browser storage refuses the session', () => {
    vi.stubEnv('VITE_SUPERVISOR_PASSWORD', 'test-supervisor-password');
    (globalThis as { sessionStorage?: unknown }).sessionStorage = {
      getItem: (): null => null,
      setItem: (): never => {
        throw new Error('storage blocked');
      },
      removeItem: (): void => {},
    };
    expect(tryEnterSupervisor('test-supervisor-password')).toBe(false);
    expect(isSupervisor()).toBe(false);
  });

  it('reports success only after the session marker round-trips', () => {
    vi.stubEnv('VITE_SUPERVISOR_PASSWORD', 'test-supervisor-password');
    (globalThis as { sessionStorage?: unknown }).sessionStorage = storage();
    expect(isSupervisorConfigured()).toBe(true);
    expect(tryEnterSupervisor('wrong-password')).toBe(false);
    expect(tryEnterSupervisor('test-supervisor-password')).toBe(true);
    expect(isSupervisor()).toBe(true);
  });

  it('ends after the idle time, counted from the last touch', () => {
    vi.stubEnv('VITE_SUPERVISOR_PASSWORD', 'pw');
    vi.useFakeTimers({ now: new Date(2026, 10, 16, 10, 0) });
    (globalThis as { sessionStorage?: unknown }).sessionStorage = storage();
    expect(supervisorIdle(IPAD_IDLE_MS)).toBe(false);
    tryEnterSupervisor('pw');
    vi.advanceTimersByTime(IPAD_IDLE_MS - 1000);
    expect(supervisorIdle(IPAD_IDLE_MS)).toBe(false);
    noteSupervisorActivity();
    vi.advanceTimersByTime(IPAD_IDLE_MS - 1000);
    expect(supervisorIdle(IPAD_IDLE_MS)).toBe(false);
    vi.advanceTimersByTime(2000);
    expect(supervisorIdle(IPAD_IDLE_MS)).toBe(true);
  });

  it('makes a run of wrong passwords wait, the right one included, and forgets them once in', () => {
    vi.stubEnv('VITE_SUPERVISOR_PASSWORD', 'pw');
    vi.useFakeTimers({ now: new Date(2026, 10, 16, 10, 0) });
    (globalThis as { sessionStorage?: unknown }).sessionStorage = storage();
    (globalThis as { localStorage?: unknown }).localStorage = storage();
    for (let i = 0; i < 4; i++) tryEnterSupervisor('no');
    expect(supervisorWaitSec()).toBe(0);
    tryEnterSupervisor('no');
    expect(supervisorWaitSec()).toBe(30);
    expect(tryEnterSupervisor('pw')).toBe(false);
    vi.advanceTimersByTime(30_000);
    tryEnterSupervisor('no');
    expect(supervisorWaitSec()).toBe(60);
    vi.advanceTimersByTime(60_000);
    expect(tryEnterSupervisor('pw')).toBe(true);
    expect(supervisorWaitSec()).toBe(0);
  });
});

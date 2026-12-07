import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadRecentTemps, rememberTemp, saveRecentTemp, tempChoices, RECENT_TEMPS_MAX } from '@/features/assembly/recentTemps';

describe('temps added before', () => {
  beforeEach(() => {
    const held = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => held.get(k) ?? null,
      setItem: (k: string, v: string) => void held.set(k, v),
      clear: () => held.clear(),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('puts the latest first, once, however it is capitalised, and keeps at most a dozen', () => {
    expect(rememberTemp(['Linkon', 'Gabrial'], 'gabrial ')).toEqual(['gabrial', 'Linkon']);
    const many = Array.from({ length: 20 }, (_, i) => `T${i}`);
    expect(rememberTemp(many, 'New')).toHaveLength(RECENT_TEMPS_MAX);
    expect(rememberTemp(['A'], '  ')).toEqual(['A']);
  });

  it('offers the dialog’s own temps first, then the remembered ones, none already on the order', () => {
    expect(tempChoices([['Linkon'], ['gabrial', 'LINKON', 'Sam']], ['sam'])).toEqual(['Linkon', 'gabrial']);
  });

  it('is kept in this browser', () => {
    expect(loadRecentTemps()).toEqual([]);
    saveRecentTemp('Linkon');
    saveRecentTemp('Gabrial');
    expect(loadRecentTemps()).toEqual(['Gabrial', 'Linkon']);
    localStorage.setItem('assembly.recentTemps', '{broken');
    expect(loadRecentTemps()).toEqual([]);
  });
});

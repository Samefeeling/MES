import { describe, expect, it } from 'vitest';
import type { SocEvent } from '../src/core/soc';
import { lastChange } from '../src/core/soc/last-change';

const ev = (o: Partial<SocEvent>): SocEvent => ({ socTitle: 'T', state: 'Saved', changes: [], setBy: '', supervisor: '', spUser: '', ...o }) as SocEvent;

describe('lastChange', () => {
  it('takes the newest event that changed a value, passing over approvals and failed saves', () => {
    const lc = lastChange(
      [
        ev({ type: 'AIRead', at: '2026-12-11T15:41:00', setBy: 'Danny', changes: [{ key: 'Barrel_Z1', from: 220, to: 225 }] }),
        ev({ type: 'AIRead', at: '2026-12-15T14:15:00', setBy: 'Tony Lee', changes: [{ key: 'Barrel_Z1', from: 225, to: 230 }, { key: 'ms:Hold @B1.HOLD', from: null, to: '5' }] }),
        ev({ type: 'Approve', at: '2026-12-15T16:00:00', supervisor: 'Sup', changes: [] }),
        ev({ type: 'Adjust', at: '2026-12-15T17:00:00', state: 'Failed', changes: [{ key: 'Barrel_Z2', from: 1, to: 2 }] }),
        ev({ type: 'Adjust', at: '2026-12-16T09:00:00', socTitle: 'other', changes: [{ key: 'Barrel_Z3', from: 1, to: 2 }] }),
      ],
      'T',
    );
    expect(lc?.at).toBe('2026-12-15 14:15');
    expect(lc?.by).toBe('Tony Lee');
    // a box filled for the first time is not highlighted as a difference
    expect([...lc!.from]).toEqual([['Barrel_Z1', 225]]);
  });
  it('is null with nothing changed', () => {
    expect(lastChange([ev({ type: 'Approve', at: '2026-12-15T16:00:00' })], 'T')).toBeNull();
  });
});

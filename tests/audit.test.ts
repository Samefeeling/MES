import { afterEach, describe, expect, it } from 'vitest';
import { auditFigures, correctionsOf, figureChanges, type AuditEntry } from '../src/core/audit';
import { SharePointDataLayer } from '../src/dal/sharepoint';
import { FakeSharePoint } from './fake-sharepoint';
import type { ProductionRecord } from '../src/types';

const rec = (slotIndex: number, more: Partial<ProductionRecord>): ProductionRecord =>
  ({ slotIndex, statusCode: '', rejectCount: 0, ...more }) as ProductionRecord;

const before = auditFigures(
  [rec(0, { statusCode: 'R', countStart: 0, countEnd: 100, operator: 'A' }), rec(1, { statusCode: 'R', rejectCount: 3 })],
  4,
);

const entry = (more: Partial<AuditEntry>): AuditEntry => ({
  at: '2026-11-16T01:00:00.000Z',
  action: 'Unlock',
  machineCode: '1600T',
  shiftId: '2026-11-15-Day',
  jobNumber: 'J1',
  who: 'Sue',
  reason: 'Wrong count',
  figures: before,
  device: 'd1',
  ...more,
});

describe('the correction log', () => {
  it('works Good out as the sheet does, and names what moved', () => {
    expect(before).toMatchObject({ good: 397, reject: 3, timeline: 'RR··············' });
    const after = { ...before, countEnd: 90, good: 357, timeline: 'RB··············' };
    expect(figureChanges(before, after)).toBe('Good 397 → 357 · Count End 100 → 90 · Machine status, 1 half-hour');
    expect(figureChanges(before, before)).toBe('');
  });

  it('pairs an unlock with the sign-off after it, and leaves one still open', () => {
    const list = correctionsOf([
      entry({ at: '2026-11-16T03:00:00.000Z' }),
      entry({ at: '2026-11-16T01:00:00.000Z' }),
      entry({ at: '2026-11-16T02:00:00.000Z', action: 'Re-sign' }),
      entry({ at: '2026-11-16T04:00:00.000Z', action: 'Re-sign', jobNumber: 'J2' }),
    ]);
    expect(list.map((c) => [c.unlock.at.slice(11, 13), c.resign?.at.slice(11, 13) ?? null])).toEqual([['03', null], ['01', '02']]);
  });

  it('reads two lines of the same instant in the order they were written', () => {
    expect(correctionsOf([entry({}), entry({ action: 'Re-sign' })])[0].resign).not.toBeNull();
  });

  describe('over the wire', () => {
    let restore: () => void = () => {};
    afterEach(() => restore());

    it('makes its list on the first unlock, and reads the rows back', async () => {
      const site = new FakeSharePoint();
      restore = site.install();
      const dal = new SharePointDataLayer({ siteUrl: site.siteUrl });
      const span = { from: '2026-11-16T00:00:00.000Z', to: '2026-11-17T00:00:00.000Z' };
      expect(await dal.listAudit(span)).toEqual([]);
      await dal.addAudit(entry({}));
      await dal.addAudit(entry({ at: '2026-11-18T01:00:00.000Z' }));
      expect(site.rows('PMD_AuditLog')).toHaveLength(2);
      expect(await dal.listAudit(span)).toEqual([entry({})]);
    });
  });
});

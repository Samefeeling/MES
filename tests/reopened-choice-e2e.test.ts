/**
 * A Reopened column made as a Choice of Yes / No — which looks set to
 * "Yes/No" on screen, but refuses true/false ("Cannot convert a primitive
 * value to the expected type 'Edm.String'"). The flag goes in as the words,
 * a reopen reaches every device, re-signing clears it, and no sign-off
 * warns about it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SharePointDataLayer } from '../src/dal/sharepoint';
import type { ProductionRecord } from '../src/types';
import { FakeSharePoint } from './fake-sharepoint';
import { rec } from './helpers';

const NOW = new Date(2026, 10, 16, 10, 5, 0);
const SHIFT = '2026-11-16-Day';
const PRESS = '850T';
const JOB = 'SFM507001';

const site = new FakeSharePoint()
  .seed('PMD_Machine', [{ Title: '850T', 'IsActive_x003a_Yes_x002f_No': true, DisplayOrder: 1 }])
  .seed('PMD_Operator', [{ Title: 'Tony Lee', Shift: 'Day', Position: 'Operator', Supervisor: 'Jeff Penn' }])
  .seed('PMD_RejectCategories')
  .seed('PMD_BreakdownMaster')
  .seed('PMD_Planning', [
    {
      JobHead_JobNum: JOB,
      JobHead_PartNum: '7911FR',
      JobHead_PartDescription: 'Encore shell',
      JobHead_ProdQty: 500,
      Calculated_RemainingQty: 400,
      QTYperHour: 60,
      StartDateTime: '2026-11-16T07:00:00Z',
      Due_Date: '2026-11-20T00:00:00Z',
      Duration: 8,
    },
  ])
  .seed('PMD_ManualOrders')
  .seed('PMD_Production')
  .seed('PMD_LiveStatus')
  .seed('PMD_Rejects')
  .seed('PMD_BreakDownlog')
  .seed('PMD_ShiftPlan')
  .seed('PMD_ProductDieColor')
  .seed('PMD_DieMaster')
  .columnType('PMD_Production', 'Reopened', 'Choice', 'No');

const device = (writes: boolean): SharePointDataLayer => new SharePointDataLayer({ siteUrl: site.siteUrl, canWrite: () => writes });
const slot = (slotIndex: number, extra: Partial<ProductionRecord> = {}): ProductionRecord =>
  rec({ machineCode: PRESS, shiftId: SHIFT, jobNumber: JOB, slotIndex, statusCode: 'R', ...extra });

let uninstall: () => void;
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  uninstall = site.install();
});
afterAll(() => {
  uninstall();
  vi.useRealTimers();
});

describe('a Reopened column that is a Choice of Yes / No', () => {
  it('signs off with No, reopens with Yes for every device, re-signs with No — and never warns', async () => {
    const ipad = device(true);
    await ipad.upsertProductionRecord(slot(0, { operator: 'Tony Lee', supervisor: 'Jeff Penn', countStart: 0, countEnd: 100, qcBy: 'Tony Lee' }));
    await ipad.lockShift(PRESS, SHIFT, 'Jeff Penn', 'Tony Lee', JOB);
    expect(site.rows('PMD_Production')).toMatchObject([{ Reopened: 'No', CountEnd: 100 }]);
    expect(ipad.takeWriteWarnings()).toEqual([]);

    await device(true).unlockShift(PRESS, SHIFT, JOB);
    expect(site.rows('PMD_Production')).toMatchObject([{ Reopened: 'Yes' }]);

    const other = device(true);
    const open = await other.listProduction({ machineCode: PRESS, shiftId: SHIFT });
    expect(open.length).toBeGreaterThan(0);
    expect(open.every((r) => r.reopened)).toBe(true);
    await other.lockShift(PRESS, SHIFT, 'Jeff Penn', 'Tony Lee', JOB);
    expect(site.rows('PMD_Production')).toMatchObject([{ Reopened: 'No' }]);
    expect(other.takeWriteWarnings()).toEqual([]);

    const after = await device(false).listProduction({ machineCode: PRESS, shiftId: SHIFT });
    expect(after.every((r) => r.locked && !r.reopened)).toBe(true);
    expect(site.unanswered).toEqual([]);
  });
});

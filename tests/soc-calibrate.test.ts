import { describe, expect, it } from 'vitest';
import layoutsJson from '../src/dal/soc-layouts.json';
import type { SocEvent, SocRecord, SocStandard } from '../src/core/soc';
import type { SocLayouts } from '../src/core/soc-layout';
import { changesWithoutReason, completeStandard, isHmiRecord, paperAgreement, reasonsOf, socAnalysisSheets } from '../src/core/soc-calibrate';
import { colName, writeXlsx } from '../src/core/xlsx-write';
import { readXlsxSheet, xlsxSheetNames } from '../src/core/xlsx';

const L = layoutsJson as unknown as SocLayouts;
const rec = (id: string, date: string, kind: 'photo' | 'paper', values: Record<string, unknown>, ms: Record<string, [string, string]> = {}): SocRecord =>
  ({
    recordId: id, die: '901', press: 'Batt1', retired: false, date, setBy: 'A', product: 'P', material: 'PP', sourceLink: '',
    kind: kind === 'photo' ? 'SOC-T' : 'Sheet', template: kind === 'photo' ? 'Battenfeld screen photos' : 'Battenfeld SETTING SHEET',
    values, ms,
  }) as unknown as SocRecord;
const std = (values: Record<string, unknown>): SocStandard =>
  ({ title: '901|Batt1|BASE', die: '901', press: 'Batt1', partNum: '', status: 'Provisional', revision: 1, product: 'P', values, ms: {}, equip: {}, basisRecord: '', sheetDate: '2026-12-01', setBy: '', verifiedBy: '', verifiedDate: '', toConfirm: '', notes: '', lastEventId: '' }) as unknown as SocStandard;
const ev = (p: Partial<SocEvent>): SocEvent => ({ id: 'e', type: 'AIRead', die: '901', press: 'Batt1', partNum: '', at: '2026-12-10T08:00', state: 'Done', changes: [], reasonCode: '', reason: '', sourceRecord: '', setBy: 'A', ...p }) as SocEvent;

describe('SOC standard calibration', () => {
  it('tells photos from paper', () => {
    expect(isHmiRecord(rec('a', '2026-01-01', 'photo', {}))).toBe(true);
    expect(isHmiRecord(rec('b', '2026-01-01', 'paper', {}))).toBe(false);
  });

  it('takes a paper value only when two or more sheets agree on it', () => {
    const p = paperAgreement([
      rec('p1', '2015-01-01', 'paper', { Inj1_SPD: 50, Temp_Zone3: 220 }),
      rec('p2', '2016-01-01', 'paper', { Inj1_SPD: 50 }),
      rec('p3', '2017-01-01', 'paper', { Inj1_SPD: 60 }),
    ]);
    expect(p.values).toEqual({ Inj1_SPD: 50 });
    expect(p.count.Inj1_SPD).toBe(2);
  });

  it('fills an empty box from photos first, then agreeing paper, else leaves it empty', () => {
    const records = [
      rec('h1', '2026-11-01', 'photo', { Temp_Zone1: 200, Inj1_SPD: 55 }),
      rec('p1', '2015-01-01', 'paper', { Temp_Zone2: 210, Temp_Zone3: 220, Inj1_SPD: 40 }),
      rec('p2', '2016-01-01', 'paper', { Temp_Zone2: 210, Inj1_SPD: 40 }),
    ];
    const got = completeStandard(std({ Cooling: 20 }), records, []);
    expect(got.std.values.Temp_Zone1).toBe(200);
    expect(got.std.values.Inj1_SPD).toBe(55); // the photo wins over two agreeing sheets
    expect(got.std.values.Temp_Zone2).toBe(210);
    expect(got.std.values.Temp_Zone3).toBeUndefined(); // one sheet only
    expect(got.from.Temp_Zone1).toMatch(/^photos 2026-11-01/);
    expect(got.from.Temp_Zone2).toBe('2 paper sheets agree');
  });

  it('lists photo changes that replaced a value and have no reason yet', () => {
    const a = ev({ id: 'a', changes: [{ key: 'Inj1_SPD', from: 50, to: 55 } as never] });
    const fillOnly = ev({ id: 'b', changes: [{ key: 'Inj2_SPD', from: null, to: 30 } as never] });
    expect(changesWithoutReason([a, fillOnly]).map((e) => e.id)).toEqual(['a']);
    const r = ev({ id: 'r', type: 'Reason', sourceRecord: 'a', reasonCode: 'Quality problem', reason: 'short shot', at: '2026-12-10T09:00', setBy: 'B' });
    expect(changesWithoutReason([a, fillOnly, r])).toEqual([]);
    expect(reasonsOf([a, r]).get('a')).toEqual({ code: 'Quality problem', text: 'short shot', by: 'B', at: '2026-12-10T09:00' });
  });
});

describe('analysis workbook', () => {
  it('writes an .xlsx that reads back', async () => {
    expect([colName(0), colName(25), colName(26), colName(701)]).toEqual(['A', 'Z', 'AA', 'ZZ']);
    const bytes = writeXlsx([
      { name: 'Ranges', rows: [['Box', 'Min'], ['B1.X', 1.5], ['a & <b>', null]] },
      { name: 'Two', rows: [['x']] },
    ]);
    expect(await xlsxSheetNames(bytes)).toEqual(['Ranges', 'Two']);
    expect(await readXlsxSheet(bytes, 'Ranges')).toEqual([['Box', 'Min'], ['B1.X', '1.5'], ['a & <b>']]);
  });

  it('has standards with sources, changes with delta and reason, readings and ranges per press and box', () => {
    const records = [
      rec('h1', '2026-11-01', 'photo', { Temp_Zone1: 200 }),
      rec('h2', '2026-10-01', 'photo', { Temp_Zone1: 205 }),
      rec('h3', '2026-09-01', 'photo', { Temp_Zone1: 210 }),
    ];
    const a = ev({ id: 'a', changes: [{ key: 'Temp_Zone1', from: 210, to: 200 } as never] });
    const r = ev({ id: 'r', type: 'Reason', sourceRecord: 'a', reasonCode: 'Quality problem', reason: 'flash' });
    const sheets = socAnalysisSheets(L, { standards: [std({})], records, events: [a, r] });
    expect(sheets.map((s) => s.name)).toEqual(['Standards', 'Changes', 'Readings', 'Ranges']);
    const [standards, changes, readings, ranges] = sheets.map((s) => s.rows);
    const src = standards[0].indexOf('Source');
    expect(standards.slice(1).some((row) => row[src] === 'photos 2026-11-01')).toBe(true);
    expect(changes).toHaveLength(2); // the Reason event is not a change of its own
    const h = changes[0];
    expect(changes[1][h.indexOf('Delta')]).toBe(-10);
    expect(changes[1][h.indexOf('Reason')]).toBe('flash');
    expect(readings).toHaveLength(4);
    const box = readings[1][readings[0].indexOf('Box')];
    const row = ranges.find((x) => x[1] === box)!;
    expect(row[ranges[0].indexOf('Readings')]).toBe(3);
    expect(row[ranges[0].indexOf('Median')]).toBe(205);
    expect(row[ranges[0].indexOf('Window from')]).toBe('photo records');
  });
});

import { describe, expect, it } from 'vitest';
import {
  applyChanges,
  equipKey,
  labelOf,
  otherRecordsOf,
  pressRank,
  recordDevices,
  checkSave,
  dewPoint,
  historyRows,
  instructionsFor,
  markWindows,
  msKey,
  newSocEventId,
  nextStandard,
  otherPressCounts,
  parseSocInput,
  parseSocTitle,
  photoBatchFolder,
  pickSoc,
  processWindows,
  readProposals,
  searchRecords,
  socDieKey,
  socDiff,
  socPresses,
  socTitle,
  splitMsText,
  standardForPart,
  standardFromRecord,
  type SocRecord,
  type SocStandard,
} from '../src/core/soc';
import { importMayReplace, standardFromRow, standardToRow, eventFromRow, eventToRow } from '../src/dal/soc-export';
import { MemoryDataLayer } from '../src/dal/memory';
import { nextInstructionTitle } from '../src/core/soc';
import { SocConflictError } from '../src/dal/types';

function rec(p: Partial<SocRecord>): SocRecord {
  return {
    recordId: 'r', die: '212', press: '850T', retired: false, date: '2026-01-01', kind: 'Sheet', setBy: '',
    product: 'Viva Seat', material: '', sourceLink: '', template: '', values: {}, units: {}, ms: {}, flags: {}, notes: '',
    ...p,
  };
}

function std(p: Partial<SocStandard>): SocStandard {
  return {
    title: '212|850T|BASE', die: '212', press: '850T', partNum: '', status: 'Provisional', revision: 1, product: '',
    values: {}, ms: {}, equip: {}, basisRecord: '', sheetDate: '', setBy: '', verifiedBy: '', verifiedDate: '',
    toConfirm: '', notes: '', lastEventId: '', ...p,
  };
}

describe('SOC keys', () => {
  it('reads every spelling of a die number as one die', () => {
    expect(socDieKey('DIE-0212')).toBe('212');
    expect(socDieKey('Die 212')).toBe('212');
    expect(socDieKey(' 212 ')).toBe('212');
    expect(socDieKey('212a')).toBe('212A');
  });
  it('titles BASE and part standards', () => {
    expect(socTitle('212', '850T')).toBe('212|850T|BASE');
    expect(socTitle('212', '850T', ' g0877 ')).toBe('212|850T|G0877');
    expect(parseSocTitle('212|850T|BASE')).toEqual({ die: '212', press: '850T', partNum: '' });
    expect(parseSocTitle('old row')).toBeNull();
  });
  it('never lists the retired 650T as a press', () => {
    expect(socPresses(['550T', '650T', '850T'])).toEqual(['550T', '850T']);
  });
});

describe('pickSoc — lookup order', () => {
  const base = std({});
  const part = std({ title: '212|850T|G1', partNum: 'G1', status: 'Approved' });
  const other = std({ title: '212|Batt1|BASE', press: 'Batt1' });
  const records = [rec({ recordId: 'a', date: '2025-01-01' }), rec({ recordId: 'b', date: '2026-02-01', kind: 'SOC-T' })];

  it('takes the part standard first', () => {
    expect(pickSoc({ press: '850T', partNum: 'g1', standards: [base, part], records }).source).toBe('part');
  });
  it('falls back to BASE for a part without its own', () => {
    const c = pickSoc({ press: '850T', partNum: 'G2', standards: [base, part], records });
    expect(c.source).toBe('base');
    expect(c.standard?.title).toBe('212|850T|BASE');
  });
  it('falls back to the newest record of this press', () => {
    const c = pickSoc({ press: '850T', partNum: '', standards: [other], records });
    expect(c.source).toBe('record');
    expect(c.record?.recordId).toBe('b');
  });
  it('never takes another press', () => {
    const c = pickSoc({ press: '850T', partNum: '', standards: [other], records: [rec({ press: '650T' })] });
    expect(c.source).toBe('none');
  });
  it('skips superseded standards', () => {
    expect(pickSoc({ press: '850T', partNum: '', standards: [std({ status: 'Superseded' })], records: [] }).source).toBe('none');
  });
});

describe('diff, windows and the save check', () => {
  it('lists only what changed, numbers compared as numbers', () => {
    const a = { values: { Inj1_SPD: 30, Cooling: '90', Material: 'PP' }, ms: { 'Injection > Mode': ['STEP'] as [string] } };
    const b = { values: { Inj1_SPD: 32, Cooling: 90, Material: 'PP', VP_Pos: 180 }, ms: { 'Injection > Mode': ['SLOPE'] as [string] } };
    const d = socDiff(a, b);
    expect(d.map((c) => c.key)).toEqual(['Inj1_SPD', 'VP_Pos', msKey('Injection > Mode')]);
    const applied = applyChanges(std(a), d);
    expect(applied.values.Inj1_SPD).toBe(32);
    expect(applied.ms['Injection > Mode'][0]).toBe('SLOPE');
  });
  it('builds the 5–95 % window from this press only', () => {
    const rs = [10, 12, 14, 16, 18].map((v, i) => rec({ recordId: String(i), values: { Inj1_SPD: v } }));
    rs.push(rec({ recordId: 'x', press: '650T', values: { Inj1_SPD: 99 } }));
    const w = processWindows(rs, '850T');
    expect(w.Inj1_SPD.n).toBe(5);
    expect(w.Inj1_SPD.hi).toBeLessThan(18.01);
    const m = markWindows([{ key: 'Inj1_SPD', from: 14, to: 40 }, { key: 'Inj1_SPD', from: 14, to: 15 }], w);
    expect(m.map((c) => c.outOfWindow)).toEqual([true, false]);
  });
  it('needs a reason outside the window, and a supervisor to approve it', () => {
    const changes = [{ key: 'Inj1_SPD', from: 14, to: 40, outOfWindow: true }];
    expect(checkSave({ changes, supervisor: false, setBy: 'Karl' }).problems).toHaveLength(1);
    const ok = checkSave({ changes: [{ ...changes[0], reason: 'short shot' }], supervisor: false, setBy: 'Karl' });
    expect(ok.problems).toEqual([]);
    expect(ok.needsApproval).toBe(true);
    expect(checkSave({ changes: [{ ...changes[0], reason: 'x' }], supervisor: true, setBy: 'Karl' }).needsApproval).toBe(false);
  });
  it('refuses a cross-press apply without confirmation and reason — no supervisor needed to save', () => {
    const r = checkSave({ changes: [], supervisor: false, setBy: 'Karl', crossPress: { fromPress: '650T', confirmed: false, reason: '' } });
    expect(r.problems).toHaveLength(2);
    const ok = checkSave({ changes: [], supervisor: false, setBy: 'Karl', crossPress: { fromPress: '650T', confirmed: true, reason: 'moved from 650T' } });
    expect(ok.problems).toEqual([]);
  });
  it('asks who set the press', () => {
    expect(checkSave({ changes: [], supervisor: true, setBy: ' ' }).problems).toHaveLength(1);
  });
});

describe('standards and history', () => {
  it('starts a draft from a record of another press and says where from', () => {
    const d = standardFromRecord(rec({ press: '650T', recordId: '650T/x', values: { Inj1_SPD: 5 } }), '212', '850T', '');
    expect(d.title).toBe('212|850T|BASE');
    expect(d.fromPress).toBe('650T');
    expect(d.status).toBe('Provisional');
  });
  it('copies a standard for a part', () => {
    const p = standardForPart(std({ id: 4, etag: '"3"', status: 'Approved', revision: 5 }), 'g1');
    expect(p).toMatchObject({ title: '212|850T|G1', partNum: 'G1', status: 'Provisional', revision: 0 });
    expect(p.id).toBeUndefined();
  });
  it('bumps the revision and approves only when asked', () => {
    const n = nextStandard(std({ revision: 2 }), { eventId: 'E', approve: false, approver: '', at: '2026-12-08T10:00:00' });
    expect(n).toMatchObject({ revision: 3, status: 'Provisional', lastEventId: 'E' });
    const a = nextStandard(std({ revision: 2 }), { eventId: 'E', approve: true, approver: 'Sam', at: '2026-12-08T10:00:00' });
    expect(a).toMatchObject({ status: 'Approved', verifiedBy: 'Sam', verifiedDate: '2026-12-08' });
  });
  it('writes one history row per change with the change reason first', () => {
    const rows = historyRows(
      { id: 'E1', socTitle: '212|850T|G1', die: '212', press: '850T', partNum: 'G1', at: 't', setBy: 'Karl', reason: 'general' },
      [{ key: 'Inj1_SPD', from: 30, to: 32, reason: 'flash' }, { key: 'Cooling', from: null, to: 90 }],
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ scope: 'PART', field: 'Inj1_SPD', oldValue: '30', newValue: '32', reason: 'flash' });
    expect(rows[1]).toMatchObject({ oldValue: '', reason: 'general' });
  });
  it('makes sortable, device-tagged event ids', () => {
    expect(newSocEventId(new Date(2026, 11, 8, 9, 5, 7), 'ipad-abc123')).toBe('SOC-20261208-090507-abc123');
  });
});

describe('helpers', () => {
  it('parses typed input', () => {
    expect(parseSocInput(' 12,5 ')).toBe(12.5);
    expect(parseSocInput('STEP')).toBe('STEP');
    expect(parseSocInput('')).toBeNull();
  });
  it('works out the dew point', () => {
    expect(dewPoint(20, 50)).toBeCloseTo(9.3, 1);
    expect(dewPoint(null, 50)).toBeNull();
  });
  it('puts MUST instructions of this press first and keeps other presses apart', () => {
    const mk = (press: string, priority: string) => ({ title: '', die: '212', press, partNum: '', priority, category: '', instruction: priority, source: '', date: '', active: true });
    const r = instructionsFor([mk('', 'INFO'), mk('850T', 'MUST'), mk('650T', 'MUST')], '850T', '');
    expect(r.here.map((i) => i.priority)).toEqual(['MUST', 'INFO']);
    expect(r.other).toHaveLength(1);
  });
  it('searches records, the retired press included', () => {
    const rs = [rec({ recordId: '1', press: '650T', retired: true, die: '65' }), rec({ recordId: '2', die: '212' }), rec({ recordId: '3', die: '2120' })];
    expect(searchRecords(rs, { q: '65' }).map((r) => r.recordId)).toEqual(['1']);
    expect(searchRecords(rs, { q: '212' }).map((r) => r.recordId)).toEqual(['2']);
    expect(searchRecords(rs, { q: '65', includeRetired: false })).toEqual([]);
    expect(otherPressCounts(rs, '850T')).toEqual([{ press: '650T', count: 1, latest: '2026-01-01', retired: true }]);
  });
  it('names a photo batch folder without characters SharePoint refuses', () => {
    expect(photoBatchFolder({ die: '212', press: '850T', at: new Date(2026, 11, 9, 8), jobNumber: 'SFM506888', setter: 'Karl #1' })).toBe(
      'Photos/212/850T/2026-12-09 SFM506888 Karl 1',
    );
  });
  it('turns a reading into proposals against the standard', () => {
    const p = readProposals(std({ values: { Inj1_SPD: 30, Cooling: 90 } }), {
      batchId: 'B', recordId: 'r', die: '212', press: '850T', readAt: '', reader: 'x',
      record: { fields: { ToolNum: '212', Inj1_SPD: 32, Cooling: 90 }, machine_specific: ['Injection > Mode = STEP'] },
    });
    expect(p.map((c) => [c.key, c.to])).toEqual([['Inj1_SPD', 32], [msKey('Injection > Mode'), 'STEP']]);
  });
});

describe('SOC rows', () => {
  it('round-trips a standard through a list row', () => {
    const s0 = std({ values: { Inj1_SPD: 30, Material: 'PP' }, ms: { 'A > B': ['1', 's'] }, lastEventId: 'E', revision: 3 });
    const row = standardToRow(s0, new Set(['Inj1_SPD']));
    expect(row.Inj1_SPD).toBe('30');
    expect(row.Material).toBeUndefined();
    const back = standardFromRow(row);
    expect(back.values).toEqual(s0.values);
    expect(back.ms).toEqual(s0.ms);
    expect(back.revision).toBe(3);
  });
  it('reads a pre-app row as Legacy from its columns', () => {
    const s0 = standardFromRow({ Title: 'Viva 212', ToolNum: '212', Machine: '850T', Inj1_SPD: 30 });
    expect(s0.status).toBe('Legacy');
    expect(s0.values.Inj1_SPD).toBe(30);
  });
  it('lets an import replace only untouched standards', () => {
    expect(importMayReplace(std({}))).toBe(true);
    expect(importMayReplace(std({ status: 'Approved' }))).toBe(false);
    expect(importMayReplace(std({ lastEventId: 'E' }))).toBe(false);
  });
  it('round-trips an event', () => {
    const e = eventFromRow(eventToRow(eventFromRow({ Title: 'E1', Type: 'Adjust', ChangesJson: '[{"key":"A","from":1,"to":2}]', AirTemp: 21.5, NeedsApproval: 'Yes' })));
    expect(e).toMatchObject({ id: 'E1', type: 'Adjust', airTemp: 21.5, needsApproval: true });
    expect(e.changes).toEqual([{ key: 'A', from: 1, to: 2 }]);
  });
});

describe('memory backend SOC', () => {
  it('saves with the etag and refuses a stale one', async () => {
    const dal = new MemoryDataLayer();
    const b = await dal.getSocBundle('212', '850T');
    const cur = pickSoc(b).standard!;
    expect(cur.title).toBe('212|850T|BASE');
    const ev = eventFromRow({ Title: 'E1', Type: 'Adjust', Die: '212', Press: '850T', SOCTitle: cur.title });
    const next = applyChanges(cur, [{ key: 'Inj1_SPD', from: cur.values.Inj1_SPD, to: 33 }]);
    const r1 = await dal.saveSoc({ event: ev, history: [], standard: next });
    expect(r1.standard!.etag).not.toBe(cur.etag);
    await expect(dal.saveSoc({ event: { ...ev, id: 'E2' }, history: [], standard: next })).rejects.toBeInstanceOf(SocConflictError);
    const again = await dal.getSocBundle('212', '850T');
    expect(pickSoc(again).standard!.values.Inj1_SPD).toBe(33);
  });
  it('has no 650T standard but finds its records by search', async () => {
    const dal = new MemoryDataLayer();
    const b = await dal.getSocBundle('65', '850T');
    expect(b.standards).toEqual([]);
    expect(b.otherPressRecords.some((o) => o.press === '650T' && o.retired)).toBe(true);
    const found = await dal.searchSocRecords({ q: '65' });
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((r) => r.press === '650T' && r.retired)).toBe(true);
  });
  it('refuses to save a standard for the retired press', async () => {
    const dal = new MemoryDataLayer();
    const ev = eventFromRow({ Title: 'E9', Type: 'Adjust' });
    await expect(dal.saveSoc({ event: ev, history: [], standard: std({ title: '65|650T|BASE', press: '650T' }) })).rejects.toThrow(/retired/);
  });
});

describe('operator photo folder', () => {
  it('is one folder per die, press, shift and job', async () => {
    const { operatorPhotoFolder, operatorBatchId } = await import('../src/core/soc');
    expect(operatorPhotoFolder({ die: 'DIE-0212', press: '850T', shiftId: '2026-12-08-Night', jobNumber: 'SFM5068/01' })).toBe('Photos/212/850T/2026-12-08 Night SFM506801');
    expect(operatorPhotoFolder({ die: '', press: 'Batt1', shiftId: '2026-12-08-Day', jobNumber: 'J1' })).toBe('Photos/no-die/Batt1/2026-12-08 Day J1');
    expect(operatorBatchId('850T', '2026-12-08-Day', 'SFM 1')).toBe('OP-2026-12-08-Day-850T-SFM_1');
  });
});

describe('SOC equipment added or removed by hand', () => {
  it('records adding and removing a device as a change and applies it', () => {
    const base = std({ equip: { gas: { state: 'press', presses: ['850T'] } as never } });
    const draft = applyChanges(base, [
      { key: equipKey('robot'), from: null, to: 'Yes' },
      { key: equipKey('gas'), from: null, to: 'No' },
    ]);
    expect(draft.equip.on).toEqual({ robot: true, gas: false });
    expect(base.equip.on).toBeUndefined();
    const ch = socDiff(base, draft);
    expect(ch).toEqual([
      { key: 'equip:gas', from: null, to: 'No' },
      { key: 'equip:robot', from: null, to: 'Yes' },
    ]);
    expect(labelOf('equip:robot')).toBe('Equipment: Robot cell');
    expect(historyRows({ id: 'E1', socTitle: base.title, die: '212', press: '850T', partNum: '', at: '', setBy: '', reason: '' }, ch).map((r) => r.newValue)).toEqual(['No', 'Yes']);
  });
});

describe('SOC record chips and press order', () => {
  it('splits a read screen value into value, unit and state', () => {
    expect(splitMsText('600.0 [mm] (off)')).toEqual(['600.0', 'mm', 'off']);
    expect(splitMsText('140 [bar]')).toEqual(['140', 'bar']);
    expect(splitMsText('Before ... (truncated)')).toEqual(['Before ...', '', 'truncated']);
    expect(splitMsText('3 (profile off)')).toEqual(['3', '', 'profile off']);
    expect(splitMsText('UserDef')).toEqual(['UserDef']);
    expect(splitMsText('(off)')).toEqual(['(off)']);
  });
  it('keeps unit and state apart when a reading is applied, and sees no change in "600.0 [mm]" against 600.0', () => {
    const cur = { values: {}, ms: { 'Core > Core 1 In Mon. pos': ['600.0', 'mm'] as [string, string] } };
    const read = {
      batchId: 'b', recordId: 'r', die: '254', press: '1300T', readAt: '', reader: '',
      record: { machine_specific: ['Core > Core 1 In Mon. pos = 600.0 [mm]', 'Core > Core 2 In Act. pos = 300.0 [mm] (off)'] },
    };
    const ch = readProposals(cur, read);
    expect(ch).toEqual([{ key: msKey('Core > Core 2 In Act. pos'), from: null, to: '300.0', msUnit: 'mm', msNote: 'off' }]);
    const std = { ...standardFromRecord(rec({ recordId: 'x', press: '1300T' }), '254', '1300T', ''), ms: cur.ms };
    expect(applyChanges(std, ch).ms['Core > Core 2 In Act. pos']).toEqual(['300.0', 'mm', 'off']);
  });
  it('shows DME / Gas / Robot / VG from what the record holds', () => {
    // 1–3 heated zones are nozzle heaters; a hot runner has 4 or more
    expect(recordDevices({ values: { HR_Zone2: 230, Gas_Delay: 1.2 }, ms: {} })).toEqual(['gas', 'heat']);
    expect(recordDevices({ values: { HR_Zone1: 220, HR_Zone2: 220, HR_Zone3: 210, HR_Zone4: 200 }, ms: {} })).toEqual(['dme']);
    expect(recordDevices({ values: { HR_Zone1: 0 }, ms: { 'Robot cell > Hot Gun': ['On'], 'Valve gate > Gate 1 DEL': ['0.5'] } })).toEqual(['robot', 'vg']);
    expect(recordDevices({ values: {}, ms: {} })).toEqual([]);
  });
  it('lists the die on other presses for Copy from: press order, newest first, 650T last', () => {
    const recs = [
      rec({ recordId: 'a', press: '320T', date: '2024-01-01' }),
      rec({ recordId: 'b', press: '650T', date: '2026-01-01' }),
      rec({ recordId: 'c', press: '1600T', date: '2020-01-01' }),
      rec({ recordId: 'd', press: '1600T', date: '2023-01-01' }),
      rec({ recordId: 'e', press: '850T', date: '2026-05-01' }),
    ];
    expect(otherRecordsOf(recs, '850T').map((r) => r.recordId)).toEqual(['d', 'c', 'a', 'b']);
  });
  it('orders presses 1600T, 1300T, Batt1, Batt2, 850T, 550T, 320T, 150T, 125T', () => {
    const order = ['125T', '850T', 'Batt2', '1600T', '150T', '320T', 'Batt1', '550T', '1300T'].sort((a, b) => pressRank(a) - pressRank(b));
    expect(order).toEqual(['1600T', '1300T', 'Batt1', 'Batt2', '850T', '550T', '320T', '150T', '125T']);
  });
});

describe('SOC special instructions written from the page', () => {
  it('numbers a new instruction after the highest of its die and press', () => {
    const have = [{ title: '65|650T|1' }, { title: '65|650T|4' }, { title: '65|850T|9' }] as never[];
    expect(nextInstructionTitle('65', '650T', have)).toBe('65|650T|5');
    expect(nextInstructionTitle('65', '', have)).toBe('65|*|1');
  });

  it('adds, changes and retires an instruction in the memory store', async () => {
    const dal = new MemoryDataLayer();
    const before = await dal.listSocInstructions('65');
    const added = await dal.saveSocInstruction({
      title: '', die: '65', press: '650T', partNum: '', priority: 'MUST', category: 'Quality', instruction: 'Check gate vestige', source: '', date: '', active: true,
    });
    expect(added.title).toBe('65|650T|3');
    expect(added.source).toBe('MES');
    await dal.saveSocInstruction({ ...added, instruction: 'Check gate vestige < 0.5 mm' });
    let now = await dal.listSocInstructions('65');
    expect(now).toHaveLength(before.length + 1);
    expect(now.find((i) => i.title === added.title)?.instruction).toBe('Check gate vestige < 0.5 mm');
    await dal.saveSocInstruction({ ...added, active: false });
    now = await dal.listSocInstructions('65');
    expect(now.find((i) => i.title === added.title)?.active).toBe(false);
  });
});

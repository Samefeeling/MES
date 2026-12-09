// The SOC module of the SharePoint data layer against the in-memory site:
// lists made on first use, the export imported, a save with history, the
// ETag refusing a stale save, and a photo batch with its job.json.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SharePointDataLayer } from '../src/dal/sharepoint';
import { SocConflictError } from '../src/dal/types';
import { applyChanges, historyRows, pickSoc, socDiff } from '../src/core/soc';
import { eventFromRow } from '../src/dal/soc-export';
import { FakeSharePoint } from './fake-sharepoint';

const SITE = 'https://example.sharepoint.com/sites/pmd';
const PMDSOC = '/sites/pmd/Shared Documents/Data/PMDSOC';

function exportFiles(site: FakeSharePoint): void {
  const soc = [
    { Title: '212|850T|BASE', ToolNum: '212', Machine: '850T', Variant: 'BASE', PartNum: '', Product: 'Viva Seat', Status: 'Provisional', Revision: 1, BasisRecord: 'SOC-T/212/x', Inj1_SPD: 30, Cooling: 90, MSJson: '{"Injection > Inject. Delay":["2.00","s"]}', EquipJson: '{"vg":{"state":"press","presses":["850T"],"VG_Count":3}}' },
  ];
  const rec = [
    { Title: 'SOC-T/212/x', RecordId: 'SOC-T/212/x', Die: '212', Press: '850T', Retired: false, Date: '2026-03-10', Kind: 'SOC-T', ValuesJson: '{"Inj1_SPD":30}', UnitsJson: '{}', MSJson: '{}', FlagsJson: '{}', Notes: '' },
    { Title: '650T/650T_212_2016', RecordId: '650T/650T_212_2016', Die: '212', Press: '650T', Retired: true, Date: '2016-01-01', Kind: 'Sheet', ValuesJson: '{"Inj1_SPD":25}', UnitsJson: '{}', MSJson: '{}', FlagsJson: '{}', Notes: '' },
  ];
  const si = [{ Title: '212|850T|1', Die: '212', Press: '850T', PartNum: '', Priority: 'MUST', Category: 'Setup', Instruction: 'Connect 3 valve gates', Source: 'x', Date: '2026-03-10', Active: true }];
  site.seedFile(`${PMDSOC}/Export/manifest.json`, JSON.stringify({ schema: 1, built: '2026-12-08 10:00', counts: {} }));
  site.seedFile(`${PMDSOC}/Export/PMD_SOC.json`, JSON.stringify(soc));
  site.seedFile(`${PMDSOC}/Export/PMD_SOCRecord.json`, JSON.stringify(rec));
  site.seedFile(`${PMDSOC}/Export/PMD_SpecialInstructions.json`, JSON.stringify(si));
}

describe('SharePoint SOC', () => {
  let site: FakeSharePoint;
  let undo: () => void;
  beforeEach(() => {
    site = new FakeSharePoint(SITE);
    undo = site.install();
    exportFiles(site);
  });
  afterEach(() => undo());

  const dal = (): SharePointDataLayer => new SharePointDataLayer({ siteUrl: SITE, socFolderPath: PMDSOC });

  it('imports the export into lists it makes, and imports again without duplicates', async () => {
    const r = await dal().importSocExport();
    expect(r.errors).toEqual([]);
    expect(r.standards.created).toBe(1);
    expect(r.records.created).toBe(2);
    expect(r.instructions.created).toBe(1);
    const again = await dal().importSocExport();
    expect(again.standards).toEqual({ created: 0, updated: 1, kept: 0 });
    expect(again.records).toEqual({ created: 0, updated: 0, same: 2 });
    expect(site.rows('PMD_SOC')).toHaveLength(1);
    expect(site.unanswered).toEqual([]);
  });

  it('shows the export without an import, and a list row wins over the export row of the same Title', async () => {
    const b = await dal().getSocBundle('212', '850T');
    expect(b.exportProblem).toBeUndefined();
    expect(b.records.map((x) => x.recordId)).toEqual(['SOC-T/212/x']);
    expect(b.instructions[0].instruction).toBe('Connect 3 valve gates');
    expect(pickSoc(b).standard!.values.Inj1_SPD).toBe(30);
    expect((await dal().searchSocRecords({ q: '212' })).map((x) => x.press).sort()).toEqual(['650T', '850T']);
    await dal().importSocExport();
    const id = Number(site.rows('PMD_SOC')[0].Id ?? site.rows('PMD_SOC')[0].ID);
    const c = await dal().getSocBundle('212', '850T');
    expect(c.standards).toHaveLength(1);
    expect(c.standards[0].id).toBe(id);
  });

  it('keeps the export for a while, and Refresh reads every file again', async () => {
    const a = dal();
    const first = await a.getSocBundle('212', '850T');
    expect(first.exportBuilt).toBe('2026-12-08 10:00');
    expect(first.records).toHaveLength(1);
    // A new record lands in the export; the manifest is not touched.
    const rec: unknown[] = [
      { Title: 'SOC-T/212/x', RecordId: 'SOC-T/212/x', Die: '212', Press: '850T', Retired: false, Date: '2026-03-10', Kind: 'SOC-T', ValuesJson: '{"Inj1_SPD":30}', UnitsJson: '{}', MSJson: '{}', FlagsJson: '{}', Notes: '' },
    ];
    rec.push({ Title: 'SOC-T/212/y', RecordId: 'SOC-T/212/y', Die: '212', Press: '850T', Retired: false, Date: '2026-12-09', Kind: 'SOC-T', ValuesJson: '{"Inj1_SPD":31}', UnitsJson: '{}', MSJson: '{}', FlagsJson: '{}', Notes: '' });
    site.seedFile(`${PMDSOC}/Export/PMD_SOCRecord.json`, JSON.stringify(rec));
    expect((await a.getSocBundle('212', '850T')).records).toHaveLength(1);
    a.refreshSocData();
    const after = await a.getSocBundle('212', '850T');
    expect(after.records.map((x) => x.recordId)).toEqual(['SOC-T/212/y', 'SOC-T/212/x']);
  });

  it('saves although the list has a read-only "Type" field, and keeps the event type in EventType', async () => {
    for (const list of ['PMD_SOC', 'PMD_SOCEvent', 'PMD_SOCHistory', 'PMD_SOCRecord', 'PMD_SpecialInstructions']) {
      site.readOnlyField(list, 'Type', 'DocIcon');
    }
    await dal().importSocExport();
    const a = dal();
    const cur = pickSoc(await a.getSocBundle('212', '850T')).standard!;
    const next = applyChanges(cur, [{ key: 'Inj1_SPD', from: 30, to: 32 }]);
    const changes = socDiff(cur, next);
    const ev = eventFromRow({ Title: 'SOC-T1', Type: 'Adjust', Die: '212', Press: '850T', SOCTitle: cur.title, At: '2026-12-09T10:00:00', SetBy: 'Karl' });
    ev.changes = changes;
    await a.saveSoc({ event: ev, history: historyRows(ev, changes), standard: { ...next, revision: 2, lastEventId: 'SOC-T1' } });
    const row = site.rows('PMD_SOCEvent').find((r) => r.Title === 'SOC-T1')!;
    expect(row.EventType).toBe('Adjust');
    expect('Type' in row).toBe(false);
    expect(eventFromRow(row).type).toBe('Adjust');
    expect(JSON.parse(String(site.rows('PMD_SOC')[0].ValuesJson)).Inj1_SPD).toBe(32);
  });

  it('after the one-off import, a newer export still shows; a standard saved in the MES does not move', async () => {
    await dal().importSocExport();
    const ids = site.rows('PMD_SOC').map((r) => Number(r.Id ?? r.ID));
    // the office PC writes a newer export: the standard and the record change
    const soc = [{ Title: '212|850T|BASE', ToolNum: '212', Machine: '850T', Variant: 'BASE', PartNum: '', Product: 'Viva Seat', Status: 'Provisional', Revision: 1, BasisRecord: 'SOC-T/212/x', Inj1_SPD: 33, Cooling: 90, MSJson: '{}', EquipJson: '{}' }];
    const rec = [{ Title: 'SOC-T/212/x', RecordId: 'SOC-T/212/x', Die: '212', Press: '850T', Retired: false, Date: '2026-03-10', Kind: 'SOC-T', ValuesJson: '{"Inj1_SPD":33}', UnitsJson: '{}', MSJson: '{}', FlagsJson: '{}', Notes: 'read again' }];
    site.seedFile(`${PMDSOC}/Export/manifest.json`, JSON.stringify({ schema: 1, built: '2026-12-09 16:00', counts: {} }));
    site.seedFile(`${PMDSOC}/Export/PMD_SOC.json`, JSON.stringify(soc));
    site.seedFile(`${PMDSOC}/Export/PMD_SOCRecord.json`, JSON.stringify(rec));
    const a = dal();
    const b = await a.getSocBundle('212', '850T');
    expect(b.standards).toHaveLength(1);
    expect(b.standards[0].values.Inj1_SPD).toBe(33);
    expect(b.standards[0].id).toBe(ids[0]); // a save updates the same item
    expect(b.records.find((r) => r.recordId === 'SOC-T/212/x')?.values.Inj1_SPD).toBe(33);
    // saved in the MES: the list row wins from now on
    const cur = pickSoc(b).standard!;
    const next = applyChanges(cur, [{ key: 'Inj1_SPD', from: 33, to: 35 }]);
    const changes = socDiff(cur, next);
    const ev = eventFromRow({ Title: 'SOC-M1', EventType: 'Adjust', Die: '212', Press: '850T', SOCTitle: cur.title, At: '2026-12-09T17:00:00', SetBy: 'Karl' });
    ev.changes = changes;
    await a.saveSoc({ event: ev, history: historyRows(ev, changes), standard: { ...next, revision: 2, lastEventId: 'SOC-M1' } });
    const after = await dal().getSocBundle('212', '850T');
    expect(after.standards).toHaveLength(1);
    expect(after.standards[0].values.Inj1_SPD).toBe(35);
    expect(site.rows('PMD_SOC')).toHaveLength(1);
  });

  it('says why when the export cannot be read', async () => {
    const b = await new SharePointDataLayer({ siteUrl: SITE, socFolderPath: '/sites/pmd/Shared Documents/Nowhere' }).getSocBundle('212', '850T');
    expect(b.records).toEqual([]);
    expect(b.exportProblem).toMatch(/SOC export not readable in \/sites\/pmd\/Shared Documents\/Nowhere\/Export/);
  });

  it('reads the bundle of one press, the retired press only as a count', async () => {
    await dal().importSocExport();
    const b = await dal().getSocBundle('DIE-0212', '850T', 'g1');
    expect(b.die).toBe('212');
    expect(b.records.map((x) => x.press)).toEqual(['850T']);
    expect(b.otherPressRecords).toEqual([{ press: '650T', count: 1, latest: '2016-01-01', retired: true }]);
    expect(b.instructions[0].instruction).toBe('Connect 3 valve gates');
    const c = pickSoc(b);
    expect(c.source).toBe('base');
    expect(c.standard!.values.Inj1_SPD).toBe(30);
    expect(c.standard!.equip.vg?.VG_Count).toBe(3);
    const found = await dal().searchSocRecords({ q: '212' });
    expect(found.map((x) => x.press).sort()).toEqual(['650T', '850T']);
  });

  it('saves event, history and standard, and refuses a stale etag', async () => {
    await dal().importSocExport();
    const a = dal();
    const cur = pickSoc(await a.getSocBundle('212', '850T')).standard!;
    const next = applyChanges(cur, [{ key: 'Inj1_SPD', from: 30, to: 32 }]);
    const changes = socDiff(cur, next);
    const ev = eventFromRow({ Title: 'SOC-1', Type: 'Adjust', Die: '212', Press: '850T', SOCTitle: cur.title, At: '2026-12-08T10:00:00', SetBy: 'Karl' });
    ev.changes = changes;
    const saved = await a.saveSoc({ event: ev, history: historyRows(ev, changes), standard: { ...next, revision: 2, lastEventId: 'SOC-1' } });
    expect(saved.event.state).toBe('Done');
    expect(site.rows('PMD_SOCEvent')[0]).toMatchObject({ Title: 'SOC-1', State: 'Done' });
    expect(site.rows('PMD_SOCHistory')).toEqual([expect.objectContaining({ EventId: 'SOC-1', ColumnName: 'Inj1_SPD', OldValue: '30', NewValue: '32', OldNumber: 30, NewNumber: 32, Variant: 'BASE' })]);
    expect(JSON.parse(String(site.rows('PMD_SOC')[0].ValuesJson)).Inj1_SPD).toBe(32);
    // the same edit from a device that still holds the old etag
    await expect(
      dal().saveSoc({ event: { ...ev, id: 'SOC-2' }, history: [], standard: { ...next, etag: cur.etag } }),
    ).rejects.toBeInstanceOf(SocConflictError);
    expect(site.rows('PMD_SOCEvent').find((r) => r.Title === 'SOC-2')?.State).toBe('Failed');
  });

  it('does not let a re-import overwrite an edited standard', async () => {
    await dal().importSocExport();
    const cur = pickSoc(await dal().getSocBundle('212', '850T')).standard!;
    const ev = eventFromRow({ Title: 'SOC-1', Type: 'Adjust', Die: '212', Press: '850T' });
    await dal().saveSoc({ event: ev, history: [], standard: { ...cur, revision: 2, lastEventId: 'SOC-1' } });
    const again = await dal().importSocExport();
    expect(again.standards).toEqual({ created: 0, updated: 0, kept: 1 });
  });

  it('uploads a photo batch: photos, then job.json, then the read row', async () => {
    const r = await dal().uploadSocPhotos(
      { batchId: 'B1', die: '212', press: '850T', partNum: 'G1', jobNumber: 'SFM1', setter: 'Karl', shift: 'Day', takenAt: '2026-12-08T08:00:00', photosFolder: 'Photos/212/850T/2026-12-08 SFM1 Karl', photoCount: 0, status: 'Waiting', reviewedBy: '', reviewedAt: '', eventId: '' },
      [{ name: '01.jpg', data: new Blob(['jpeg']) }],
    );
    expect(r.photoCount).toBe(1);
    expect(site.folders.has(`${PMDSOC}/Photos/212/850T/2026-12-08 SFM1 Karl`.toLowerCase())).toBe(true);
    const uploads = site.calls.filter((c) => /Files\/add/.test(c.url)).map((c) => /url='([^']+)'/.exec(c.url)![1]);
    expect(uploads).toEqual(['01.jpg', 'job.json']);
    expect(site.rows('PMD_SOCRead')[0]).toMatchObject({ BatchId: 'B1', Status: 'Waiting', PhotoCount: 1 });
    expect(await dal().getSocReadResult(r)).toBeNull();
    site.seedFile(`${PMDSOC}/Photos/212/850T/2026-12-08 SFM1 Karl/read.json`, JSON.stringify({ batchId: 'B1', record: { fields: { Inj1_SPD: 31 } } }));
    expect((await dal().getSocReadResult(r))?.record.fields?.Inj1_SPD).toBe(31);
    await dal().updateSocRead('B1', { status: 'Accepted', reviewedBy: 'Sam' });
    expect((await dal().listSocReads({ status: ['Accepted'] }))[0].reviewedBy).toBe('Sam');
  });

  it('adds operator photos one by one to the PMDSOC folder, without a signed-off row', async () => {
    const batch = { batchId: 'OP-2026-12-08-Day-850T-SFM1', die: '212', press: '850T', partNum: 'G1', jobNumber: 'SFM1', setter: 'Tin', shift: 'Day', takenAt: '2026-12-08T08:00:00', photosFolder: 'Photos/212/850T/2026-12-08 Day SFM1', photoCount: 0, status: 'Waiting' as const, reviewedBy: '', reviewedAt: '', eventId: '', source: 'operator' as const };
    const a = await dal().addSocPhoto(batch, { name: 'p1.jpg', data: new Blob(['1']) });
    expect(a.photoCount).toBe(1);
    await dal().updateSocRead(batch.batchId, { status: 'Accepted', reviewedBy: 'Sam' });
    const b = await dal().addSocPhoto(batch, { name: 'p2.jpg', data: new Blob(['2']) });
    expect(b.photoCount).toBe(2);
    const rows = site.rows('PMD_SOCRead');
    expect(rows).toHaveLength(1);
    // a photo after the reading puts the batch back in the queue
    expect(rows[0]).toMatchObject({ Status: 'Waiting', PhotoCount: 2, Source: 'operator', ReviewedBy: '' });
    expect((await dal().listSocPhotos(batch.photosFolder)).map((p) => p.name)).toEqual(['p1.jpg', 'p2.jpg']);
    const uploads = site.calls.filter((c) => /Files\/add/.test(c.url)).map((c) => /url='([^']+)'/.exec(c.url)![1]);
    expect(uploads).toEqual(['p1.jpg', 'job.json', 'p2.jpg', 'job.json']);
    expect(site.rows('PMD_Production')).toHaveLength(0);
  });

    it('refuses a standard for the retired press', async () => {
    const ev = eventFromRow({ Title: 'SOC-9', Type: 'Adjust' });
    const cur = { title: '212|650T|BASE', die: '212', press: '650T', partNum: '', status: 'Provisional' as const, revision: 1, product: '', values: {}, ms: {}, equip: {}, basisRecord: '', sheetDate: '', setBy: '', verifiedBy: '', verifiedDate: '', toConfirm: '', notes: '', lastEventId: '' };
    await expect(dal().saveSoc({ event: ev, history: [], standard: cur })).rejects.toThrow(/retired/);
  });
});

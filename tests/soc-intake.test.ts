import { describe, expect, it, vi } from 'vitest';
import { SOC_CLAIM_MS, socClaimFree, type SocRead } from '../src/core/soc';
import { MemoryDataLayer } from '../src/dal/memory';
import type { PmdDataLayer } from '../src/dal/types';

const batch = (o: Partial<SocRead> = {}): SocRead => ({
  batchId: 'B-1',
  die: '254',
  press: '1300T',
  partNum: '',
  jobNumber: 'SFM1',
  setter: 'Sam Setter',
  shift: 'D',
  takenAt: '2026-12-10T08:00:00',
  photosFolder: '254/1300T/2026-12-10 SFM1 Sam Setter',
  photoCount: 1,
  status: 'Waiting',
  reviewedBy: '',
  reviewedAt: '',
  eventId: '',
  ...o,
});

describe('socClaimFree', () => {
  const now = Date.parse('2026-12-10T10:00:00Z');
  it('lets a device claim a waiting batch nobody claimed', () => {
    expect(socClaimFree(batch(), 'A', now)).toBe(true);
    expect(socClaimFree(batch({ status: 'Read' }), 'A', now)).toBe(true);
  });
  it('refuses a batch that is no longer waiting', () => {
    expect(socClaimFree(batch({ status: 'Accepted', reviewedBy: 'auto' }), 'A', now)).toBe(false);
  });
  it('refuses a fresh claim of another device, allows its own and a stale one', () => {
    const fresh = batch({ reviewedBy: 'auto:B', reviewedAt: new Date(now - 60_000).toISOString() });
    expect(socClaimFree(fresh, 'A', now)).toBe(false);
    expect(socClaimFree(fresh, 'B', now)).toBe(true);
    const stale = batch({ reviewedBy: 'auto:B', reviewedAt: new Date(now - SOC_CLAIM_MS).toISOString() });
    expect(socClaimFree(stale, 'A', now)).toBe(true);
  });
});

describe('background intake of photo readings', () => {
  /** A fresh copy of the intake module, as on another iPad (its own memory of batches tried). */
  async function device(dal: MemoryDataLayer, id: string) {
    vi.resetModules();
    const m = await import('../src/ui/soc-intake');
    const d = Object.create(dal) as PmdDataLayer;
    d.getDeviceId = () => id;
    return () => m.socIntakeTick(d);
  }

  it('takes a ready reading in once, even when two devices look at the same time', async () => {
    const dal = new MemoryDataLayer();
    const before = (await dal.getSocBundle('254', '1300T')).standards.find((s) => s.partNum === '')!;
    await dal.uploadSocPhotos(batch(), [{ name: 'S01.jpg', data: new Blob(['x']) }]);
    const [a, b] = await Promise.all([device(dal, 'A'), device(dal, 'B')]);
    const done = await Promise.all([a(), b()]);
    expect(done.flat().map((r) => r.batchId)).toEqual(['B-1']);
    const events = (await dal.listSocEvents({ die: '254', press: '1300T' })).filter((e) => e.type === 'AIRead');
    expect(events).toHaveLength(1);
    expect(events[0].setBy).toBe('Sam Setter');
    const [r] = await dal.listSocReads({ die: '254' });
    expect(r.status).toBe('Accepted');
    expect(r.reviewedBy).toBe('auto');
    expect(r.eventId).toBe(events[0].id);
    const after = (await dal.getSocBundle('254', '1300T')).standards.find((s) => s.partNum === '')!;
    expect(after.revision).toBe(before.revision + 1);
    // the reader was sure of one value and unsure of another that already had a value: only the sure one changed
    expect(events[0].changes).toHaveLength(1);
    // a later beat finds nothing to do
    expect(await a()).toEqual([]);
  });

  it('a device that listed the batch before another took it in leaves it alone', async () => {
    const dal = new MemoryDataLayer();
    await dal.uploadSocPhotos(batch(), [{ name: 'S01.jpg', data: new Blob(['x']) }]);
    const stale = await dal.listSocReads({ status: ['Waiting', 'Read'] });
    const a = await device(dal, 'A');
    expect(await a()).toHaveLength(1);
    const [taken] = await dal.listSocReads({ die: '254' });
    vi.resetModules();
    const m = await import('../src/ui/soc-intake');
    const b = Object.create(dal) as PmdDataLayer;
    b.getDeviceId = () => 'B';
    expect(await m.takeInReadings(b, stale)).toEqual([]);
    const [r] = await dal.listSocReads({ die: '254' });
    expect(r.eventId).toBe(taken.eventId);
    expect(r.eventId).not.toBe('');
  });

  it('leaves a batch waiting while its photos are not read yet', async () => {
    const dal = new MemoryDataLayer();
    await dal.uploadSocPhotos(batch({ die: '9999' }), [{ name: 'S01.jpg', data: new Blob(['x']) }]);
    const a = await device(dal, 'A');
    expect(await a()).toEqual([]);
    const [r] = await dal.listSocReads({ die: '9999' });
    expect(r.status).toBe('Waiting');
  });
});

// History's SOC photo links: by machine, by item, by job; rows and folders
// merged one link per folder, newest first; the viewer's wrap-round step.
import { describe, expect, it } from 'vitest';
import { parsePhotoFolderName, socPhotoFilter, socPhotoLinks, socReadMatches, stepPhoto } from '../src/core/soc/photo-history';
import type { SocRead } from '../src/core/soc';

const read = (over: Partial<SocRead>): SocRead => ({
  batchId: 'B',
  die: '212',
  press: '850T',
  partNum: 'G1',
  jobNumber: 'SFM1',
  setter: 'Karl',
  shift: 'Day',
  takenAt: '2026-12-08T08:00:00',
  photosFolder: 'Photos/212/850T/2026-12-08 SFM1 Karl',
  photoCount: 6,
  status: 'Accepted',
  reviewedBy: '',
  reviewedAt: '',
  eventId: '',
  ...over,
});

describe('SOC photo history', () => {
  it('asks by press, die or job — nothing to ask by is no query', () => {
    const at = { press: '850T', die: '0212', job: 'SFM1' };
    expect(socPhotoFilter('press', at)).toEqual({ press: '850T' });
    expect(socPhotoFilter('item', at)).toEqual({ die: '0212' });
    expect(socPhotoFilter('job', at)).toEqual({ jobNumber: 'SFM1' });
    expect(socPhotoFilter('job', { ...at, job: '' })).toBeNull();
  });

  it('matches a row the way the list query does, case aside', () => {
    const r = read({});
    expect(socReadMatches(r, { press: '850t', jobNumber: 'sfm1' })).toBe(true);
    expect(socReadMatches(r, { partNum: 'G2' })).toBe(false);
    expect(socReadMatches(r, { status: ['Waiting'] })).toBe(false);
    expect(socReadMatches(r, undefined)).toBe(true);
  });

  it('reads both folder names: SOC page / lookup page, and the operator sheet', () => {
    expect(parsePhotoFolderName('2026-12-08 SFM1 Karl Smith')).toEqual({ day: '2026-12-08', shift: '', job: 'SFM1', setter: 'Karl Smith' });
    expect(parsePhotoFolderName('2026-12-08 Night SFM9')).toEqual({ day: '2026-12-08', shift: 'Night', job: 'SFM9', setter: '' });
    expect(parsePhotoFolderName('misc')).toEqual({ day: '', shift: '', job: '', setter: '' });
  });

  it('makes one link per folder, a row before a folder of the same name, newest first', () => {
    const links = socPhotoLinks(
      [read({}), read({ batchId: 'B2', takenAt: '2026-12-10T09:30:00', photosFolder: 'Photos/212/850T/2026-12-10 Day SFM2', source: 'operator', photoCount: 3 })],
      [
        { folder: 'photos/212/850t/2026-12-08 sfm1 karl', die: '212', press: '850t', name: '2026-12-08 sfm1 karl', files: 8 },
        { folder: 'Photos/212/650T/2026-11-30 SFM0 Ana', die: '212', press: '650T', name: '2026-11-30 SFM0 Ana', files: 4 },
      ],
    );
    expect(links.map((l) => [l.folder, l.at, l.photos, l.source])).toEqual([
      ['Photos/212/850T/2026-12-10 Day SFM2', '2026-12-10 09:30', 3, 'operator'],
      ['Photos/212/850T/2026-12-08 SFM1 Karl', '2026-12-08 08:00', 6, 'soc'],
      ['Photos/212/650T/2026-11-30 SFM0 Ana', '2026-11-30', null, 'folder'],
    ]);
    expect(links[2]).toMatchObject({ jobNumber: 'SFM0', setter: 'Ana', press: '650T' });
  });

  it('steps round both ends', () => {
    expect(stepPhoto(0, -1, 5)).toBe(4);
    expect(stepPhoto(4, 1, 5)).toBe(0);
    expect(stepPhoto(2, 1, 5)).toBe(3);
    expect(stepPhoto(0, 1, 0)).toBe(0);
  });
});

// SOC photo history: the photo batches kept in PMDSOC/Photos, listed on the
// SOC page's History tab by machine, by item or by job, each a link that
// opens its photos. Pure — the SOC page asks the data layer and draws.
import type { SocRead } from '../soc';
import { socDieKey } from '../soc';

/** What a list of batches is narrowed to (a PMD_SOCRead query). */
export interface SocPhotoFilter {
  status?: SocRead['status'][];
  die?: string;
  press?: string;
  partNum?: string;
  jobNumber?: string;
}

/** A batch folder found under PMDSOC/Photos/<die>/<press>/. */
export interface SocPhotoFolderRef {
  folder: string;
  die: string;
  press: string;
  name: string;
  files: number | null;
}

/** History's three ways to list photos. */
export type SocPhotoScope = 'press' | 'item' | 'job';

/** One link in the list: a batch folder, and what is known of it. */
export interface SocPhotoLink {
  folder: string;
  /** `yyyy-mm-dd` or `yyyy-mm-dd HH:MM` — newest first. */
  at: string;
  die: string;
  press: string;
  partNum: string;
  jobNumber: string;
  setter: string;
  shift: string;
  /** Photos in it, as its PMD_SOCRead row counts them; null for a folder with no row. */
  photos: number | null;
  source: SocRead['source'] | 'folder';
}

const norm = (s: string): string => s.trim().toUpperCase();

/** Does a batch row pass the filter (the same test SharePoint's query makes)? */
export function socReadMatches(r: SocRead, f?: SocPhotoFilter): boolean {
  if (!f) return true;
  if (f.die && r.die !== socDieKey(f.die)) return false;
  if (f.press && norm(r.press) !== norm(f.press)) return false;
  if (f.partNum && norm(r.partNum) !== norm(f.partNum)) return false;
  if (f.jobNumber && norm(r.jobNumber) !== norm(f.jobNumber)) return false;
  if (f.status?.length && !f.status.includes(r.status)) return false;
  return true;
}

/** The query a scope makes for the page's press, die and job; null when it has nothing to ask by. */
export function socPhotoFilter(scope: SocPhotoScope, at: { press: string; die: string; job: string }): SocPhotoFilter | null {
  if (scope === 'press') return at.press ? { press: at.press } : null;
  if (scope === 'job') return at.job ? { jobNumber: at.job } : null;
  return at.die ? { die: at.die } : null;
}

/**
 * What a folder's name says: `<yyyy-mm-dd> <job> <setter>` (SOC page, lookup
 * page) or `<yyyy-mm-dd> <Shift> <job>` (operator sheet).
 */
export function parsePhotoFolderName(name: string): { day: string; shift: string; job: string; setter: string } {
  const m = /^(\d{4}-\d{2}-\d{2})\s*(.*)$/.exec(name.trim());
  if (!m) return { day: '', shift: '', job: '', setter: '' };
  const rest = m[2].split(/\s+/).filter(Boolean);
  if (rest.length && /^(Day|Afternoon|Night)$/i.test(rest[0])) {
    return { day: m[1], shift: rest[0], job: rest[1] ?? '', setter: rest.slice(2).join(' ') };
  }
  return { day: m[1], shift: '', job: rest[0] ?? '', setter: rest.slice(1).join(' ') };
}

const folderKey = (f: string): string => f.replace(/\/+$/, '').toLowerCase();

/**
 * The links of one scope: every batch row, and (for the item scope) the
 * die's batch folders no row names — one link per folder, newest first.
 */
export function socPhotoLinks(reads: readonly SocRead[], folders: readonly SocPhotoFolderRef[] = []): SocPhotoLink[] {
  const out = new Map<string, SocPhotoLink>();
  for (const r of reads) {
    if (!r.photosFolder) continue;
    const key = folderKey(r.photosFolder);
    if (out.has(key)) continue;
    out.set(key, {
      folder: r.photosFolder,
      at: (r.takenAt || '').replace('T', ' ').slice(0, 16),
      die: r.die,
      press: r.press,
      partNum: r.partNum,
      jobNumber: r.jobNumber,
      setter: r.setter,
      shift: r.shift,
      photos: r.photoCount || null,
      source: r.source ?? 'soc',
    });
  }
  for (const f of folders) {
    const key = folderKey(f.folder);
    if (out.has(key)) continue;
    const n = parsePhotoFolderName(f.name);
    out.set(key, {
      folder: f.folder,
      at: n.day,
      die: f.die,
      press: f.press,
      partNum: '',
      jobNumber: n.job,
      setter: n.setter,
      shift: n.shift,
      // The folder's file count includes job.json / read.json: not a photo count.
      photos: null,
      source: 'folder',
    });
  }
  return [...out.values()].sort((a, b) => b.at.localeCompare(a.at) || a.folder.localeCompare(b.folder));
}

/** The next photo in a viewer of `count`, wrapping round both ends. */
export function stepPhoto(at: number, by: number, count: number): number {
  if (count <= 0) return 0;
  return (((at + by) % count) + count) % count;
}

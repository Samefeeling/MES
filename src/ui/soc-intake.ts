// Photo readings → SOC settings, without review (the first aim is to collect).
//
// Runs plant-wide on the app's background beat (main.ts mirrorTick, every
// LIVE_TICK_MS) on every device that may write, and for its own die when a
// SOC page opens. Several iPads run the same beat, so a batch is claimed on
// its PMD_SOCRead row first (ETag If-Match): only the device that wins the
// claim writes it; the others skip it.
import type { PmdDataLayer } from '../dal/types';
import {
  type SocEvent,
  type SocRead,
  type SocStandard,
  applyChanges,
  emptyConditions,
  emptyOutcome,
  historyRows,
  isMsKey,
  localIso,
  newSocEventId,
  nextStandard,
  pickSoc,
  readProposals,
  shiftStamp,
  socTitle,
  standardForPart,
  standardFromRecord,
  uncertainKeys,
} from '../core/soc';
import { unitOf } from '../core/soc-layout';

/** A batch that failed (save conflict, network) is tried again after this. */
const RETRY_MS = 30 * 60_000;
/** Batches with a reading that this device tried, and when. */
const tried = new Map<string, number>();

function due(batchId: string, now: number): boolean {
  const t = tried.get(batchId);
  return t === undefined || now - t >= RETRY_MS;
}

/** True when this device has already tried the batch recently (it will not look at it again yet). */
export function triedRecently(batchId: string): boolean {
  return !due(batchId, Date.now());
}

/**
 * Takes in the readings that are ready, oldest batch first, each onto the
 * part's standard (the die standard when the batch has no part; a new one
 * when there is none). A value the reader was unsure of only fills a gap; it
 * never replaces a value already there. Saved as an AIRead event in the
 * photographer's name; the batch becomes Accepted (reviewed by `auto`).
 * Returns the batches that changed a setting.
 */
export async function takeInReadings(dal: PmdDataLayer, reads: readonly SocRead[], spUser = ''): Promise<SocRead[]> {
  if (!dal.getSocReadResult || !dal.saveSoc || !dal.getSocBundle) return [];
  const changed: SocRead[] = [];
  const now0 = Date.now();
  const open = reads.filter((r) => (r.status === 'Waiting' || r.status === 'Read') && due(r.batchId, now0));
  const device = dal.getDeviceId?.() || 'web';
  // the press templates: a reading is applied box by box (box IDs)
  const layouts = await (dal.getSocLayouts?.() ?? Promise.resolve(null)).catch(() => null);
  for (const r of [...open].sort((a, b) => a.takenAt.localeCompare(b.takenAt))) {
    const read = await dal.getSocReadResult(r).catch(() => null);
    if (!read) continue; // not read yet
    tried.set(r.batchId, Date.now());
    if (dal.claimSocRead && !(await dal.claimSocRead(r.batchId, device).catch(() => false))) continue; // another device has it
    const now = new Date();
    const at = localIso(now);
    const done = (eventId: string): Promise<void> =>
      dal.updateSocRead?.(r.batchId, { status: 'Accepted', reviewedBy: 'auto', reviewedAt: at, eventId }).catch(() => undefined) ?? Promise.resolve();
    try {
      if (read.noSettings) {
        await done('');
        continue;
      }
      const part = r.partNum.trim().toUpperCase();
      const b = await dal.getSocBundle(r.die, r.press, part);
      const live = b.standards.filter((x) => x.status !== 'Superseded');
      const own = part ? live.find((x) => x.partNum.toUpperCase() === part) : live.find((x) => x.partNum === '' && x.status !== 'Legacy');
      const c = pickSoc(b);
      const shown = c.standard ?? (c.record ? standardFromRecord(c.record, r.die, r.press, '') : null);
      const target: SocStandard = own
        ? own
        : shown
          ? part
            ? standardForPart(shown, part)
            : { ...shown, title: socTitle(r.die, r.press), partNum: '', id: undefined, etag: undefined, status: 'Provisional', revision: 0, lastEventId: '' }
          : blankStandard(r.die, r.press, part);
      const unsure = uncertainKeys(read);
      const has = (k: string): boolean => (isMsKey(k) ? !!target.ms[k.slice(3)]?.[0] : target.values[k] !== undefined && target.values[k] !== '');
      // an older batch read late never replaces what a newer batch already set (per edit key)
      const newer = newerPhotoKeys(b.events, target.title, r.takenAt);
      const changes = readProposals(target, read, layouts, unsure).filter((ch) => (!unsure.has(ch.key) || !has(ch.key)) && !newer.has(ch.key));
      if (!changes.length) {
        await done('');
        continue;
      }
      const id = newSocEventId(now, device);
      const stored = nextStandard({ ...applyChanges(target, changes), product: target.product || b.records[0]?.product || '' }, { eventId: id, approve: false, approver: '', at });
      // photos never change an approved standard silently: the new revision waits for a supervisor
      // (the approved revision stays in History and can be restored)
      const wasApproved = target.status === 'Approved';
      if (wasApproved) stored.status = 'Provisional';
      const st = shiftStamp(now);
      const event: SocEvent = {
        ...emptyConditions(),
        ...emptyOutcome(),
        id,
        type: 'AIRead',
        die: r.die,
        press: r.press,
        partNum: stored.partNum,
        jobNumber: r.jobNumber,
        product: stored.product,
        socTitle: stored.title,
        revFrom: target.revision || null,
        revTo: stored.revision,
        at,
        reasonCode: '',
        reason: `${photoReason(r.takenAt)} read (${read.reader}), taken in without review${wasApproved ? ' — approved standard: needs approval again' : ''}`,
        note: '',
        sourceRecord: read.recordId,
        photosFolder: r.photosFolder,
        changes,
        snapshot: { values: stored.values, ms: stored.ms },
        state: 'Saving',
        needsApproval: wasApproved,
        shift: (r.shift as SocEvent['shift']) || st.shift,
        shiftId: st.shiftId,
        setBy: r.setter,
        supervisor: '',
        spUser,
        airTemp: null,
        rh: null,
        dewPoint: null,
      };
      const view = { values: stored.values, ms: stored.ms };
      const unitOfKey = (k: string): string => (isMsKey(k) ? (stored.ms[k.slice(3)]?.[1] ?? '') : unitOf(view, k));
      await dal.saveSoc({ event, history: historyRows(event, changes, unitOfKey), standard: stored });
      await done(id);
      changed.push(r);
    } catch (e) {
      // the save failed or the standard changed under it: the claim runs out and the batch is tried again later
      console.warn('[pmd] SOC reading not taken in:', r.batchId, e);
    }
  }
  return changed;
}

let running = false;
let user: Promise<string> | null = null;

/**
 * One plant-wide look, on the background beat: every batch still waiting
 * (one list query) whose reading is ready is taken in. Only on devices that
 * may write (iPads, supervisor), and never twice at once.
 */
export async function socIntakeTick(dal: PmdDataLayer): Promise<SocRead[]> {
  if (running || !dal.listSocReads || !dal.getSocReadResult || !dal.saveSoc) return [];
  if (dal.mirrorHealth && !dal.mirrorHealth().writable) return [];
  running = true;
  try {
    const reads = await dal.listSocReads({ status: ['Waiting', 'Read'] });
    if (!reads.length) return [];
    user ??= dal.whoAmI().then((m) => m.name).catch(() => '');
    return await takeInReadings(dal, reads, await user);
  } catch (e) {
    console.warn('[pmd] SOC background intake failed:', e);
    return [];
  } finally {
    running = false;
  }
}

/** The reason text of a photo intake event; `photoTakenAt` reads the time back. */
export function photoReason(takenAt: string): string {
  return `Photos ${takenAt.replace('T', ' ').slice(0, 16)}`;
}

/** When the photos of an AIRead event were taken (yyyy-mm-dd hh:mm), '' when unknown. */
export function photoTakenAt(e: Pick<SocEvent, 'type' | 'reason'>): string {
  if (e.type !== 'AIRead') return '';
  return /^Photos (\d{4}-\d{2}-\d{2} \d{2}:\d{2})/.exec(e.reason)?.[1] ?? '';
}

/** Edit keys already set on this standard by something newer than photos
 *  taken at `takenAt`: newer photos, or a person's change saved after the
 *  photos were taken (a batch read late never undoes a hand edit made
 *  meanwhile). */
export function newerPhotoKeys(events: readonly SocEvent[], socTitle: string, takenAt: string): Set<string> {
  const t = takenAt.replace('T', ' ').slice(0, 16);
  const out = new Set<string>();
  for (const e of events) {
    if (e.socTitle !== socTitle || e.state === 'Failed') continue;
    const when = e.type === 'AIRead' ? photoTakenAt(e) : (e.at ?? '').replace('T', ' ').slice(0, 16);
    if (!when || when <= t) continue;
    for (const c of e.changes) out.add(c.key);
  }
  return out;
}

/** A standard with nothing on it yet (first photos of a die on a press). */
function blankStandard(die: string, press: string, part: string): SocStandard {
  return {
    title: socTitle(die, press, part || undefined),
    die,
    press,
    partNum: part,
    status: 'Provisional',
    revision: 0,
    product: '',
    values: {},
    ms: {},
    equip: {},
    basisRecord: '',
    sheetDate: '',
    setBy: '',
    verifiedBy: '',
    verifiedDate: '',
    toConfirm: '',
    notes: '',
    lastEventId: '',
  };
}

// Operator sheet — photos taken during the shift, queued until the row exists.
import { compressPhoto, dataUrlToBlob } from '../photo';
import { S, dalRef } from './state';
import { sid } from './sheet';
import { toast } from '../toast';
import { isJobLocked } from './lock';
import { escapeHtml } from '../modal';
import { selectedOrder } from './sheet';
import { localIso, operatorBatchId, operatorPhotoFolder, socDieKey, type SocRead } from '../../core/soc';

/** Mango's home page — the button beside Photos opens it in a new tab, so a
 *  breakdown can be raised there without leaving the sheet. */
export const MANGO_HOME_URL = 'https://my.mangolive.com/';

// ===== Shift photos → the PMDSOC folder =====
// 📷 button on the side panel opens the iPad camera (file input with
// capture — native in Edge/Safari on iOS, no getUserMedia needed). The
// shot is downscaled to ≤2200px JPEG (small screen text stays readable)
// and queued in localStorage, keyed to the (machine, shift, job) tuple on
// screen. The queue uploads at once — no Sign off needed — into the
// OneDrive-synced folder PMDSOC/Photos/<die>/<press>/<date> <Shift> <job>/
// with a job.json and a PMD_SOCRead row, so the office PC (later an
// automatic reader) can read the setting screens among them into
// PMD_SOCRecord. List attachments could not be read that way.
// localStorage (not memory) so a tab reload or a WiFi gap doesn't lose
// the photos. Photos queued by an older build (no folder) and backends
// without the SOC folder still go to PMD_Production attachments.
const PHOTO_QUEUE_KEY = 'pmd_photo_queue_v1';

/** localStorage is ~5 MB; at ≤ ~400 KB per compressed photo, 8 leaves
 *  headroom for the edit cache that shares the store. */
const PHOTO_QUEUE_MAX = 8;

interface QueuedPhoto {
  mc: string;
  shiftId: string;
  job: string;
  name: string;
  dataUrl: string;
  /** PMDSOC batch (absent on photos queued by an older build). */
  batch?: SocRead;
}

/** The PMDSOC batch the photos of the tuple on screen belong to. */
function currentBatch(): SocRead {
  const o = selectedOrder();
  const partNum = (o?.partNumber ?? '').trim().toUpperCase();
  const die = socDieKey((partNum && S!.dieColors.get(partNum)?.dieNumber) || '');
  const shiftId = sid();
  return {
    batchId: operatorBatchId(S!.mc, shiftId, S!.selJob),
    die,
    press: S!.mc,
    partNum,
    jobNumber: S!.selJob,
    setter: S!.selOperator ?? '',
    shift: S!.shiftCode,
    takenAt: localIso(new Date()),
    photosFolder: operatorPhotoFolder({ die, press: S!.mc, shiftId, jobNumber: S!.selJob }),
    photoCount: 0,
    status: 'Waiting',
    reviewedBy: '',
    reviewedAt: '',
    eventId: '',
    source: 'operator',
  };
}

const toFolder = (): boolean => !!dalRef.addSocPhoto;

function loadPhotoQueue(): QueuedPhoto[] {
  try {
    return JSON.parse(localStorage.getItem(PHOTO_QUEUE_KEY) ?? '[]') as QueuedPhoto[];
  } catch {
    return [];
  }
}

function savePhotoQueue(q: QueuedPhoto[]): boolean {
  try {
    localStorage.setItem(PHOTO_QUEUE_KEY, JSON.stringify(q));
    return true;
  } catch {
    return false; // quota — caller decides how to break the news
  }
}

export async function queuePhoto(file: File): Promise<void> {
  const dataUrl = await compressPhoto(file, 2200, 0.72);
  const q = loadPhotoQueue();
  if (q.filter((p) => p.mc === S!.mc && p.shiftId === sid() && p.job === S!.selJob).length >= PHOTO_QUEUE_MAX) {
    toast(
      toFolder()
        ? `${PHOTO_QUEUE_MAX} photos are still waiting to upload — check the WiFi`
        : `Max ${PHOTO_QUEUE_MAX} photos per job — sign off to upload them first`,
      'warn',
    );
    return;
  }
  // SP attachment filenames can't take #%&*:<>?/\{|} — keep to word chars.
  const name = `PMD_${S!.mc}_${sid()}_${S!.selJob}_${Date.now()}.jpg`.replace(/[^\w.-]+/g, '_');
  const item: QueuedPhoto = { mc: S!.mc, shiftId: sid(), job: S!.selJob, name, dataUrl, batch: toFolder() ? currentBatch() : undefined };
  q.push(item);
  if (!savePhotoQueue(q)) {
    // localStorage full: try the upload straight away before giving up.
    if (item.batch && (await uploadOne(item))) {
      toast('Photo uploaded to PMDSOC', 'ok');
      renderPhotoStrip();
      return;
    }
    toast('Photo storage full — wait for the queued photos to upload (WiFi), then try again', 'err');
    return;
  }
  renderPhotoStrip();
  if (item.batch) toast('Photo uploading to PMDSOC…', 'ok');
  else if (isJobLocked()) toast('Photo uploading to PMD_Production…', 'ok');
  else toast('Photo saved — uploads to PMD_Production at Sign off', 'ok');
  void flushPhotoQueue();
}

/** Upload one queued photo; false = keep it queued (offline, or the
 *  PMD_Production row of an attachment-bound photo isn't there yet). */
async function uploadOne(p: QueuedPhoto): Promise<boolean> {
  if (p.batch && dalRef.addSocPhoto) {
    await dalRef.addSocPhoto(p.batch, { name: p.name, data: dataUrlToBlob(p.dataUrl) });
    return true;
  }
  if (!dalRef.attachProductionPhoto) return false;
  return dalRef.attachProductionPhoto(p.mc, p.shiftId, p.job, p.name, dataUrlToBlob(p.dataUrl));
}

let photoFlushInFlight = false;

export let lastPhotoFlushAt = 0;

/** Upload every queued photo: into its PMDSOC folder, or (older queue
 *  entries) as an attachment of its tuple's PMD_Production row, which
 *  stays queued until Sign off has made that row. */
export async function flushPhotoQueue(): Promise<void> {
  if (photoFlushInFlight || (!dalRef.addSocPhoto && !dalRef.attachProductionPhoto)) return;
  const q = loadPhotoQueue();
  if (q.length === 0) return;
  photoFlushInFlight = true;
  lastPhotoFlushAt = Date.now();
  try {
    const remain: QueuedPhoto[] = [];
    for (const p of q) {
      let done = false;
      try {
        done = await uploadOne(p);
      } catch (e) {
        // Transient (network / digest) — keep queued, next flush retries.
        console.warn('[photo] upload failed, keeping queued:', e);
      }
      if (!done) remain.push(p);
    }
    if (remain.length !== q.length) {
      // Photos queued while this pass ran are kept too.
      const names = new Set(q.map((p) => p.name));
      savePhotoQueue([...remain, ...loadPhotoQueue().filter((p) => !names.has(p.name))]);
      renderPhotoStrip();
    }
  } finally {
    photoFlushInFlight = false;
  }
}

/** Rebuild the side panel's photo strip: queued shots (amber, ✕ to
 *  discard), then the tuple's uploaded photos — in its PMDSOC folder, and
 *  attachments of its PMD_Production row from before the move (tap to
 *  open). The uploaded half is async + best-effort. */
let stripPaint = 0;

export function renderPhotoStrip(): void {
  const paint = ++stripPaint;
  const strip = document.querySelector<HTMLElement>('[data-photo-strip]');
  if (!strip) return;
  const mc = S!.mc;
  const shiftId = sid();
  const job = S!.selJob;
  const queued = loadPhotoQueue().filter(
    (p) => p.mc === mc && p.shiftId === shiftId && p.job === job,
  );
  strip.innerHTML = queued
    .map(
      (p) =>
        `<span class="photo-thumb pending" title="${p.batch ? 'Waiting to upload to PMDSOC' : 'Uploads to PMD_Production at Sign off'}"><img src="${p.dataUrl}" alt=""><button type="button" data-photo-del="${escapeHtml(p.name)}" title="Discard this photo">✕</button></span>`,
    )
    .join('');
  strip.querySelectorAll<HTMLButtonElement>('[data-photo-del]').forEach((b) =>
    b.addEventListener('click', () => {
      savePhotoQueue(loadPhotoQueue().filter((p) => p.name !== b.dataset.photoDel));
      renderPhotoStrip();
    }),
  );
  if (!job || (!dalRef.listProductionPhotos && !dalRef.listSocPhotos)) return;
  const folder = dalRef.listSocPhotos ? currentBatch().photosFolder : '';
  void (async () => {
    try {
      const [inFolder, attached] = await Promise.all([
        folder ? dalRef.listSocPhotos!(folder).catch(() => []) : Promise.resolve([]),
        dalRef.listProductionPhotos ? dalRef.listProductionPhotos(mc, shiftId, job).catch(() => []) : Promise.resolve([]),
      ]);
      const up = [
        ...inFolder.map((a) => ({ ...a, where: 'in PMDSOC' })),
        ...attached.map((a) => ({ ...a, where: 'attached to PMD_Production' })),
      ];
      // The operator may have switched tuple while we awaited.
      // A newer repaint started meanwhile (it adds the uploaded photos
      // itself), or the operator switched tuple while we awaited.
      if (paint !== stripPaint || S!.mc !== mc || sid() !== shiftId || S!.selJob !== job) return;
      const cur = document.querySelector<HTMLElement>('[data-photo-strip]');
      if (!cur || up.length === 0) return;
      cur.insertAdjacentHTML(
        'beforeend',
        up
          .map(
            (a) =>
              `<a class="photo-thumb" href="${escapeHtml(a.url)}" target="_blank" rel="noopener" title="${escapeHtml(a.name)} — ${a.where}"><img src="${escapeHtml(a.url)}" alt="${escapeHtml(a.name)}"></a>`,
          )
          .join(''),
      );
    } catch {
      /* listing attachments is cosmetic — never block the sheet on it */
    }
  })();
}

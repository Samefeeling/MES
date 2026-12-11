// Photo snapshot — what one batch of HMI photos showed, as read, bound to
// box IDs. Immutable: built from read.json (the reader's file beside the
// photos, never rewritten by the MES); a correction is a new SOC revision,
// not a change of the snapshot.
//
// read.json protocol
//   v1 (current reader, intake.py): record.fields (standard columns) and
//      record.machine_specific ("Screen > Label = value [unit] (state)",
//      labels may end " @BOXID"), uncertain, flags.
//   v2 (contract for the reader): schemaVersion 2, machineId,
//      templateVersion, pageId, observations[{ observationId, cellId, rawText,
//      value, unit, status read|uncertain|unreadable, quality?, photo?,
//      region? }] — every observation names its box; no free label decides a
//      position. Confidence is a stated quality, never an invented number.
//
// Each observation gets exactly one disposition: machine box, device box,
// note, excluded (with the reason) or review.
import type { SocMs, SocReadResult, SocValue } from '../soc';
import { splitMsText } from '../soc';
import type { SocLayouts } from '../soc-layout';
import type { SocParamRegistry } from './parameter-registry';
import { type SocDisposition, type SocReviewItem, boxValue, routeView } from './routing';

export type SocObsStatus = 'read' | 'uncertain' | 'unreadable';

export interface SocObservationV2 {
  observationId: string;
  cellId: string;
  rawText?: string;
  value: string;
  unit?: string;
  status: SocObsStatus;
  /** Stated reading quality (e.g. "clear", "glare", "blurred"); no invented confidence. */
  quality?: string;
  confidence?: number;
  photo?: string;
  region?: [number, number, number, number];
  source?: 'photo' | 'manual';
}

export interface SocReadV2 {
  schemaVersion: 2;
  machineId: string;
  templateVersion: string;
  pageId?: string;
  photoId?: string;
  batchId: string;
  recordId?: string;
  die?: string;
  takenAt?: string;
  readAt?: string;
  reader?: string;
  noSettings?: boolean;
  /** Photos the reading covered (photos added later are read again). */
  photos?: number;
  observations: SocObservationV2[];
  /** Which page (or "DEVICE:<device>") each photo shows, as the reader identified it. */
  pages?: Array<{ photo: string; pageId: string }>;
  /** Fingerprint of the dictionary the reader read against (soc:dictionary). */
  dictionary?: string;
  /** Pages the reader could not identify (photo → review, not guessed). */
  unknownPages?: Array<{ photo: string; note?: string }>;
}

export interface SocSnapshotCell {
  id: string;
  value: string;
  unit: string;
  status: SocObsStatus | 'conflict';
  /** Keys / observations it was read under. */
  sources: string[];
}

export interface SocPhotoSnapshot {
  batchId: string;
  machineId: string;
  templateVersion: string;
  /** Template version of the press now (a different one: the batch goes to review). */
  templateNow: string;
  takenAt: string;
  readAt: string;
  reader: string;
  schemaVersion: 1 | 2;
  cells: Map<string, SocSnapshotCell>;
  /** Every input key → where it went (exactly one each). */
  disposition: Map<string, SocDisposition>;
  review: SocReviewItem[];
  /** The batch as a standard-shaped layer (for intake). */
  layer: { values: Record<string, SocValue>; ms: SocMs };
  /** Keys the reader was unsure of. */
  unsure: Set<string>;
}

export function isReadV2(x: unknown): x is SocReadV2 {
  return !!x && typeof x === 'object' && (x as { schemaVersion?: unknown }).schemaVersion === 2 && Array.isArray((x as { observations?: unknown }).observations);
}

/**
 * A v2 reading as the v1 shape the intake already takes: each observation
 * becomes "<dictionary label> @<cellId>" — the box ID decides the box. An
 * unreadable observation is kept (empty value, state "unreadable") so the box
 * shows it needs a new photo, and is listed as unsure.
 */
export function v2ToV1(r: SocReadV2, dictionary: Record<string, string> = {}): SocReadResult {
  const ms: Record<string, [string, string?, string?]> = {};
  const uncertain: Array<{ field: string; note: string }> = [];
  for (const o of r.observations) {
    const label = `${dictionary[o.cellId] ?? o.cellId} @${o.cellId}`;
    const note = o.status === 'read' ? '' : o.status;
    ms[label] = note ? [o.status === 'unreadable' ? '' : o.value, o.unit ?? '', note] : o.unit ? [o.value, o.unit] : [o.value];
    if (o.status !== 'read') uncertain.push({ field: 'ms:' + label, note: o.quality ?? o.status });
  }
  // A photo whose page could not be told stays traceable (review), never guessed.
  for (const u of r.unknownPages ?? []) uncertain.push({ field: 'photo:' + u.photo, note: 'page not identified' + (u.note ? ': ' + u.note : '') });
  return {
    batchId: r.batchId,
    recordId: r.recordId ?? '',
    die: r.die ?? '',
    press: r.machineId,
    readAt: r.readAt ?? '',
    reader: r.reader ?? '',
    ...(r.noSettings ? { noSettings: true } : {}),
    ...(r.photos !== undefined ? { photos: r.photos } : {}),
    record: { machine_specific: ms, uncertain },
  };
}

/**
 * A read.json as stored beside the photos, in the form the intake and the
 * readings list take: v2 (box IDs) is turned into v1 keys `label @ID`, so the
 * ID decides the box; v1 passes through. Anything else is not a reading.
 */
export function asReadResult(raw: unknown, layouts?: SocLayouts | null): SocReadResult | null {
  if (!raw || typeof raw !== 'object') return null;
  if (isReadV2(raw)) return v2ToV1(raw, layouts?.params ?? {});
  const r = raw as SocReadResult;
  return r.record && typeof r.record === 'object' ? r : null;
}

/** The layer of a v1 reading (fields + screen values), as the intake reads it. */
export function readLayer(read: SocReadResult): { values: Record<string, SocValue>; ms: SocMs } {
  const values: Record<string, SocValue> = {};
  const skip = new Set(['ToolNum', 'Machine', 'SheetDate', 'SourceDoc', 'SourceType', 'Status', 'Variant']);
  for (const [k, v] of Object.entries(read.record.fields ?? {})) if (!skip.has(k) && v !== '' && v !== null) values[k] = v;
  const ms: SocMs = {};
  const raw = read.record.machine_specific;
  if (Array.isArray(raw)) {
    for (const line of raw) {
      const i = line.lastIndexOf(' = ');
      if (i > 0) ms[line.slice(0, i).trim()] = splitMsText(line.slice(i + 3));
    }
  } else if (raw) for (const [k, a] of Object.entries(raw)) ms[k] = a;
  return { values, ms };
}

/** Template version of a press in the layouts file ('' when not versioned). */
export function templateVersionOf(layouts: SocLayouts, press: string): string {
  return layouts.layouts[press]?.template?.version ?? '';
}

/** Build the immutable snapshot of one batch. */
export function photoSnapshot(
  reg: SocParamRegistry,
  input: SocReadResult | SocReadV2,
  opts: { layouts?: SocLayouts | null; takenAt?: string } = {},
): SocPhotoSnapshot {
  const dict = (opts.layouts as { params?: Record<string, string> } | null | undefined)?.params ?? {};
  const v2 = isReadV2(input);
  const read = v2 ? v2ToV1(input, dict) : input;
  const layer = readLayer(read);
  const r = routeView(reg, layer, opts.layouts);
  const unsure = new Set<string>();
  for (const u of read.record.uncertain ?? []) {
    const f = typeof u === 'string' ? u.split(/[:\s]/)[0] : u.field ?? '';
    if (f) unsure.add(f);
  }
  for (const [k, v] of Object.entries(read.record.flags ?? {})) if (v[0] !== 'AUTO') unsure.add(k);
  const cells = new Map<string, SocSnapshotCell>();
  for (const [id, ev] of r.machine) {
    const b = boxValue(ev);
    if (!b) continue;
    const u = ev.some((e) => unsure.has(e.key) || unsure.has(e.key.slice(3)));
    cells.set(id, {
      id,
      value: b.value,
      unit: b.unit,
      status: b.conflict ? 'conflict' : /unreadable/.test(b.note) ? 'unreadable' : u ? 'uncertain' : 'read',
      sources: ev.map((e) => e.key),
    });
  }
  const review = [...r.review];
  for (const [id, c] of cells) if (c.status === 'conflict') review.push({ key: c.sources[0], value: c.value, unit: c.unit, reason: 'conflict', candidates: [id], detail: 'one box read with different values in one batch' });
  const machineId = v2 ? input.machineId : read.press;
  const templateVersion = v2 ? input.templateVersion : '';
  const templateNow = opts.layouts ? templateVersionOf(opts.layouts, machineId) : '';
  if (v2 && templateNow && templateVersion !== templateNow)
    review.push({ key: `batch:${input.batchId}`, value: templateVersion, unit: '', reason: 'unknown-id', detail: `read against template ${templateVersion}, press template is ${templateNow}: confirm the template version` });
  if (v2) for (const p of input.unknownPages ?? []) review.push({ key: `photo:${p.photo}`, value: '', unit: '', reason: 'unmapped', detail: `page not identified${p.note ? ': ' + p.note : ''}` });
  return {
    batchId: read.batchId,
    machineId,
    templateVersion,
    templateNow,
    takenAt: opts.takenAt ?? (v2 ? input.takenAt ?? '' : ''),
    readAt: read.readAt,
    reader: read.reader,
    schemaVersion: v2 ? 2 : 1,
    cells,
    disposition: r.disposition,
    review,
    layer,
    unsure,
  };
}

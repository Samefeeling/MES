// Values a photo reading delivered as "unsure", for a person to review on the
// SOC page (intake.config.json reviewUnsureInMes on the reader's PC).
//
// The reader marks a box unsure when it was not located by a checked
// calibration, its unit is not the template's, its photo's page was not
// identified, or two photos showed two values (conflict). The background
// intake (ui/soc-intake.ts) lets an unsure value fill an empty box but never
// replace a value already set, and a conflict has no value at all — so these
// are listed here, each with what the photos showed and what the setting has
// now, and the person picks.
import type { SocMsValue, SocReadResult, SocValue } from '../soc';

export interface SocUnsureCandidate {
  value: string;
  unit: string;
  /** Photo it was read on, when the reading says. */
  photo: string;
}

export interface SocUnsureItem {
  /** `ms:<label>` (a screen label, may end " @BOXID"), a column name, or `photo:<file>`. */
  field: string;
  /** Screen label without the box ID / column / photo file name. */
  label: string;
  /** Box ID ('' when none). */
  id: string;
  /** What the photos showed: one value, or every candidate of a conflict. */
  candidates: SocUnsureCandidate[];
  /** The reader's note (why it is unsure). */
  note: string;
  kind: 'value' | 'conflict' | 'photo';
}

interface ConflictEntry {
  id?: string;
  candidates?: Array<{ value?: unknown; unit?: unknown; photo?: unknown }>;
  resolved?: unknown;
}

const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

/** The screen values of a reading as label → [value, unit, status?]. */
function msOf(read: SocReadResult): Record<string, SocMsValue> {
  const ms = read.record.machine_specific;
  if (!ms) return {};
  if (!Array.isArray(ms)) return ms;
  const out: Record<string, SocMsValue> = {};
  for (const line of ms) {
    const i = line.lastIndexOf(' = ');
    if (i > 0) out[line.slice(0, i).trim()] = [line.slice(i + 3).trim()];
  }
  return out;
}

function cellOf(v: SocMsValue | SocValue | undefined): { value: string; unit: string } | null {
  if (v === undefined || v === null) return null;
  if (Array.isArray(v)) return v[0] === undefined || str(v[0]) === '' ? null : { value: str(v[0]), unit: str(v[1]) };
  return str(v) === '' ? null : { value: str(v), unit: '' };
}

/** Everything the reading marked unsure, in its order; one item per field. */
export function unsureItems(read: SocReadResult): SocUnsureItem[] {
  const ms = msOf(read);
  const conflicts = ((read.record as { conflicts?: ConflictEntry[] }).conflicts ?? []).filter((c) => !c.resolved);
  const out: SocUnsureItem[] = [];
  const seen = new Set<string>();
  for (const u of read.record.uncertain ?? []) {
    // older readers wrote plain strings: "Column: note", or a whole "ms:label @ID"
    const field = typeof u === 'string' ? (/^(ms|photo):/.test(u) ? u.trim() : u.split(/[:\s]/)[0]) : u.field ?? '';
    const note = typeof u === 'string' ? (/^(ms|photo):/.test(u) ? '' : u.slice(field.length).replace(/^[:\s]+/, '')) : u.note ?? '';
    if (!field || seen.has(field)) continue;
    seen.add(field);
    if (field.startsWith('photo:')) {
      out.push({ field, label: field.slice(6), id: '', candidates: [], note, kind: 'photo' });
      continue;
    }
    if (field.startsWith('ms:')) {
      const full = field.slice(3);
      const m = /\s@([A-Z0-9][A-Z0-9._-]*)$/.exec(full);
      const id = m?.[1] ?? '';
      const label = m ? full.slice(0, m.index).trim() : full;
      const conf = id ? conflicts.find((c) => c.id === id) : undefined;
      const candidates = conf
        ? (conf.candidates ?? []).filter((c) => str(c.value) !== '').map((c) => ({ value: str(c.value), unit: str(c.unit), photo: str(c.photo) }))
        : [cellOf(ms[full])].filter((c): c is { value: string; unit: string } => !!c).map((c) => ({ ...c, photo: '' }));
      out.push({ field, label, id, candidates: dedupe(candidates), note, kind: conf ? 'conflict' : 'value' });
      continue;
    }
    const c = cellOf(read.record.fields?.[field]);
    out.push({ field, label: field, id: '', candidates: c ? [{ ...c, photo: '' }] : [], note, kind: 'value' });
  }
  return out;
}

/** One candidate per value and unit (the same value on two photos is one choice). */
function dedupe(cs: SocUnsureCandidate[]): SocUnsureCandidate[] {
  const by = new Map<string, SocUnsureCandidate>();
  for (const c of cs) {
    const k = `${c.value}\u0000${c.unit}`;
    const had = by.get(k);
    if (!had) by.set(k, { ...c });
    else if (c.photo && !had.photo.split(', ').includes(c.photo)) had.photo = had.photo ? `${had.photo}, ${c.photo}` : c.photo;
  }
  return [...by.values()];
}

/** The reading cut down to one choice for one field, as a reading the
 *  normal proposal path (readProposals) applies box by box. */
export function readingOfChoice(read: SocReadResult, item: SocUnsureItem, choice: SocUnsureCandidate): SocReadResult {
  const record: SocReadResult['record'] = item.field.startsWith('ms:')
    ? { machine_specific: { [item.field.slice(3)]: choice.unit ? [choice.value, choice.unit] : [choice.value] } }
    : { fields: { [item.field]: choice.value } };
  return { ...read, record };
}

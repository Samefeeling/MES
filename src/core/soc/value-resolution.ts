// SOC value resolution across layers, in box-ID space.
//
// A box's identity is its ID, never the name or column a value was stored
// under. So "is this box already set?" and "which value is newer?" are asked
// per ID:
//   - intake (photo → standard): a reading for a box replaces the value of
//     that box under every key the standard holds it by (column, old label,
//     ID label), so the box has one value — never two rows with the old one
//     shown first (audit problems B, C);
//   - carry-over (latest view): an earlier setting fills only a box the
//     current setting has no value for, whatever name either uses (problem D);
//     every filled value keeps where it came from.
import type { SocMs, SocMsValue, SocValue } from '../soc';
import { normMsValue, splitMsText } from '../soc';
import type { SocLayouts } from '../soc-layout';
import type { SocParamRegistry } from './parameter-registry';
import { type SocEvidence, boxValue, routeView, sameValue } from './routing';

export interface SocLayer {
  values: Record<string, SocValue>;
  ms: SocMs;
}

const NO_CARRY_COL = /^(Hold_Total_s|GasDelay_minus_Hold_s|Variant|Product|Material|Colour|ItemNumbers|SetBy|Weight_g|SpecialInstruction|MachineSpecific|ToConfirm|Notes)$/;
const NO_CARRY_MS = /^(\[[^\]]*\] *)?(Monitor|Header|Screen|Notes?)\b/i;
const filled = (v: SocValue | undefined | null): boolean => v !== undefined && v !== null && v !== '';

/** A typed / read value as a column stores it: a number when it reads as one. */
function asColumn(v: string): SocValue {
  const t = v.trim();
  const n = Number(t.replace(',', '.'));
  return t !== '' && !Number.isNaN(n) && /^-?[\d.,]+$/.test(t) ? n : t;
}

function writeKey(out: SocLayer, key: string, value: string, unit: string, note: string): void {
  if (key.startsWith('ms:')) {
    const label = key.slice(3);
    const old = normMsValue(out.ms[label] ?? ['']);
    const u = unit || old[1] || '';
    const n = note || '';
    out.ms[label] = (n ? [value, u, n] : u ? [value, u] : [value]) as SocMsValue;
  } else out.values[key] = asColumn(value);
}

/**
 * The standard after a photo reading, in ID space: for every box the reading
 * holds, its value is written under each key the standard already holds that
 * box by (so the box keeps one value), or under the reading's own key when
 * the standard has none. A box the reader was unsure of only fills an empty
 * box. Two different readings for one box in the same batch are a conflict:
 * both are stored under their own keys (shown in the box, in the review
 * queue), none is picked. Values no box of the press takes are kept as read
 * (devices, notes, review queue) — nothing is dropped.
 */
export function applyReading(
  reg: SocParamRegistry,
  cur: SocLayer,
  read: SocLayer,
  opts: { layouts?: SocLayouts | null; unsure?: ReadonlySet<string> } = {},
): { after: SocLayer; conflicts: string[]; skippedUnsure: string[] } {
  const after: SocLayer = { values: { ...cur.values }, ms: { ...cur.ms } };
  const curR = routeView(reg, cur, opts.layouts);
  const readR = routeView(reg, read, opts.layouts);
  const unsure = opts.unsure ?? new Set<string>();
  const isUnsure = (e: SocEvidence): boolean => unsure.has(e.key) || unsure.has(e.key.slice(3)) || unsure.has(e.id);
  const writes = new Map<string, { value: string; unit: string; note: string; id: string }>();
  const clash = new Set<string>();
  const conflicts: string[] = [];
  const skippedUnsure: string[] = [];
  const rawWrite = (e: SocEvidence): void => writeKey(after, e.key, e.value, e.unit, e.note);
  for (const [id, ev] of readR.machine) {
    const b = boxValue(ev);
    if (!b) continue;
    if (b.conflict) {
      conflicts.push(id);
      for (const e of ev) rawWrite(e);
      continue;
    }
    const existing = (curR.machine.get(id) ?? []).filter((e) => e.value !== '');
    if (existing.length && ev.every(isUnsure)) {
      skippedUnsure.push(id);
      continue;
    }
    const keys = existing.length ? [...new Set(existing.map((e) => e.key))] : [b.key];
    for (const k of keys) {
      const w = writes.get(k);
      if (w && !sameValue(w.value, b.value)) clash.add(k);
      else writes.set(k, { value: b.value, unit: b.unit, note: b.note, id });
    }
  }
  for (const [k, w] of writes) {
    if (clash.has(k)) continue;
    writeKey(after, k, w.value, w.unit, w.note);
  }
  if (clash.size) {
    // two boxes that share one stored column read different values: keep both readings under their own keys
    for (const [id, ev] of readR.machine) if (ev.some((e) => clash.has(e.key) || (curR.machine.get(id) ?? []).some((c) => clash.has(c.key)))) {
      conflicts.push(id);
      for (const e of ev) if (e.key.startsWith('ms:')) rawWrite(e);
    }
  }
  // what no box of the press takes: as read (unchanged legacy behaviour)
  for (const [k, d] of readR.disposition) {
    if (d.to === 'machine') continue;
    if (k.startsWith('ms:')) after.ms[k.slice(3)] = read.ms[k.slice(3)];
    else after.values[k] = read.values[k];
  }
  return { after, conflicts, skippedUnsure };
}

const msNorm = (k: string): string => k.toLowerCase().replace(/[^a-z0-9>]+/g, '');

/**
 * Latest view: the shown setting, completed from earlier settings (newest
 * first) box by box. A box the setting holds under any name is never filled
 * again; a device value (not a box of the press) is filled when the setting
 * holds no value under the same name. `from` says, per filled edit key, which
 * setting the value came from.
 */
export function carryOverById(
  reg: SocParamRegistry,
  values: Record<string, SocValue>,
  ms: SocMs,
  sources: ReadonlyArray<SocLayer & { label: string }>,
  layouts?: SocLayouts | null,
): { values: Record<string, SocValue>; ms: SocMs; from: Record<string, string> } {
  const out: SocLayer = { values: { ...values }, ms: { ...ms } };
  const from: Record<string, string> = {};
  const curR = routeView(reg, { values, ms }, layouts);
  const have = new Set([...curR.machine].filter(([, ev]) => !!boxValue(ev)).map(([id]) => id));
  const haveMs = new Set(Object.keys(ms).map(msNorm));
  for (const src of sources) {
    const r = routeView(reg, src, layouts);
    for (const [id, ev] of r.machine) {
      if (have.has(id)) continue;
      const b = boxValue(ev);
      if (!b) continue;
      const top = b.evidence[0];
      if (top.key.startsWith('ms:')) {
        if (NO_CARRY_MS.test(top.key.slice(3))) continue;
        out.ms[top.key.slice(3)] = src.ms[top.key.slice(3)];
      } else {
        if (NO_CARRY_COL.test(top.key)) continue;
        out.values[top.key] = src.values[top.key];
      }
      from[top.key] = src.label;
      have.add(id);
    }
    // devices beside the press: by name, as before (they have no press box)
    for (const [k, d] of r.disposition) {
      if (d.to !== 'device') continue;
      if (k.startsWith('ms:')) {
        const label = k.slice(3);
        const a = src.ms[label];
        if (NO_CARRY_MS.test(label) || !normMsValue(a)[0] || label in out.ms || haveMs.has(msNorm(label))) continue;
        out.ms[label] = a;
        haveMs.add(msNorm(label));
        from[k] = src.label;
      } else if (!NO_CARRY_COL.test(k) && !filled(out.values[k]) && filled(src.values[k])) {
        out.values[k] = src.values[k];
        from[k] = src.label;
      }
    }
  }
  return { values: out.values, ms: out.ms, from };
}

/** A reader line "Screen > Label = 600.0 [mm] (off)" as a stored screen value. */
export function readLine(line: string): [string, SocMsValue] | null {
  const i = line.lastIndexOf(' = ');
  return i > 0 ? [line.slice(0, i).trim(), splitMsText(line.slice(i + 3))] : null;
}

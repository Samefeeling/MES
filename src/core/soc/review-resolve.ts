// Resolving the SOC review queue: a value no box of the press's template
// takes is moved into a box the person picks, or removed from the setting.
// Either is an ordinary change of the standard — saved through Edit → Save,
// approved there like any other. Pure.
import type { SocChange, SocStandard, SocValue } from '../soc';
import { isMsKey, parseSocInput } from '../soc';
import type { SocBlock } from '../soc-layout';
import type { SocReviewItem } from './routing';

/** A box on the press's screens that a queued value can be moved into. */
export interface SocBoxChoice {
  /** The box's edit key (a column or `ms:<label> @<ID>`). */
  key: string;
  id: string;
  /** `<page> › <block> › <label>` as the screen shows it. */
  label: string;
  /** What the box holds now ('' when empty). */
  value: string;
}

/** Where a value is stored now: the column's value, or the screen value's text. */
function storedValue(std: SocStandard, key: string): SocValue | null {
  if (isMsKey(key)) return std.ms[key.slice(3)]?.[0] ?? null;
  return std.values[key] ?? null;
}

/**
 * Every value box of the press's pages, labelled as the screen labels it —
 * the label left of the box in its row, else the head above it, else the block.
 * Boxes that take no value (key '') are left out.
 */
export function boxChoices(shown: readonly SocBlock[][], pageNames: readonly string[]): SocBoxChoice[] {
  const out: SocBoxChoice[] = [];
  const seen = new Set<string>();
  shown.forEach((blocks, pi) => {
    for (const b of blocks) {
      if (b.dev || b.plain) continue;
      const heads = b.rows.find((r) => r.some((c) => c.kind === 'head')) ?? [];
      for (const row of b.rows) {
        row.forEach((c, ci) => {
          if (c.kind !== 'value' || !c.key || seen.has(c.key)) return;
          seen.add(c.key);
          let left = '';
          for (let j = ci - 1; j >= 0 && !left; j--) {
            const l = row[j];
            if (l.kind === 'label') left = l.text;
          }
          const h = heads[ci];
          const head = h && h.kind === 'head' ? h.text : '';
          const name = [left, head].filter(Boolean).join(' · ') || c.id || c.key;
          out.push({
            key: c.key,
            id: c.id ?? '',
            label: [pageNames[pi] ?? '', b.title, name].filter(Boolean).join(' › ').replace(/\s+/g, ' ').trim(),
            value: c.value,
          });
        });
      }
    }
  });
  return out;
}

/** The boxes to offer for one queued value: its candidate boxes first, then the empty ones, then the rest. */
export function choicesFor(item: SocReviewItem, boxes: readonly SocBoxChoice[]): SocBoxChoice[] {
  const cand = new Set(item.candidates ?? []);
  const rank = (b: SocBoxChoice): number => (cand.has(b.id) ? 0 : b.value === '' ? 1 : 2);
  return boxes.filter((b) => b.key !== item.key).sort((a, b) => rank(a) - rank(b));
}

/** Move a queued value into a box: the box takes the value, the old name is cleared. */
export function reviewMoveChanges(std: SocStandard, item: SocReviewItem, target: SocBoxChoice): SocChange[] {
  const reason = `Review queue: moved from ${item.key.replace(/^ms:/, '')}`;
  const into: SocChange = isMsKey(target.key)
    ? { key: target.key, from: storedValue(std, target.key), to: item.value, msUnit: item.unit || undefined, reason }
    : { key: target.key, from: storedValue(std, target.key), to: parseSocInput(item.value), reason };
  return [into, { key: item.key, from: storedValue(std, item.key), to: null, reason: `Review queue: moved to ${target.id || target.label}` }];
}

/** Remove a queued value from the setting (read in error, or not a setting at all). */
export function reviewRemoveChanges(std: SocStandard, item: SocReviewItem): SocChange[] {
  return [{ key: item.key, from: storedValue(std, item.key), to: null, reason: 'Review queue: removed' }];
}

/**
 * A device page read as the wrong device: the hot-runner zones were really the
 * die's nozzle heaters (850T, a Eurotherm read as DME zones) or the reverse.
 * Every value on the page moves to the same-numbered box of the other device
 * (zone n ↔ nozzle heater n, by box ID) and leaves the page it was on. An
 * ordinary change: Edit → Save keeps it.
 */
export function deviceMoveChanges(std: Pick<SocStandard, 'values' | 'ms'>, blocks: readonly SocBlock[], to: 'heat' | 'dme'): SocChange[] {
  const out: SocChange[] = [];
  const cleared = new Set<string>();
  for (const b of blocks)
    for (const c of b.rows.flat()) {
      if (c.kind !== 'value' || c.value === '' || !c.key) continue;
      const n = /^AUX\.(?:DME\.ZONE|HEAT\.NOZZLE)(\d+)$/.exec(c.id ?? '')?.[1];
      if (!n) continue;
      for (const k of [c.key, ...(c.also ?? [])]) {
        if (cleared.has(k)) continue;
        const from = storedValue(std as SocStandard, k);
        if (from === null || from === '') continue;
        cleared.add(k);
        out.push({ key: k, from, to: null });
      }
      const label = to === 'heat' ? `Nozzle heater ${Number(n)} @AUX.HEAT.NOZZLE${n}` : `Hot runner (DME) > Zone ${Number(n)} @AUX.DME.ZONE${n}`;
      out.push({ key: 'ms:' + label, from: std.ms[label]?.[0] ?? null, to: c.value, msUnit: c.unit || '°C' });
    }
  return out;
}

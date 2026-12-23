/**
 * `PMD_ProductDieColor` — the PMD dashboard's list of which die and which
 * colour each moulded part runs in, keyed on PartNum. The press plan reads it
 * to tell a die change from an insert or colour change (`pressPlan`).
 *
 * Read only. Every column but PartNum is optional on the list, and a part it
 * does not name simply has no die — which the press plan treats as a die
 * change, the safe answer.
 */

import type { Job } from '@/domain/types';
import type { ListItemFields } from './lists.client';

export const PRODUCT_DIE_COLOR_LIST: string =
  import.meta.env.VITE_PRODUCT_DIE_COLOR_LIST || 'PMD_ProductDieColor';

export interface PartDie {
  die: string | null;
  dieName: string | null;
  color: string | null;
  /** ColorHex as `#rrggbb`, null when the cell is not a colour. */
  hex: string | null;
}

/** "#1E3A8A", "1e3a8a", "#abc" → "#1e3a8a"; anything else → null. */
export function readHex(v: string | null): string | null {
  const s = (v ?? '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{6}$/i.test(s)) return `#${s.toLowerCase()}`;
  if (/^[0-9a-f]{3}$/i.test(s)) return `#${[...s.toLowerCase()].map((c) => c + c).join('')}`;
  return null;
}

const text = (row: ListItemFields, ...names: string[]): string | null => {
  for (const name of names) {
    const v = row[name];
    if (v === null || v === undefined) continue;
    const s = String(v).replace(/ /g, ' ').trim();
    if (s !== '') return s;
  }
  return null;
};

/** Part numbers are typed by hand on the list: case and stray blanks aside. */
const partKey = (part: string): string => part.trim().toUpperCase();

/**
 * A colour name for comparing: "Dark Grey" and "darkgrey" are one colour, and
 * so are "Aqua" and "Aqua-E" — the list adds a one-letter grade that the part
 * descriptions leave off. "slate" and "slate pcr" stay two.
 */
const colourKey = (name: string): string =>
  name.trim().toLowerCase().replace(/[\s-]+[a-z]$/, '').replace(/[^a-z0-9]/g, '');

/** Colour (`colourKey`) → the hex most of its parts carry, and its name. */
function hexByColour(dies: Iterable<PartDie>): Map<string, { hex: string; name: string }> {
  const counts = new Map<string, Map<string, { n: number; name: string }>>();
  for (const { color, hex } of dies) {
    const key = colourKey(color ?? '');
    if (!key || !hex || !color) continue;
    const held = counts.get(key) ?? new Map<string, { n: number; name: string }>();
    held.set(hex, { n: (held.get(hex)?.n ?? 0) + 1, name: held.get(hex)?.name ?? color });
    counts.set(key, held);
  }
  return new Map(
    [...counts].map(([key, held]) => {
      const [hex, { name }] = [...held].sort((a, b) => b[1].n - a[1].n)[0];
      return [key, { hex, name }];
    }),
  );
}

/** Part number (`partKey`) → its die and colour. */
export function parseDieColors(rows: readonly ListItemFields[]): Map<string, PartDie> {
  const out = new Map<string, PartDie>();
  for (const row of rows) {
    const part = text(row, 'PartNum', 'Part_x0020_Num', 'Title');
    if (!part) continue;
    const die = text(row, 'DieNumber', 'Die_x0020_Number');
    const dieName = text(row, 'Die', 'DieDescription');
    // A part listed twice: a blank cell on one row does not wipe the other's.
    const seen = out.get(partKey(part));
    out.set(partKey(part), {
      die: die ?? dieName ?? seen?.die ?? null,
      dieName: dieName ?? seen?.dieName ?? null,
      color: text(row, 'ActualColor', 'Actual_x0020_Color', 'ColorHex') ?? seen?.color ?? null,
      hex: readHex(text(row, 'ColorHex', 'Color_x0020_Hex', 'HexColor')) ?? seen?.hex ?? null,
    });
  }
  return out;
}

/**
 * The press orders, each told its die and colour where the list knows them.
 *
 * A part with no ColorHex takes the hex of another part of its colour: by its
 * own ActualColor, else by the colour its description ends in ("… - Aqua").
 */
export function withDieColors(jobs: readonly Job[], dies: ReadonlyMap<string, PartDie>): Job[] {
  const hexes = hexByColour(dies.values());
  return jobs.map((job) => {
    if (!job.press) return job;
    const known = dies.get(partKey(String(job.partNum)));
    const own = job.press.hex ?? known?.hex ?? null;
    const named = job.press.color ?? known?.color ?? null;
    const borrowed = own
      ? undefined
      : (hexes.get(colourKey(named ?? '')) ?? hexes.get(colourKey(job.description.split(' - ').at(-1) ?? '')));
    if (!known && !borrowed) return job;
    return {
      ...job,
      press: {
        ...job.press,
        die: job.press.die ?? known?.die ?? null,
        dieName: job.press.dieName ?? known?.dieName ?? null,
        color: named,
        hex: own ?? borrowed?.hex ?? null,
        ...(borrowed ? { hexFrom: borrowed.name } : {}),
      },
    };
  });
}

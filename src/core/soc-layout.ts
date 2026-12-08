// SOC press screens — the layouts file (PMDSOC/Export/layouts.json, written
// from the SOC skill's assets/hmi_layouts.json) turned into rows of cells
// for one standard or record. Same rules as the local lookup page:
//   "=Col|unit"      a column value (alternatives "=A,=B,~rx")
//   "~regex|unit"    a machine-specific value whose "Screen > Label" matches
//   "#Header"        a header cell; plain text is a label
// Blocks: rows, ms (every screen value matching a regex not shown yet),
// meiki (Meiki hold + fill table), dyn (stage table ending in "End").
import type { SocFlags, SocMs, SocValue } from './soc';
import { msKey } from './soc';

export interface SocLayoutBlock {
  t?: string;
  span?: number;
  rows?: string[][];
  ms?: string;
  meiki?: number;
  dyn?: { pre: string; max: number; min?: number; endLabel?: string; rows: Array<[string, string, string?]> };
}
export interface SocLayoutPage {
  tab: string;
  title?: string;
  blocks: SocLayoutBlock[];
  more?: string;
  aux?: string;
}
export interface SocLayout {
  theme: string;
  brand: string;
  pages: SocLayoutPage[];
  assumed?: boolean;
  retired?: boolean;
}
export interface SocLayouts {
  layouts: Record<string, SocLayout>;
  sheet: SocLayoutPage;
  aux?: Record<string, string>;
}

/** What a screen is drawn from. */
export interface SocView {
  values: Record<string, SocValue>;
  ms: SocMs;
  flags?: SocFlags;
  units?: Record<string, string>;
}

export type SocCell =
  | { kind: 'empty' }
  | { kind: 'label'; text: string }
  | { kind: 'head'; text: string }
  | {
      kind: 'value';
      /** Edit key: a column name or `ms:<label>`; '' when nothing can be
       *  written there (a screen value this standard does not hold). */
      key: string;
      value: string;
      unit: string;
      flag?: [string, string];
      note?: string;
    };

export interface SocBlock {
  title: string;
  span: number;
  rows: SocCell[][];
}

const UNITS = /^(s|mm|%|kgf|k|mm\/s|°C|bar|t|kN|min|MPa|rpm)$/;
const okU = (x: string | undefined): string => (x && !/no unit|^\(|unclear|\?/i.test(x) ? x : '');

function unitOf(view: SocView, col: string): string {
  const u = view.units ?? {};
  if (u[col]) return okU(u[col]);
  const pu = String(view.values.PressUnit ?? u.PressUnit ?? '');
  const su = String(view.values.SpeedUnit ?? u.SpeedUnit ?? '');
  if (/_PRES$|^BackPres/.test(col)) return okU(pu);
  if (/_SPD$/.test(col) && !/^Charge/.test(col)) return okU(su);
  return '';
}

function fmt(v: SocValue | undefined): string {
  if (v === undefined || v === null) return '';
  if (typeof v === 'number') return String(Math.round(v * 1000) / 1000);
  return String(v);
}

class Resolver {
  readonly used = new Set<string>();
  constructor(readonly view: SocView) {}

  ms(rxs: string): { key: string; v: string; u: string; note: string } | null {
    let rx: RegExp;
    try {
      rx = new RegExp(rxs, 'i');
    } catch {
      return null;
    }
    for (const k of Object.keys(this.view.ms)) {
      if (/^Monitor/i.test(k)) continue;
      if (rx.test(k)) {
        const a = this.view.ms[k];
        this.used.add(k);
        return { key: k, v: a[0] ?? '', u: a[1] ?? '', note: a[2] ?? '' };
      }
    }
    return null;
  }

  cell(c: string): SocCell {
    if (c === null || c === undefined || c === '') return { kind: 'empty' };
    if (c[0] === '#') return { kind: 'head', text: c.slice(1) };
    if (c[0] !== '=' && c[0] !== '~') return { kind: 'label', text: c };
    const i = c.lastIndexOf('|');
    let src = c;
    let lu = '';
    if (i > 0 && UNITS.test(c.slice(i + 1))) {
      src = c.slice(0, i);
      lu = c.slice(i + 1);
    }
    let firstCol = '';
    const parts = src[0] === '~' ? [src] : src.split(',');
    for (const raw of parts) {
      const t = raw.trim();
      if (!t) continue;
      if (t[0] === '~') {
        const r = this.ms(t.slice(1));
        if (r) {
          let value = r.v;
          if (/^(selected|ticked|checked)$/i.test(value)) value = r.key.split(' > ').pop()!.replace(/^Charge /, '');
          return { kind: 'value', key: msKey(r.key), value, unit: okU(r.u) || lu, note: r.note || undefined };
        }
      } else {
        const col = t.replace(/^=/, '');
        if (!firstCol) firstCol = col;
        const v = this.view.values[col];
        if (v !== undefined && v !== '') {
          this.used.add('f:' + col);
          return { kind: 'value', key: col, value: fmt(v), unit: lu || unitOf(this.view, col), flag: this.view.flags?.[col] };
        }
      }
    }
    return { kind: 'value', key: firstCol, value: '', unit: lu, flag: firstCol ? this.view.flags?.[firstCol] : undefined };
  }

  segN(pre: string, fields: string[], max: number, msrx: string): number {
    let n = 0;
    for (let i = 1; i <= max; i++) {
      if (fields.some((f) => this.view.values[`${pre}${i}_${f}`] !== undefined && this.view.values[`${pre}${i}_${f}`] !== '')) n = i;
    }
    const m = this.ms(msrx);
    const k = m ? parseInt(m.v, 10) : NaN;
    return Math.max(n, Number.isNaN(k) ? 0 : Math.min(k, max));
  }

  meikiRows(): string[][] {
    const nf = Math.max(this.segN('Inj', ['SPD', 'PRES', 'ENDPOS'], 10, 'Fill\\. Speed seg'), 1);
    const nh = Math.max(this.segN('Hold', ['SPD', 'PRES', 'TIME'], 5, 'Hold Pres\\. seg'), 1);
    const H: number[] = [];
    const F: number[] = [];
    for (let i = nh; i >= 1; i--) H.push(i);
    for (let i = nf; i >= 1; i--) F.push(i);
    return [
      [''].concat(H.map((i) => `#Hold ${i}`), F.map((i) => `#${i}`)),
      ['Speed %'].concat(H.map((i) => `=Hold${i}_SPD`), F.map((i) => `=Inj${i}_SPD`)),
      ['  mode'].concat(H.map((i) => `~hold ${i} speed mode`), F.map((i) => `~stage ${i} speed mode`)),
      ['Time s'].concat(H.map((i) => `=Hold${i}_TIME`), F.map((_, j) => (j === 0 ? '~fill time|s' : ''))),
      ['Pressure MPa'].concat(H.map((i) => `=Hold${i}_PRES`), F.map((i) => `=Inj${i}_PRES`)),
      ['  mode'].concat(H.map((i) => `~hold ${i} pressure mode`), F.map((i) => `~stage ${i} pressure mode`)),
      ['Position mm'].concat(H.map(() => ''), F.map((i) => `=Inj${i}_ENDPOS`)),
    ];
  }

  dynRows(d: NonNullable<SocLayoutBlock['dyn']>): string[][] {
    let n = 0;
    for (let i = 1; i <= d.max; i++) {
      if (d.rows.some((r) => this.view.values[`${d.pre}${i}_${r[1]}`] !== undefined)) n = i;
    }
    if (!n) n = d.min || 3;
    const idx: number[] = [];
    for (let i = n; i >= 1; i--) idx.push(i);
    const head = [''].concat(idx.map((i, j) => '#' + (j === 0 && d.endLabel ? d.endLabel : String(i))));
    return [head].concat(d.rows.map((r) => [r[0]].concat(idx.map((i) => `=${d.pre}${i}_${r[1]}${r[2] ? '|' + r[2] : ''}`))));
  }

  msRows(rxs: string): string[][] {
    let rx: RegExp;
    try {
      rx = new RegExp(rxs, 'i');
    } catch {
      return [];
    }
    const rows: string[][] = [];
    for (const k of Object.keys(this.view.ms)) {
      if (/^Monitor/i.test(k) || this.used.has(k) || !rx.test(k)) continue;
      rows.push([k.split(' > ').slice(1).join(' > ') || k, '~^' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$']);
    }
    return rows;
  }
}

/** The press's screens, or the setting-sheet page when the press has none. */
export function pagesFor(layouts: SocLayouts, press: string): { layout: SocLayout | null; pages: SocLayoutPage[] } {
  const layout = layouts.layouts[press] ?? null;
  const pages = layout && layout.pages.length ? layout.pages : [layouts.sheet];
  return { layout, pages };
}

/**
 * One screen as rows of cells. Blocks are resolved in order; the "more on this
 * screen" list (page.more) and `ms` blocks pick up whatever screen values the
 * blocks before them did not show, so nothing read from a photo is hidden.
 */
export function resolvePage(page: SocLayoutPage, view: SocView): SocBlock[] {
  const r = new Resolver(view);
  const blocks = page.blocks.concat(page.more ? [{ t: 'More on this screen', span: 12, ms: page.more }] : []);
  const out: SocBlock[] = [];
  // ms blocks go last so they only collect what the others left.
  const fixed = blocks.map((b, i) => ({ b, i })).filter((x) => !x.b.ms);
  const lists = blocks.map((b, i) => ({ b, i })).filter((x) => x.b.ms);
  const resolved = new Map<number, SocBlock>();
  for (const { b, i } of fixed) {
    const rows = b.meiki ? r.meikiRows() : b.dyn ? r.dynRows(b.dyn) : b.rows ?? [];
    resolved.set(i, { title: b.t ?? '', span: b.span ?? 12, rows: rows.map((row) => row.map((c) => r.cell(c))) });
  }
  for (const { b, i } of lists) {
    const rows = r.msRows(b.ms!);
    if (rows.length) resolved.set(i, { title: b.t ?? '', span: b.span ?? 12, rows: rows.map((row) => row.map((c) => r.cell(c))) });
  }
  for (let i = 0; i < blocks.length; i++) {
    const b = resolved.get(i);
    if (b) out.push(b);
  }
  return out;
}

/** Screen values no page of the press shows (shown in a last "Other" list). */
export function unshownMs(pages: readonly SocLayoutPage[], view: SocView): string[] {
  const seen = new Set<string>();
  for (const p of pages) {
    for (const b of resolvePage(p, view)) {
      for (const row of b.rows) for (const c of row) if (c.kind === 'value' && c.key.startsWith('ms:')) seen.add(c.key.slice(3));
    }
  }
  return Object.keys(view.ms).filter((k) => !seen.has(k) && !/^Monitor/i.test(k));
}

// SOC parameter registry — every box of a press's HMI template as one
// permanent parameter: its ID, page, block, row, column, unit, and the legacy
// names (standard columns `=Col`, curated label patterns `~rx`) that the
// legacy mapping adapter may use for data stored before the box had an ID.
//
// The registry is built from the template (layouts.json) only: it never looks
// at values. Identity = the ID. Position (page / block / row / column) is
// fixed by the template; dynamic stage tables (Meiki hold + fill, LS Mtron
// inject / hold) get one ID per process stage, and their physical column is
// computed from the stage count and the machine's direction, never from an
// array index of the data.
import type { SocLayoutBlock, SocLayoutPage, SocLayouts } from '../soc-layout';

/** Namespace of a parameter: the press's own screens, the paper setting
 *  sheet (presses with no HMI photos), or a device beside the press. */
export type SocParamNs = 'machine' | 'sheet' | 'aux';

export interface SocStageRef {
  /** Stage group: FILL / HOLD (Meiki), INJ / HOLD (LS Mtron). */
  group: string;
  /** Process stage number (1 = first stage of the process). */
  stage: number;
  /** Row field: SPEED, PRESSURE, POSITION, TIME, SPEED_MODE, PRESSURE_MODE. */
  field: string;
}

export interface SocParam {
  id: string;
  ns: SocParamNs;
  press: string;
  /** Index of the page in the template and its stable page ID (from the tab). */
  page: number;
  pageId: string;
  pageTitle: string;
  /** Index of the block in the page (the layout's own block order). */
  block: number;
  blockTitle: string;
  /** Row / column inside the block; -1 for stage cells (see `stage`). */
  row: number;
  col: number;
  /** Display label (parameter dictionary), never an identity. */
  label: string;
  /** Unit written in the template ('' when the head / row label carries it). */
  unit: string;
  /** Standard columns that hold this box (legacy / paper storage). */
  cols: string[];
  /** Curated legacy label patterns of this box (tested on "Screen > Label"). */
  patterns: string[];
  stage?: SocStageRef;
}

export interface SocParamRegistry {
  press: string;
  /** ID prefix of the press ("B1", "T13" …); '' when it has none. */
  prefix: string;
  ns: SocParamNs;
  params: SocParam[];
  byId: Map<string, SocParam>;
  /** Standard column → IDs that show it (more than one when the HMI shows the
   *  same machine value on two screens, e.g. Batt2 cooling time on 05 and 23). */
  byCol: Map<string, string[]>;
  /** Stage tables: block key "page:block" → stage table definition. */
  stages: Map<string, SocStageTable>;
}

export interface SocStageTable {
  page: number;
  block: number;
  kind: 'meiki' | 'dyn';
  /** ID prefix of the table ("T55.INJ", "T13.INJ"). */
  idPrefix: string;
  /** Stage groups, left to right on the screen. */
  groups: Array<{ group: string; max: number; min: number; countId?: string; countCols: string[] }>;
}

const UNITS = /^(s|mm|%|kgf|k|mm\/s|°C|bar|t|kN|min|MPa|rpm)$/;

/** Parse one template cell "@ID =A,=B,~rx|unit". */
export function parseCell(raw: string): { id: string; cols: string[]; patterns: string[]; unit: string } | null {
  const m = /^@([A-Z0-9][A-Z0-9._-]*)\s+/.exec(raw);
  const body = m ? raw.slice(m[0].length) : raw;
  if (body[0] !== '=' && body[0] !== '~') return null;
  let src = body;
  let unit = '';
  const i = body.lastIndexOf('|');
  if (i > 0 && UNITS.test(body.slice(i + 1))) {
    src = body.slice(0, i);
    unit = body.slice(i + 1);
  }
  const parts = (src[0] === '~' ? [src] : src.split(',')).map((x) => x.trim()).filter(Boolean);
  const cols: string[] = [];
  const patterns: string[] = [];
  for (const t of parts) {
    if (t[0] === '~') patterns.push(t.slice(1));
    else cols.push(t.replace(/^=/, ''));
  }
  return { id: m ? m[1] : '', cols, patterns, unit };
}

/** Stable page ID from the page's tab ("VALVE\nGATE 1" → VALVE_GATE_1). */
export function pageIdOf(p: SocLayoutPage): string {
  return p.tab
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
}

const two = (n: number): string => String(n).padStart(2, '0');

/** ID of one stage cell of a stage table. */
export function stageId(prefix: string, group: string, stage: number, field: string): string {
  return `${prefix}.${group}.STAGE${two(stage)}.${field}`;
}

/** The stage cells of a Meiki hold + fill table (same boxes the screen draws). */
function meikiParams(): Array<{ ref: SocStageRef; cols: string[]; patterns: string[]; unit: string; label: string }> {
  const out: Array<{ ref: SocStageRef; cols: string[]; patterns: string[]; unit: string; label: string }> = [];
  for (let i = 1; i <= 5; i++) {
    out.push({ ref: { group: 'HOLD', stage: i, field: 'SPEED' }, cols: [`Hold${i}_SPD`], patterns: [], unit: '', label: `Hold ${i} Speed %` });
    out.push({ ref: { group: 'HOLD', stage: i, field: 'SPEED_MODE' }, cols: [], patterns: [`hold ${i} speed mode`], unit: '', label: `Hold ${i} speed mode` });
    out.push({ ref: { group: 'HOLD', stage: i, field: 'TIME' }, cols: [`Hold${i}_TIME`], patterns: [], unit: '', label: `Hold ${i} Time s` });
    out.push({ ref: { group: 'HOLD', stage: i, field: 'PRESSURE' }, cols: [`Hold${i}_PRES`], patterns: [], unit: '', label: `Hold ${i} Pressure MPa` });
    out.push({ ref: { group: 'HOLD', stage: i, field: 'PRESSURE_MODE' }, cols: [], patterns: [`hold ${i} pressure mode`], unit: '', label: `Hold ${i} pressure mode` });
    out.push({ ref: { group: 'HOLD', stage: i, field: 'POSITION' }, cols: [`Hold${i}_ENDPOS`], patterns: [], unit: '', label: `Hold ${i} Position mm` });
  }
  for (let i = 1; i <= 10; i++) {
    out.push({ ref: { group: 'FILL', stage: i, field: 'SPEED' }, cols: [`Inj${i}_SPD`], patterns: [], unit: '', label: `Fill ${i} Speed %` });
    out.push({ ref: { group: 'FILL', stage: i, field: 'SPEED_MODE' }, cols: [], patterns: [`stage ${i} speed mode`], unit: '', label: `Fill ${i} speed mode` });
    out.push({ ref: { group: 'FILL', stage: i, field: 'PRESSURE' }, cols: [`Inj${i}_PRES`], patterns: [], unit: '', label: `Fill ${i} Pressure MPa` });
    out.push({ ref: { group: 'FILL', stage: i, field: 'PRESSURE_MODE' }, cols: [], patterns: [`stage ${i} pressure mode`], unit: '', label: `Fill ${i} pressure mode` });
    out.push({ ref: { group: 'FILL', stage: i, field: 'POSITION' }, cols: [`Inj${i}_ENDPOS`], patterns: [], unit: '', label: `Fill ${i} Position mm` });
  }
  return out;
}

const DYN_FIELD: Record<string, string> = { PRES: 'PRESSURE', SPD: 'SPEED', ENDPOS: 'POSITION', TIME: 'TIME' };

function dynParams(
  d: NonNullable<SocLayoutBlock['dyn']>,
): Array<{ ref: SocStageRef; cols: string[]; patterns: string[]; unit: string; label: string }> {
  const group = d.pre.toUpperCase();
  const out: Array<{ ref: SocStageRef; cols: string[]; patterns: string[]; unit: string; label: string }> = [];
  for (let i = 1; i <= d.max; i++) {
    for (const r of d.rows) {
      out.push({
        ref: { group, stage: i, field: DYN_FIELD[r[1]] ?? r[1] },
        cols: [`${d.pre}${i}_${r[1]}`],
        patterns: [],
        unit: r[2] ?? '',
        label: `${d.pre} stage ${i} ${r[0]}`,
      });
    }
  }
  return out;
}

/** The fill-time box of a Meiki table (one box, under the last fill stage). */
export const meikiFillTimeId = (prefix: string): string => `${prefix}.FILL_TIME`;

/** ID prefix of a press: the prefix its boxes' IDs share. */
function prefixOf(pages: readonly SocLayoutPage[]): string {
  for (const p of pages)
    for (const b of p.blocks)
      for (const c of (b.rows ?? []).flat()) {
        const m = typeof c === 'string' ? /^@([A-Z0-9]+)\./.exec(c) : null;
        if (m) return m[1];
      }
  return '';
}

/** Stage-table ID prefix of a block: the JSON's `id`, else press prefix + page section. */
export function stageTablePrefix(b: SocLayoutBlock, prefix: string): string {
  const own = b.dyn?.id ?? b.id;
  if (own) return own;
  return `${prefix}.INJ`;
}

/** Build the registry of one set of pages (a press's template or the sheet). */
export function buildRegistry(
  pages: readonly SocLayoutPage[],
  opts: { press?: string; dictionary?: Record<string, string>; ns?: SocParamNs } = {},
): SocParamRegistry {
  const press = opts.press ?? '';
  const prefix = prefixOf(pages);
  const ns: SocParamNs = opts.ns ?? (prefix === 'SH' ? 'sheet' : 'machine');
  const dict = opts.dictionary ?? {};
  const params: SocParam[] = [];
  const stages = new Map<string, SocStageTable>();
  pages.forEach((p, pi) => {
    const pageId = pageIdOf(p);
    const pageTitle = (p.title ?? p.tab).replace(/\n/g, ' ');
    p.blocks.forEach((b, bi) => {
      if (b.ms) return;
      if (b.meiki) {
        const idp = stageTablePrefix(b, prefix);
        stages.set(`${pi}:${bi}`, {
          page: pi,
          block: bi,
          kind: 'meiki',
          idPrefix: idp,
          groups: [
            { group: 'HOLD', max: 5, min: 1, countCols: ['SPD', 'PRES', 'TIME'] },
            { group: 'FILL', max: 10, min: 1, countCols: ['SPD', 'PRES', 'ENDPOS'] },
          ],
        });
        for (const s of meikiParams()) {
          const id = stageId(idp, s.ref.group, s.ref.stage, s.ref.field);
          params.push({ id, ns, press, page: pi, pageId, pageTitle, block: bi, blockTitle: b.t ?? '', row: -1, col: -1, label: dict[id] ?? s.label, unit: s.unit, cols: s.cols, patterns: s.patterns, stage: s.ref });
        }
        const ft = meikiFillTimeId(idp);
        params.push({ id: ft, ns, press, page: pi, pageId, pageTitle, block: bi, blockTitle: b.t ?? '', row: -1, col: -1, label: dict[ft] ?? 'Fill time s', unit: 's', cols: [], patterns: ['fill time'], stage: { group: 'FILL', stage: 0, field: 'FILL_TIME' } });
        return;
      }
      if (b.dyn) {
        const idp = stageTablePrefix(b, prefix);
        const g = b.dyn.pre.toUpperCase();
        stages.set(`${pi}:${bi}`, {
          page: pi,
          block: bi,
          kind: 'dyn',
          idPrefix: idp,
          groups: [{ group: g, max: b.dyn.max, min: b.dyn.min || 3, countId: b.dyn.countId, countCols: b.dyn.rows.map((r) => r[1]) }],
        });
        for (const s of dynParams(b.dyn)) {
          const id = stageId(idp, s.ref.group, s.ref.stage, s.ref.field);
          params.push({ id, ns, press, page: pi, pageId, pageTitle, block: bi, blockTitle: b.t ?? '', row: -1, col: -1, label: dict[id] ?? s.label, unit: s.unit, cols: s.cols, patterns: s.patterns, stage: s.ref });
        }
        return;
      }
      (b.rows ?? []).forEach((row, ri) =>
        row.forEach((raw, ci) => {
          if (typeof raw !== 'string') return;
          const c = parseCell(raw);
          if (!c) return;
          // a box without an ID has none: the template check reports it
          const id = c.id || `${prefix || 'X'}.NOID.P${pi}B${bi}R${ri}C${ci}`;
          params.push({ id, ns, press, page: pi, pageId, pageTitle, block: bi, blockTitle: b.t ?? '', row: ri, col: ci, label: dict[id] ?? id, unit: c.unit, cols: c.cols, patterns: c.patterns });
        }),
      );
    });
  });
  const byId = new Map<string, SocParam>();
  const byCol = new Map<string, string[]>();
  for (const p of params) {
    byId.set(p.id, p);
    for (const c of p.cols) {
      const l = byCol.get(c) ?? [];
      l.push(p.id);
      byCol.set(c, l);
    }
  }
  return { press, prefix, ns, params, byId, byCol, stages };
}

/**
 * Registry of a press: its own screens, else the setting sheet. Built from the
 * template each time (no cache): the calibration tools change the template in
 * place, and a stale registry would route values to boxes that moved.
 */
export function registryFor(layouts: SocLayouts, press: string): SocParamRegistry {
  const layout = layouts.layouts[press];
  const own = !!layout && layout.pages.length > 0;
  return buildRegistry(own ? layout.pages : [layouts.sheet], {
    press,
    dictionary: (layouts as { params?: Record<string, string> }).params,
    ns: own ? 'machine' : 'sheet',
  });
}

/** Registry of a bare list of pages (tests and callers without a press). */
export function registryOfPages(pages: readonly SocLayoutPage[], dictionary?: Record<string, string>): SocParamRegistry {
  return buildRegistry(pages, { dictionary });
}

/**
 * Physical column of a stage inside its group: the screens draw the highest
 * stage on the left and stage 1 on the right (Meiki fill and hold, LS Mtron
 * inject and hold — HMI photos). Returns 0-based position from the left.
 */
export function stageColumn(count: number, stage: number): number {
  return count - stage;
}

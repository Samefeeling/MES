// SOC HMI model — the press's own screens drawn from the template and the
// routed values, by box ID. The structure (pages, blocks, rows, columns,
// spans, stage order) comes from the template only; values never move a box,
// never remove one, never add one. A box shows the value routed to its ID
// (routing.ts); different values for one box are a conflict shown in that
// box. Stage tables: one ID per process stage; the physical column is
// computed from the stage count (stage 1 on the right, as on the presses).
import type { SocBlock, SocCell, SocLayoutBlock, SocLayoutPage, SocLayouts, SocView } from '../soc-layout';
import { unitOf, unitsInHeads } from '../soc-layout';
import { type SocParamRegistry, meikiFillTimeId, parseCell, registryOfPages, stageColumn, stageId, stageTablePrefix } from './parameter-registry';
import { type SocBoxValue, type SocRouted, boxValue, routeView } from './routing';

type ValueCell = Extract<SocCell, { kind: 'value' }>;

const okU = (x: string | undefined): string => (x && !/no unit|^\(|unclear|\?/i.test(x) ? x : '');

/** Per box ID: the value shown (one layer, or the latest view of several). */
export type SocBoxMap = Map<string, SocBoxValue & { from?: string }>;

/** The boxes of one routed view. */
export function boxesOf(routed: SocRouted): SocBoxMap {
  const out: SocBoxMap = new Map();
  for (const [id, ev] of routed.machine) {
    const b = boxValue(ev);
    if (b) out.set(id, b);
  }
  return out;
}

/** Edit key of an empty box: its first column, else the dictionary label with the box ID. */
export function emptyKey(reg: SocParamRegistry, id: string, section: string, dictionary?: Record<string, string>): string {
  const p = reg.byId.get(id);
  if (!p) return '';
  if (p.cols.length) return p.cols[0];
  const label = dictionary?.[id] ?? (p.label && p.label !== id ? p.label : section);
  return `ms:${label} @${id}`;
}

function valueCell(reg: SocParamRegistry, boxes: SocBoxMap, view: SocView, id: string, lu: string, section: string, dictionary?: Record<string, string>): ValueCell {
  const p = reg.byId.get(id);
  const b = boxes.get(id);
  if (!b) {
    const key = emptyKey(reg, id, section, dictionary);
    const col = p?.cols[0];
    return { kind: 'value', key, value: '', unit: lu, id, ...(col && view.flags?.[col] ? { flag: view.flags[col] } : {}) };
  }
  const top = b.evidence[0];
  let value = b.value;
  // a radio box read as "selected": the box shows the option's name
  if (top.via !== 'column' && /^(selected|ticked|checked)$/i.test(value)) value = top.key.slice(3).replace(/\s@\S+$/, '').split(' > ').pop()!.replace(/^Charge /, '');
  const unit = top.via === 'column' ? lu || unitOf(view, top.key) : okU(b.unit) || lu;
  const cell: ValueCell = { kind: 'value', key: b.key, value, unit, id };
  if (b.note) cell.note = b.note;
  if (b.also.length) cell.also = b.also;
  if (b.flag) cell.flag = b.flag;
  if (b.conflict) cell.conflict = b.evidence.map((e) => `${e.value} (${e.via === 'column' ? e.key : e.key.slice(3)})`);
  if (b.from) cell.from = b.from;
  return cell;
}

const sectionOf = (p: SocLayoutPage): string => (p.title ?? p.tab).replace(/\n/g, ' ').replace(/^[\d\s)[\].]+|[[\]]/g, '').trim();

const num = (b: SocBoxValue | undefined): number => {
  const n = b ? parseInt(b.value, 10) : NaN;
  return Number.isNaN(n) ? 0 : n;
};

/** Stage count of one group: the count box on the screen, the highest stage holding a value, at least `min`. */
function stageCount(reg: SocParamRegistry, boxes: SocBoxMap, prefix: string, group: string, max: number, min: number, countId?: string): number {
  let n = 0;
  for (const p of reg.params) if (p.stage && p.stage.group === group && p.stage.stage > 0 && p.id.startsWith(prefix + '.') && boxes.has(p.id)) n = Math.max(n, p.stage.stage);
  const set = countId ? Math.min(num(boxes.get(countId)), max) : 0;
  return Math.max(n, set, min);
}

function meikiCells(reg: SocParamRegistry, boxes: SocBoxMap, view: SocView, b: SocLayoutBlock, prefix: string, section: string, dict?: Record<string, string>): SocCell[][] {
  const idp = stageTablePrefix(b, prefix);
  const cnt = b.count ?? {};
  const nh = stageCount(reg, boxes, idp, 'HOLD', 5, 1, cnt.HOLD);
  const nf = stageCount(reg, boxes, idp, 'FILL', 10, 1, cnt.FILL);
  const H = Array.from({ length: nh }, (_, j) => nh - j); // left to right: highest stage first
  const F = Array.from({ length: nf }, (_, j) => nf - j);
  const v = (g: string, i: number, f: string): SocCell => valueCell(reg, boxes, view, stageId(idp, g, i, f), '', section, dict);
  const head: SocCell[] = [{ kind: 'empty' }, ...H.map((i): SocCell => ({ kind: 'head', text: `Hold ${i}` })), ...F.map((i): SocCell => ({ kind: 'head', text: String(i) }))];
  const row = (label: string, hf: string, ff: string | null): SocCell[] => [
    { kind: 'label', text: label },
    ...H.map((i) => v('HOLD', i, hf)),
    ...F.map((i, j) => (ff ? v('FILL', i, ff) : j === 0 ? valueCell(reg, boxes, view, meikiFillTimeId(idp), 's', section, dict) : ({ kind: 'empty' } as SocCell))),
  ];
  return [
    head,
    row('Speed %', 'SPEED', 'SPEED'),
    row('  mode', 'SPEED_MODE', 'SPEED_MODE'),
    row('Time s', 'TIME', null),
    row('Pressure MPa', 'PRESSURE', 'PRESSURE'),
    row('  mode', 'PRESSURE_MODE', 'PRESSURE_MODE'),
    row('Position mm', 'POSITION', 'POSITION'),
  ];
}

const DYN_FIELD: Record<string, string> = { PRES: 'PRESSURE', SPD: 'SPEED', ENDPOS: 'POSITION', TIME: 'TIME' };

function dynCells(reg: SocParamRegistry, boxes: SocBoxMap, view: SocView, b: SocLayoutBlock, prefix: string, section: string, dict?: Record<string, string>): SocCell[][] {
  const d = b.dyn!;
  const idp = stageTablePrefix(b, prefix);
  const g = d.pre.toUpperCase();
  const n = stageCount(reg, boxes, idp, g, d.max, d.min || 3, d.countId);
  const idx = Array.from({ length: n }, (_, j) => n - j);
  const head: SocCell[] = [{ kind: 'empty' }, ...idx.map((i, j): SocCell => ({ kind: 'head', text: j === 0 && d.endLabel ? d.endLabel : String(i) }))];
  return [head, ...d.rows.map((r): SocCell[] => [{ kind: 'label', text: r[0] }, ...idx.map((i) => valueCell(reg, boxes, view, stageId(idp, g, i, DYN_FIELD[r[1]] ?? r[1]), r[2] ?? '', section, dict))])];
}

/**
 * The press's screens as rows of cells, from the template and the boxes.
 * `boxes` defaults to the view's own routed values (one layer).
 */
export function renderMachinePages(
  pages: readonly SocLayoutPage[],
  view: SocView,
  opts: { registry?: SocParamRegistry; boxes?: SocBoxMap; layouts?: SocLayouts | null } = {},
): SocBlock[][] {
  const dict = (opts.layouts as { params?: Record<string, string> } | null | undefined)?.params;
  const reg = opts.registry ?? registryOfPages(pages, dict);
  const boxes = opts.boxes ?? boxesOf(routeView(reg, view, opts.layouts));
  return pages.map((p, pi) => {
    const section = sectionOf(p);
    const out: SocBlock[] = [];
    p.blocks.forEach((b, bi) => {
      if (b.ms) return; // old catch-all list: its values go to the review queue, never on a screen
      let rows: SocCell[][];
      if (b.meiki) rows = meikiCells(reg, boxes, view, b, reg.prefix, section, dict);
      else if (b.dyn) rows = dynCells(reg, boxes, view, b, reg.prefix, section, dict);
      else
        rows = (b.rows ?? []).map((row, ri) =>
          row.map((raw, ci): SocCell => {
            if (raw === null || raw === undefined || raw === '') return { kind: 'empty' };
            if (raw === '<') return { kind: 'span' };
            if (raw[0] === '#') return { kind: 'head', text: raw.slice(1) };
            const c = parseCell(raw);
            if (!c) return { kind: 'label', text: raw };
            const id = c.id || `${reg.prefix || 'X'}.NOID.P${pi}B${bi}R${ri}C${ci}`;
            return valueCell(reg, boxes, view, id, c.unit, section, dict);
          }),
        );
      if (b.optional && !rows.some((row) => row.some((c) => c.kind === 'value' && c.value !== ''))) return;
      out.push(unitsInHeads({ title: b.t ?? '', span: b.span ?? 12, rows, ...(b.rows && !b.meiki && !b.dyn ? { bi } : {}) }));
    });
    return out;
  });
}

/** Every value cell drawn, with its page index (for audits and tests). */
export function valueCells(shown: SocBlock[][]): Array<{ page: number; block: number; row: number; col: number; cell: ValueCell }> {
  const out: Array<{ page: number; block: number; row: number; col: number; cell: ValueCell }> = [];
  shown.forEach((bl, page) =>
    bl.forEach((b, block) =>
      b.rows.forEach((r, row) =>
        r.forEach((c, col) => {
          if (c.kind === 'value') out.push({ page, block, row, col, cell: c });
        }),
      ),
    ),
  );
  return out;
}

export { stageColumn };

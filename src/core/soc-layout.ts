// SOC press screens — the layouts file (PMDSOC/Export/layouts.json, written
// from the SOC skill's assets/hmi_layouts.json) turned into rows of cells
// for one standard or record. Same rules as the local lookup page:
//   "=Col|unit"      a column value (alternatives "=A,=B,~rx")
//   "~regex|unit"    a machine-specific value whose "Screen > Label" matches
//   "#Header"        a header cell; plain text is a label
// Blocks: rows, ms (every screen value matching a regex not shown yet),
// meiki (Meiki hold + fill table), dyn (stage table ending in "End").
import type { SocDeviceKey, SocEquip, SocFlags, SocMs, SocValue } from './soc';
import { HOT_RUNNER_MIN_ZONES, msKey, normMsValue } from './soc';
import { renderMachinePages } from './soc/hmi-model';
import { registryFor, registryOfPages } from './soc/parameter-registry';
import { routeView, sameValue } from './soc/routing';
import { carryOverById } from './soc/value-resolution';

export interface SocLayoutBlock {
  t?: string;
  span?: number;
  rows?: string[][];
  ms?: string;
  meiki?: number;
  dyn?: {
    pre: string;
    max: number;
    min?: number;
    endLabel?: string;
    rows: Array<[string, string, string?]>;
    /** ID prefix of the stage boxes ("T13" → T13.INJ.STAGE01.PRESSURE). */
    id?: string;
    /** Box whose value is the stage count set on the press ("Inject Stages"). */
    countId?: string;
  };
  /** Meiki table: ID prefix of its stage boxes ("T55.INJ" → T55.INJ.FILL.STAGE01.SPEED). */
  id?: string;
  /** Meiki table: boxes holding the segment counts set on the press, per group. */
  count?: Record<string, string>;
  /** Drawn only when one of its boxes holds a value (boxes that only some
   *  dies' sheets have, e.g. a 5th-7th injection stage). */
  optional?: boolean;
}
export interface SocLayoutPage {
  tab: string;
  title?: string;
  blocks: SocLayoutBlock[];
  /** Old catch-all list ("More on this screen"); no longer drawn. */
  more?: string;
  aux?: string;
}
/** Version of a press's HMI template (a software update / page change = a new version). */
export interface SocTemplateInfo {
  version: string;
  /** Date the version applies from (yyyy-mm-dd). */
  effective?: string;
  /** What the template was drawn from and how far it was checked. */
  status: string;
  /** Checked box by box against an independently labelled reference photo. */
  verified: boolean;
  /** Screen size in pixels; null until measured on the press. */
  screenResolution?: { width: number; height: number } | null;
  /** Reference photos (PMDSOC/Photos paths) the template was drawn from. */
  referencePhotos?: string[];
  model?: string;
}

export interface SocLayout {
  theme: string;
  brand: string;
  pages: SocLayoutPage[];
  assumed?: boolean;
  retired?: boolean;
  template?: SocTemplateInfo;
}
export interface SocLayouts {
  layouts: Record<string, SocLayout>;
  sheet: SocLayoutPage;
  aux?: Record<string, string>;
  /** Press name and the labels of its own page buttons (from the HMI photos). */
  /** `derived` = columns worked out from boxes on the screens (320T VP_Pos, Suckback): not listed under Other. */
  machines?: Record<string, { name?: string; nav?: string[]; derived?: Record<string, string> }>;
  /** Parameter dictionary: permanent box ID → display label (never an identity). */
  params?: Record<string, string>;
  /** Presses with a robot cell; `from` = the robot page shows from that date. */
  robot?: Record<string, { panel?: string; from?: string; brand?: string } | string>;
  /** Screen values that are notes, not settings: shown with the special instructions, by category. */
  record_notes?: Record<string, string>;
  si_categories?: string[];
  /** Hot-runner modules always drawn (more when a standard has more zones). */
  hr_slots?: number;
  /** Press → page tabs re-drawn from HMI photos in the MES copy (a record of what was checked against photos, and when). */
  calibrated?: Record<string, string[]>;
}

/**
 * The MES's own copy of the screens is the one in use: every fix made from
 * HMI photos lives there. An exported layouts.json (office PC, lookup page)
 * only adds presses the MES does not know yet, so an older export can never
 * put screen values back under "Other".
 */
export function withBundled(exported: SocLayouts, own: SocLayouts): SocLayouts {
  return { ...exported, ...own, layouts: { ...exported.layouts, ...own.layouts } };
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
  /** `<` in a layout: the cell to the left spans this column too (one box
   *  over several stages on the HMI, e.g. Batt2 closing pressure). */
  | { kind: 'span' }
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
      /** Edit keys (`ms:<label>` or a column) holding the same value as the
       *  cell: shown here, and kept equal to it when the cell is edited. */
      also?: string[];
      /** The box's fixed ID (parameter dictionary), when the layout gives one. */
      id?: string;
      /** Different values stored for this one box (a conflict, shown in the
       *  box, in the review queue): "value (where)" per candidate. */
      conflict?: string[];
      /** Not on the shown setting: the earlier setting the value came from. */
      from?: string;
    };

/**
 * Fixed box IDs (the SOC parameter dictionary, user 2026-12-11): a layout cell
 * may start with "@ID " ("@B1.FUNC.EJECT_B_CIRCUIT ~Eject B Circuit"); a screen
 * value read for that box ends its label with " @ID" and lands in exactly that
 * box. Labels without an ID (older records, paper sheets) still go by pattern.
 */
const CELL_ID = /^@([A-Z0-9][A-Z0-9._-]*)\s+/;
const KEY_ID = /\s@([A-Z0-9][A-Z0-9._-]*)$/;
export function cellId(c: string): { id: string; body: string } {
  const m = CELL_ID.exec(c);
  return m ? { id: m[1], body: c.slice(m[0].length) } : { id: '', body: c };
}
/** The box ID a screen-value label carries ('' when none). */
export function idOfKey(k: string): string {
  return KEY_ID.exec(k)?.[1] ?? '';
}

/** The screen values (ms labels) a cell shows. */
export function msKeysOf(c: SocCell): string[] {
  if (c.kind !== 'value') return [];
  return [c.key, ...(c.also ?? [])].filter((k) => k.startsWith('ms:')).map((k) => k.slice(3));
}

export interface SocBlock {
  title: string;
  span: number;
  rows: SocCell[][];
  /** Drawn as a device beside the press instead of a screen table. */
  dev?: SocDevice;
  /** A plain list (values no screen shows), not drawn in the screen's colours. */
  plain?: boolean;
  /** Index of the layout block it was drawn from (fixed rows only): row r, cell c = layout rows[r][c]. */
  bi?: number;
}

/** Controllers beside the press, each with a page after the press screens. */
export type SocDevice = SocDeviceKey;

const UNITS = /^(s|mm|%|kgf|k|mm\/s|°C|bar|t|kN|min|MPa|rpm)$/;
const okU = (x: string | undefined): string => (x && !/no unit|^\(|unclear|\?/i.test(x) ? x : '');

/** The unit a standard column is shown in (its own unit, else the press / speed unit). */
export function unitOf(view: SocView, col: string): string {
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

const MONITOR = /^(\[[^\]]*\] *)?Monitor/i;

/**
 * A core-pull profile value under whatever name the reader gave it, as the
 * one name the screens look for: "Core profile > Core 1-In stage 2 Pres",
 * "… Core 1-In Stages". Reads "Core 1 - In Pres 2", "Core1-In stage 2 Pres",
 * "Core 1 In > Vel (stage 3)", "Core 2 - Out To Time 1" alike. A label with
 * no stage number is a Core settings value (Pres, Velo, Act Time …), not a
 * profile value; one numbered only "#2" is a repeated label, not a stage.
 */
export function coreProfileAlias(key: string): string | null {
  const s = key
    .replace(/ > /g, ' ')
    .replace(/[_\-–:()[\]/.,]/g, ' ')
    .replace(/#\s*\d+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const m = s.match(/\bcore\s*(\d)\s+(in|out)\b(.*)$/i);
  if (!m) return null;
  const rest = ` ${m[3]} `;
  if (/\b(mode|use|coincide|pos|position|delay|act|actual|actvalues|screw|shake|priority|settings?|profile)\b/i.test(rest)) return null;
  const dir = m[2].toLowerCase() === 'in' ? 'In' : 'Out';
  const base = `Core profile > Core ${m[1]}-${dir}`;
  const st = rest.match(/\b(?:stage|step|stg)\s*(\d)\b/i) ?? rest.match(/\b(\d)\b/);
  if (!st) return /\bstages?\b/i.test(rest) ? `${base} Stages` : null;
  const f = /\bpres(s|sure)?\b/i.test(rest)
    ? 'Pres'
    : /\b(vel|velo|velocity|speed|spd)\b/i.test(rest)
      ? 'Vel'
      : /\b(count|cnt)\b/i.test(rest)
        ? 'To Count'
        : /\b(time|timer|s)\b/i.test(rest)
          ? 'To Time'
          : '';
  return f ? `${base} stage ${st[1]} ${f}` : null;
}

/** A value a sheet holds twice in one box ("200/200", "60//60", "90 | 90"): the value once. */
export function onceOf(a: string): string {
  const m = /^\s*([^/|]+?)\s*(?:\/\/?|\|)\s*([^/|]+?)\s*$/.exec(a);
  return m && m[1] === m[2] ? m[1] : a;
}

/**
 * A readable screen label a `~pattern` box accepts, so an empty box can be
 * typed into and the value lands in that same box next time (user
 * 2026-12-11: every box of a press template is writable). Takes the first
 * alternative, keeps optional letters ("2nd ?Cnt" -> "2nd Cnt", "D(e)?l(a)?y"
 * -> "Delay"), drops `\w*` / `.*`. A pattern without a section gets the
 * page's (`section > label`). Null when no label fits the pattern.
 */
export function boxLabel(rx: string, section = ''): string | null {
  let i = 0;
  const seq = (): string => {
    let out = '';
    while (i < rx.length && rx[i] !== '|' && rx[i] !== ')') {
      let tok: string;
      const c = rx[i];
      if (c === '(') {
        i++;
        if (rx.startsWith('?:', i)) i += 2;
        tok = seq();
        while (i < rx.length && rx[i] === '|') {
          i++;
          seq();
        }
        i++; // ')'
      } else if (c === '[') {
        const end = rx.indexOf(']', i + 1);
        const body = rx.slice(i + 1, end < 0 ? rx.length : end);
        tok = body[0] === '^' ? 'x' : body[0] === '\\' ? body[1] ?? '' : body[0] ?? '';
        i = end < 0 ? rx.length : end + 1;
      } else if (c === '\\') {
        const e = rx[i + 1] ?? '';
        tok = e === 'd' ? '1' : e === 'w' ? 'a' : e === 's' ? ' ' : e === 'b' || e === 'B' ? '' : e;
        i += 2;
      } else if (c === '^' || c === '$') {
        tok = '';
        i++;
      } else if (c === '.') {
        tok = 'x';
        i++;
      } else {
        tok = c;
        i++;
      }
      const q = rx[i];
      if (q === '*') {
        tok = '';
        i++;
      } else if (q === '?' || q === '+') i++;
      else if (q === '{') {
        const m = /^\{(\d+)(,\d*)?\}/.exec(rx.slice(i));
        if (m) {
          tok = tok.repeat(Number(m[1]));
          i += m[0].length;
        }
      }
      if (rx[i] === '?') i++; // lazy
      out += tok;
    }
    return out;
  };
  const label = seq().replace(/\s+/g, ' ').trim();
  let test: RegExp;
  try {
    test = new RegExp(rx, 'i');
  } catch {
    return null;
  }
  if (!label) return null;
  if (!label.includes(' > ') && section && rx[0] !== '^') {
    const withSec = `${section} > ${label}`;
    if (test.test(withSec)) return withSec;
  }
  return test.test(label) ? label : null;
}

class Resolver {
  constructor(
    readonly view: SocView,
    readonly used = new Set<string>(),
  ) {}

  private aliases: Map<string, string> | null = null;

  /** Section of the page being drawn: names a typed-in value of an empty box. */
  section = '';
  /** Readings a box knows by name but that hold a different value than the
   *  box shows: a conflict, left under "Other", never in a catch-all list. */
  readonly conflicts = new Set<string>();

  /** Other names a screen value goes by (see coreProfileAlias). */
  private alias(k: string): string | undefined {
    if (!this.aliases) {
      this.aliases = new Map();
      for (const key of Object.keys(this.view.ms)) {
        const a = coreProfileAlias(key);
        if (a && a !== key) this.aliases.set(key, a);
      }
    }
    return this.aliases.get(k);
  }

  ms(rxs: string, claim = true): { key: string; v: string; u: string; note: string } | null {
    let rx: RegExp;
    try {
      rx = new RegExp(rxs, 'i');
    } catch {
      return null;
    }
    // one reading, one box: a value another box already shows is not taken
    // again (a pattern that fits stage 1 and stage 2 gives each box its own);
    // the name as read first, then the name the screens know it by
    for (const pass of [0, 1]) {
      for (const k of Object.keys(this.view.ms)) {
        // a value read for a box by its ID belongs to that box only
        if (MONITOR.test(k) || this.used.has(k) || KEY_ID.test(k)) continue;
        const name = pass === 0 ? k : this.alias(k);
        if (!name || !rx.test(name)) continue;
        const a = normMsValue(this.view.ms[k]);
        if (claim) this.used.add(k);
        return { key: k, v: a[0] ?? '', u: a[1] ?? '', note: a[2] ?? '' };
      }
    }
    return null;
  }

  /** The same value also read under its screen name (a `~` alternative of
   *  the cell): shown once, in the cell. A different value stays listed. */
  /** The screen value read for box `id` (label ending " @id"), not shown yet. */
  byId(id: string): string | null {
    if (!id) return null;
    for (const k of Object.keys(this.view.ms)) if (!this.used.has(k) && idOfKey(k) === id) return k;
    return null;
  }

  private sameOnScreen(parts: string[], v: string, id = ''): string[] {
    const out: string[] = [];
    const ik = this.byId(id);
    if (ik) {
      const a = onceOf(normMsValue(this.view.ms[ik])[0] ?? '');
      if (a === v || (a !== '' && Number(a) === Number(v))) {
        this.used.add(ik);
        out.push('ms:' + ik);
      } else if (a !== '') this.conflicts.add(ik);
    }
    for (const raw of parts) {
      const t = raw.trim();
      if (t[0] !== '~') continue;
      let rx: RegExp;
      try {
        rx = new RegExp(t.slice(1), 'i');
      } catch {
        continue;
      }
      for (const k of Object.keys(this.view.ms)) {
        if (MONITOR.test(k) || this.used.has(k) || KEY_ID.test(k) || !(rx.test(k) || rx.test(this.alias(k) ?? '\0'))) continue;
        const a = onceOf(normMsValue(this.view.ms[k])[0] ?? '');
        if (a === v || (a !== '' && Number(a) === Number(v))) {
          this.used.add(k);
          out.push('ms:' + k);
        } else if (a !== '') this.conflicts.add(k);
      }
    }
    return out;
  }

  peekMs(rxs: string): boolean {
    let rx: RegExp;
    try {
      rx = new RegExp(rxs, 'i');
    } catch {
      return false;
    }
    return Object.keys(this.view.ms).some((k) => !MONITOR.test(k) && rx.test(k));
  }

  cell(raw: string): SocCell {
    if (raw === null || raw === undefined || raw === '') return { kind: 'empty' };
    const { id, body: c } = cellId(raw);
    const v = this.cellBody(c, id);
    return id && v.kind === 'value' ? { ...v, id } : v;
  }

  private cellBody(c: string, id: string): SocCell {
    if (c === '<') return { kind: 'span' };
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
    const parts = (src[0] === '~' ? [src] : src.split(',')).map((x) => x.trim()).filter(Boolean);
    // a reading that names this box by its ID wins over any column or name
    const ik0 = this.byId(id);
    if (ik0) {
      this.used.add(ik0);
      const a = normMsValue(this.view.ms[ik0]);
      const also: string[] = [];
      const conflict: string[] = [];
      for (const t of parts) {
        if (t[0] === '~') continue;
        const col = t.replace(/^=/, '');
        const cv = this.view.values[col];
        if (cv === undefined || cv === '') continue;
        this.used.add('f:' + col);
        if (sameValue(fmt(cv), a[0] ?? '')) also.push(col);
        else conflict.push(`${fmt(cv)} (${col})`);
      }
      return {
        kind: 'value',
        key: msKey(ik0),
        value: onceOf(a[0] ?? ''),
        unit: okU(a[1]) || lu,
        note: a[2] || undefined,
        ...(also.length || conflict.length ? { also: [...also, ...conflict.map((c) => c.replace(/^.* \((.*)\)$/, '$1'))] } : {}),
        ...(conflict.length ? { conflict: [`${a[0]} (${ik0})`, ...conflict] } : {}),
      };
    }
    // the record's own columns first, then its screen readings (as the lookup page)
    for (const t of parts) {
      if (t[0] === '~') continue;
      const col = t.replace(/^=/, '');
      if (!firstCol) firstCol = col;
      const v = this.view.values[col];
      if (v !== undefined && v !== '') {
        this.used.add('f:' + col);
        const also = this.sameOnScreen(parts, fmt(v), id);
        // another column of this box with the same value (one box copied
        // into several columns of a sheet): shown once, here
        for (const o of parts) {
          const oc = o.replace(/^=/, '');
          if (o[0] === '~' || oc === col) continue;
          const ov = this.view.values[oc];
          if (ov !== undefined && ov !== '' && fmt(ov) === fmt(v)) also.push(oc);
        }
        return { kind: 'value', key: col, value: fmt(v), unit: lu || unitOf(this.view, col), flag: this.view.flags?.[col], ...(also.length ? { also } : {}) };
      }
    }
    // the value read for this box by its ID
    const ik = this.byId(id);
    if (ik) {
      this.used.add(ik);
      const a = normMsValue(this.view.ms[ik]);
      const also = (a[0] ?? '') === '' ? [] : this.sameOnScreen(parts, onceOf(a[0] ?? ''));
      return { kind: 'value', key: msKey(ik), value: a[0] ?? '', unit: okU(a[1]) || lu, note: a[2] || undefined, ...(also.length ? { also } : {}) };
    }
    for (const t of parts) {
      if (t[0] !== '~') continue;
      const r = this.ms(t.slice(1));
      if (r) {
        let value = r.v;
        if (/^(selected|ticked|checked)$/i.test(value)) value = r.key.split(' > ').pop()!.replace(/^Charge /, '');
        // the same value read twice under names this box knows: shown once, here
        const also = r.v === '' ? [] : this.sameOnScreen([t], r.v);
        return { kind: 'value', key: msKey(r.key), value, unit: okU(r.u) || lu, note: r.note || undefined, ...(also.length ? { also } : {}) };
      }
    }
    // an empty box: its column, else a screen label its pattern takes, so it can be typed into
    let typed = firstCol ? '' : parts.filter((t) => t[0] === '~').map((t) => boxLabel(t.slice(1), this.section)).find((x) => !!x) ?? '';
    // a box with an ID takes a typed value under its ID, so it lands back in this box
    if (!firstCol && id) typed = `${typed || this.section} @${id}`;
    return { kind: 'value', key: firstCol || (typed ? msKey(typed) : ''), value: '', unit: lu, flag: firstCol ? this.view.flags?.[firstCol] : undefined };
  }

  segN(pre: string, fields: string[], max: number, msrx: string): number {
    let n = 0;
    for (let i = 1; i <= max; i++) {
      if (fields.some((f) => this.view.values[`${pre}${i}_${f}`] !== undefined && this.view.values[`${pre}${i}_${f}`] !== '')) n = i;
    }
    const m = this.ms(msrx, false); // a count only: the box that shows it still takes it
    const k = m ? parseInt(m.v, 10) : NaN;
    return Math.max(n, Number.isNaN(k) ? 0 : Math.min(k, max));
  }

  meikiRows(): string[][] {
    // a stage whose mode box was read off the screen is drawn too (the press shows every stage box)
    const modeN = Math.max(0, ...Object.keys(this.view.ms).map((k) => Number(/stage (\d+) (speed|pressure) mode/i.exec(k)?.[1] ?? 0)));
    const nf = Math.max(this.segN('Inj', ['SPD', 'PRES', 'ENDPOS'], 10, 'Fill\\. Speed seg'), Math.min(modeN, 10), 1);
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
      ['Position mm'].concat(H.map((i) => `=Hold${i}_ENDPOS`), F.map((i) => `=Inj${i}_ENDPOS`)),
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
      if (MONITOR.test(k) || this.used.has(k) || this.conflicts.has(k) || !rx.test(k)) continue;
      rows.push([k.split(' > ').slice(1).join(' > ') || k, '~^' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$']);
    }
    return rows;
  }
}

/**
 * The press's screens, or the setting-sheet page when the press has none.
 * One template per press: every standard and record of the press is drawn on
 * the same screens (made from the press's HMI photos), whatever its source.
 */
export function pagesFor(layouts: SocLayouts, press: string): { layout: SocLayout | null; pages: SocLayoutPage[] } {
  const layout = layouts.layouts[press] ?? null;
  const pages = layout && layout.pages.length ? layout.pages : [layouts.sheet];
  return { layout, pages };
}

/**
 * One screen as rows of cells. Blocks are resolved in order; `ms` blocks pick
 * up the screen values of their topic the blocks before them did not show.
 * Every value read from a press photo has a box on that press's screens (user
 * 2026-12-10): there is no "More on this screen" list; a value no box names is
 * listed on the last "Other" page (unshownMs / unshownCols).
 */
const namesUnit = (t: string | undefined): boolean => !!t && t.split(/[\s()[\]]+/).some((w) => UNITS.test(w));

/**
 * As on the press: a unit written in the column head ("Pres. bar") or the
 * row label ("Vel %") is not repeated in the value cells below or beside it.
 */
export function unitsInHeads(b: SocBlock): SocBlock {
  const head: Array<string | undefined> = [];
  for (const row of b.rows) {
    if (row.some((c) => c.kind === 'head')) row.forEach((c, i) => (head[i] = c.kind === 'head' ? c.text : c.kind === 'empty' ? head[i] : undefined));
    const label = row.find((c) => c.kind === 'label');
    const rowSays = namesUnit(label?.kind === 'label' ? label.text : undefined);
    row.forEach((c, i) => {
      if (c.kind === 'value' && c.unit && (rowSays || namesUnit(head[i]))) c.unit = '';
    });
  }
  return b;
}

export function resolvePage(page: SocLayoutPage, view: SocView): SocBlock[] {
  return resolvePages([page], view)[0];
}

/**
 * All screens of a press. Every box is drawn from the template; a value is
 * routed by its box ID (then a standard column, then one curated legacy name)
 * before anything is drawn, so a value shows once, in its own box, and never
 * moves a box (src/core/soc/). Values no box takes go to the review queue,
 * never to a list on a screen.
 */
export function resolvePages(pages: readonly SocLayoutPage[], view: SocView, layouts?: SocLayouts | null): SocBlock[][] {
  return renderMachinePages(pages, view, { layouts, registry: layouts ? undefined : registryOfPages(pages) });
}

/** Screen values no box of the press's own screens takes (devices, notes, review queue). */
export function unshownMs(pages: readonly SocLayoutPage[], view: SocView): string[] {
  const r = routeView(registryOfPages(pages), view);
  return Object.keys(view.ms).filter((k) => !MONITOR.test(k) && r.disposition.get('ms:' + k)?.to !== 'machine');
}

export type SocNoteCat = 'Quality' | 'Setup' | 'Material' | 'Process';
export interface SocRecordNote {
  cat: SocNoteCat;
  text: string;
  key: string;
}

const rxOrNull = (s?: string): RegExp | null => {
  if (!s) return null;
  try {
    return new RegExp(s, 'i');
  } catch {
    return null;
  }
};

/**
 * Screen values left over that are notes, not machine settings (header notes,
 * packing, tool cooling, material…): grouped like the special instructions.
 * `drop` = metadata (dates, counters) that is not shown at all.
 */
export function recordNotes(layouts: SocLayouts, view: SocView, keys: readonly string[]): { notes: SocRecordNote[]; taken: Set<string> } {
  const rn = layouts.record_notes ?? {};
  const isNote = rxOrNull(rn.notes);
  const drop = rxOrNull(rn.drop);
  const cats = (['Quality', 'Material', 'Setup'] as SocNoteCat[]).map((c) => [c, rxOrNull(rn[c])] as const);
  const notes: SocRecordNote[] = [];
  const taken = new Set<string>();
  if (!isNote) return { notes, taken };
  for (const k of keys) {
    if (!isNote.test(k)) continue;
    taken.add(k);
    if (drop?.test(k)) continue;
    const cat = cats.find(([, r]) => r?.test(k))?.[0] ?? 'Process';
    const a = view.ms[k] ?? [''];
    const lab = k.replace(/^\[[^\]]*\] */, '').replace(/^(Notes?|Header) > /, '').replace(/ > /g, ' › ');
    notes.push({ cat, text: `${lab}: ${a[0] ?? ''}${a[1] ? ' ' + a[1] : ''}`, key: k });
  }
  return { notes, taken };
}

// ---- devices beside the press ------------------------------------------------

const ZONE_MS = (i: number): string => `~(DME|Hot runner|Dme Setting)[^>]*> *(DME |Zone |DME SETTING |channel |module )?${i}( Set| set ?point| SV)?$|°C`;
/** A set point (> 0) read off a DME hot-runner module. */
export function dmeSetPoint(view: SocView): boolean {
  return Object.entries(view.ms).some(([k, a]) => {
    if (MONITOR.test(k) || /eurotherm/i.test(k) || !/\b(DME|DSS|DSA|SSA)\b/i.test(k)) return false;
    const [v, , note] = normMsValue(a);
    return Number(v) > 0 && !/slash|struck|not used|mark|dash/i.test(note ?? '');
  });
}

/** Screen values read off a hot-runner (DME) controller. */
const DME_MS = '^(\\[[^\\]]*\\] *)?(?!.*eurotherm)(Hot runner|DME|Dme Setting)';
/** Device pages every press shows by default (the robot cell: presses with one, layouts.robot). */
const DEFAULT_DEVICES: readonly SocDevice[] = ['dme', 'gas', 'vg', 'heat'];
const ROBOT_ITEMS: Array<[string, string]> = [
  ['Setup Cell', 'Robot cell[^>]*> *(Robot cell[^>]* )?Setup Cell|Setup Cell|cell (no|number|program)'],
  ['Program', 'KUKA program|ABB program|RAPID|Robot[^>]*program'],
  ['Insert', 'Insert selected|Robot cell > Insert'],
  ['Sprue Cutter', 'Sprue Cutter'],
  ['Hot Gun', 'Hot Gun'],
  ['Hot Stamp', 'Hot Stamp'],
  ['Cooling Rack Time', 'Cooling Rack'],
  ['Mode', '(ABB|KUKA|Robot cell[^>]*>) *mode$'],
  ['Speed', '(ABB|KUKA|Robot cell[^>]*>) *speed$'],
];
/** Airmould: one module (MOD 1) — delay, then stage time / pressure. */
function gasRows(r: Resolver, pre: 'Gas_' | 'Gas2_', stages: number): SocCell[][] {
  const ix = Array.from({ length: stages }, (_, i) => i + 1);
  const mod = pre === 'Gas_' ? 'MOD1' : 'MOD2';
  return [
    [{ kind: 'label', text: 'Delay s' }, r.cell(`@${auxId('GAS', `${mod}.DELAY`)} =${pre}Delay|s`)],
    [{ kind: 'head', text: 'Stage' } as SocCell].concat(ix.map((i) => ({ kind: 'head', text: String(i) }) as SocCell)),
    [{ kind: 'label', text: 'Time s' } as SocCell].concat(ix.map((i) => r.cell(`@${auxId('GAS', `${mod}.STAGE${two(i)}.TIME`)} =${pre}T${i}|s`))),
    [{ kind: 'label', text: 'Pressure bar' } as SocCell].concat(ix.map((i) => r.cell(`@${auxId('GAS', `${mod}.STAGE${two(i)}.PRESSURE`)} =${pre}P${i}|bar`))),
  ];
}
const msCell = (key: string, value: string, unit: string): SocCell => ({ kind: 'value', key: 'ms:' + key, value, unit });

export interface SocAuxPage {
  aux: SocDevice;
  tab: string;
  blocks: SocBlock[];
  /** Screen values of the device that are not set up (alarm tolerances):
   *  shown nowhere. */
  hidden?: string[];
  /** Values read off the device that no box of its page takes: the review
   *  queue (template maintenance), never a list on the page. */
  left?: string[];
}

/** Device namespace: a device beside the press has its own box IDs ("AUX.VG.GATE01.DELAY"), never a press's. */
export function auxId(device: 'DME' | 'GAS' | 'VG' | 'HEAT' | 'ROBOT', box: string): string {
  return `AUX.${device}.${box}`;
}
const two = (n: number): string => String(n).padStart(2, '0');
const unEsc = (cell: string): string => cell.slice(2, -1).replace(/\\(.)/g, '$1');

/** Hot-runner alarm bands ("Channel 1 Tol +"): fixed on the controller, not set per die. */
const HR_FIXED = /\btol(erance)?\b|\btol\s*[+-]|alarm (band|limit)/i;

function has(view: SocView, col: string): boolean {
  const v = view.values[col];
  return v !== undefined && v !== null && v !== '' && v !== 0;
}

/** True when the robot page shows for this press on `today` (yyyy-mm-dd). */
/** Presses whose screens show the robot cell by default (switched off per die when a die does not use it). */
export const ROBOT_PRESSES: readonly string[] = ['Batt1', 'Batt2', '1300T', '1600T'];

export function robotOn(layouts: SocLayouts, press: string, today: string, view?: SocView): boolean {
  if (ROBOT_PRESSES.includes(press)) return true;
  const c = layouts.robot?.[press];
  if (!c || typeof c !== 'object') return false;
  if (!c.from || today >= c.from) return true;
  return !!view && Object.keys(view.ms).some((k) => /robot/i.test(k) && !/^Monitor/i.test(k));
}

/**
 * The device pages of a press: hot runner (always the same number of modules,
 * `hr_slots`, more only when the standard has more zones), gas, valve gates,
 * nozzle heaters and the robot cell. `equip` says which devices the die uses
 * on this press; a device with values on the standard shows too.
 */
export function auxPages(
  layouts: SocLayouts,
  press: string,
  view: SocView,
  opts: {
    equip?: SocEquip;
    today: string;
    /** Most hot-runner zones with a set point in any record of the die (any
     *  press): 1–3 means the "hot runner" is nozzle heaters. */
    dieZones?: number;
  },
): SocAuxPage[] {
  // the press's own boxes first: a value the press's template takes (by box
  // ID, column or its one legacy name) is never offered to a device
  const reg = registryFor(layouts, press);
  view = routeView(reg, view, layouts).device;
  // a press whose own screens have a hot-runner page (Batt2): no DME page by default
  const ownHr = reg.byCol.has('HR_Zone1');
  const r = new Resolver(view);
  const tab = (k: SocDevice, d: string): string => (layouts.aux?.[k] ?? d).replace(/\n/g, ' ');
  const out: SocAuxPage[] = [];
  const eq = opts.equip ?? {};
  // a device added by hand always shows; one removed by hand never does. Hot
  // runner, air mould, valve gates and nozzle heaters are on every press's
  // screens by default (empty until set), the robot cell on the presses that
  // have one (layouts.robot): a die that does not use one switches it off.
  const show = (d: SocDevice, auto: boolean): boolean => eq.on?.[d] === true || (eq.on?.[d] !== false && (auto || (DEFAULT_DEVICES.includes(d) && !(d === 'dme' && ownHr))));
  // hot runner
  let top = 0;
  for (let i = 1; i <= 12; i++) {
    if (has(view, `HR_Zone${i}`) || r.peekMs(ZONE_MS(i).slice(1).replace(/\|°C$/, ''))) top = i;
  }
  // One to three heated zones are nozzle heaters, not a hot runner: they go
  // on the nozzle-heater page below (same columns, so edits still land).
  const zonesHere = Array.from({ length: 12 }, (_, i) => i + 1).filter(
    (i) => has(view, `HR_Zone${i}`) && Number(view.values[`HR_Zone${i}`]) > 0,
  ).length;
  // ... unless a set point was read off the DME controller itself (a DME /
  // DSS / DSA / SSA module, not a slashed box or a Eurotherm): then it is
  // the hot runner, however few modules are switched on.
  const nozzleOnly =
    !dmeSetPoint(view) &&
    ((zonesHere > 0 && zonesHere < HOT_RUNNER_MIN_ZONES) ||
      (zonesHere === 0 && opts.dieZones !== undefined && opts.dieZones > 0 && opts.dieZones < HOT_RUNNER_MIN_ZONES));
  const nozzleZones = nozzleOnly ? Math.max(top, 1) : 0;
  if (nozzleOnly && eq.on?.dme === undefined && !ownHr) {
    // the die's few heated zones are its nozzle heaters (below); the hot-runner
    // page is still there by default, empty, for a DME the die may also use
    const n = layouts.hr_slots ?? 6;
    const rows: SocCell[][] = [];
    for (let i = 1; i <= n; i++) rows.push([{ kind: 'label', text: `Zone ${i}` }, { ...(msCell(`Hot runner (DME) > Zone ${i}`, '', '°C') as Extract<SocCell, { kind: 'value' }>), id: auxId('DME', `ZONE${two(i)}`) }]);
    out.push({ aux: 'dme', tab: tab('dme', 'HOT RUNNER (DME)'), blocks: [{ title: `Hot-runner controller (DME) · zones 1–${n}`, span: 12, rows, dev: 'dme' }] });
  }
  if ((!nozzleOnly || eq.on?.dme === true) && show('dme', !!eq.dme || top > 0 || dmeSetPoint(view))) {
    const n = Math.max(layouts.hr_slots ?? 6, top);
    const rows: SocCell[][] = [];
    for (let i = 1; i <= n; i++) rows.push([{ kind: 'label', text: `Zone ${i}` }, r.cell(`@${auxId('DME', `ZONE${two(i)}`)} =HR_Zone${i},${ZONE_MS(i)}`)]);
    const blocks: SocBlock[] = [{ title: `Hot-runner controller (DME) · zones 1–${n}`, span: 12, rows, dev: 'dme' }];
    const all = r.msRows(DME_MS);
    // controller values with no box on the device page: review queue, not a list on the page
    const rest = all.filter((row) => !HR_FIXED.test(row[0])).map((row) => unEsc(row[1]));
    const hidden = all.filter((row) => HR_FIXED.test(row[0])).map((row) => unEsc(row[1]));
    out.push({ aux: 'dme', tab: tab('dme', 'HOT RUNNER (DME)'), blocks, hidden, ...(rest.length ? { left: rest } : {}) });
  }
  // gas: usually one module; MOD 2 only when the standard has one
  const gasCols = Object.keys(view.values).filter((k) => /^Gas2?_(Delay|T\d|P\d)$/.test(k) && has(view, k));
  if (show('gas', !!eq.gas || gasCols.length > 0 || r.peekMs('^(\\[[^\\]]*\\] *)?(Air ?mou?ld|Gas|Schleicher)\\b'))) {
    const mod = r.ms('Gas > module|module no|Air mould > MOD ?1 ?/ ?MOD ?2');
    const modRow: SocCell[][] = mod ? [[{ kind: 'label', text: 'Module' }, { ...msCell(mod.key, mod.v, ''), id: auxId('GAS', 'MODULE') } as SocCell]] : [];
    const blocks: SocBlock[] = [{ title: 'Airmould', span: 12, rows: modRow.concat(gasRows(r, 'Gas_', 4)), dev: 'gas' }];
    if (gasCols.some((k) => k.startsWith('Gas2_'))) blocks.push({ title: 'Second module (MOD 2)', span: 12, rows: gasRows(r, 'Gas2_', 3), dev: 'gas' });
    // the trigger box, as on the controller, when the die uses one
    if (has(view, 'Gas_Trigger')) blocks.push({ title: 'Trigger', span: 12, rows: [[{ kind: 'label', text: 'Trigger' }, r.cell(`@${auxId('GAS', 'TRIGGER')} =Gas_Trigger`)]], dev: 'gas' });
    const rest = r.msRows('^(\\[[^\\]]*\\] *)?(Gas|Air ?mou?ld|Airmould|Schleicher)').map((row) => unEsc(row[1]));
    out.push({ aux: 'gas', tab: tab('gas', 'AIR MOULD (gas)'), blocks, ...(rest.length ? { left: rest } : {}) });
  }
  // valve gates: the full gate table (DEL / OPEN), so any gate can be filled in
  const gateKeys: Record<string, string> = {};
  const gateVals: Record<string, string> = {};
  for (const k of Object.keys(view.ms)) {
    // a reading with a controller box ID first, else the legacy name
    const idm = /^AUX\.VG\.GATE(\d+)\.(DELAY|OPEN)$/.exec(idOfKey(k));
    const m = idm ? [k, String(Number(idm[1])), idm[2] === 'DELAY' ? 'DEL' : 'OPEN'] : k.match(/Gate (\d+) (DEL|OPEN|delay|open)/i);
    if (!m || MONITOR.test(k) || (!idm && !/valve gate|Gate \d|YUDO|TCT|sequence/i.test(k))) continue;
    const t = m[2].toUpperCase().slice(0, 3);
    if (!idm && gateKeys[m[1] + t] && idOfKey(gateKeys[m[1] + t])) continue; // the ID reading wins
    gateKeys[m[1] + t] = k;
    gateVals[m[1] + t] = normMsValue(view.ms[k])[0] ?? '';
    r.used.add(k);
  }
  const vgOther = r.msRows('valve gate|Gate \\d|YUDO|TCT|sequence (injection )?controller');
  const seenGates = Object.keys(gateKeys).map((k) => parseInt(k, 10));
  if (show('vg', !!eq.vg || seenGates.length > 0 || vgOther.length > 0)) {
    const n = Math.max(4, Number(view.values.VG_Count) || 0, ...seenGates);
    const ix = Array.from({ length: n }, (_, i) => i + 1);
    const g = (i: number, t: 'DEL' | 'OPE'): SocCell => ({
      ...(msCell(gateKeys[i + t] ?? `Valve gate > Gate ${i} ${t === 'DEL' ? 'DEL' : 'OPEN'}`, gateVals[i + t] ?? '', 's') as Extract<SocCell, { kind: 'value' }>),
      id: auxId('VG', `GATE${two(i)}.${t === 'DEL' ? 'DELAY' : 'OPEN'}`),
    });
    const rows: SocCell[][] = [
      [{ kind: 'empty' } as SocCell].concat(ix.map((i) => ({ kind: 'head', text: `Gate ${i}` }) as SocCell)),
      [{ kind: 'label', text: 'Delay s' } as SocCell].concat(ix.map((i) => g(i, 'DEL'))),
      [{ kind: 'label', text: 'Open s' } as SocCell].concat(ix.map((i) => g(i, 'OPE'))),
    ];
    const blocks: SocBlock[] = [{ title: 'Sequence (valve gate) controller', span: 12, rows, dev: 'vg' }];
    out.push({ aux: 'vg', tab: tab('vg', 'VALVE GATE CONTROLLER'), blocks, ...(vgOther.length ? { left: vgOther.map((row) => unEsc(row[1])) } : {}) });
  }
  // nozzle heaters (Eurotherm controllers; not the dryer's Eurotherm). One
  // heater can be read three ways: the NozzleExt column, a 1-3 zone "hot
  // runner" row of a sheet, and the Eurotherm's own set point. Same value:
  // one row. Different values: each shown, so the conflict is seen.
  const euro = new Map<number, string>();
  const euroKeys = Object.keys(view.ms).filter((k) => /eurotherm/i.test(k) && !MONITOR.test(k) && !/dryer/i.test(k) && !r.used.has(k) && !!normMsValue(view.ms[k])[0]);
  for (const k of euroKeys) {
    const lab = k.split(' > ').slice(1).join(' > ') || k;
    const m = lab.match(/(?:controller|eurotherm|no\.?|zone|channel|heater)\s*(\d+)\b/i)?.[1] ?? (euroKeys.length === 1 ? '1' : null);
    if (m && !euro.has(Number(m))) euro.set(Number(m), k);
  }
  const heatMs0 = r.msRows('External controllers|third nozzle').filter((row) => !/Dryer/i.test(row[1]));
  // a reading that carries the nozzle heater's box ID (AUX.HEAT.NOZZLEnn) goes to that heater, first
  const heatIds = new Map<number, string>();
  for (const k of Object.keys(view.ms)) {
    const m = /^AUX\.HEAT\.NOZZLE(\d+)$/.exec(idOfKey(k));
    if (m && !MONITOR.test(k) && !r.used.has(k) && !heatIds.has(Number(m[1]))) heatIds.set(Number(m[1]), k);
  }
  const anyHeat = [1, 2, 3].some((i) => has(view, `NozzleExt${i}`)) || euro.size > 0 || heatMs0.length > 0 || nozzleZones > 0 || heatIds.size > 0;
  if (show('heat', anyHeat || (nozzleOnly && (!!eq.dme || eq.on?.dme === true)))) {
    const heat: SocCell[][] = [];
    const n = Math.max(3, nozzleZones, ...euro.keys(), ...heatIds.keys());
    const esc = (k: string): string => '~^' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$|°C';
    for (let i = 1; i <= n; i++) {
      const cands: Array<{ src: string; label: string; v: string; ms?: string }> = [];
      const hk = heatIds.get(i);
      // by ID: the column of the same heater is checked against it in the cell (same value: one box; different: a conflict)
      if (hk) cands.push({ src: `@${auxId('HEAT', `NOZZLE${two(i)}`)} =${i <= 3 ? `NozzleExt${i}` : `HR_Zone${i}`}|°C`, label: `Nozzle heater ${i}`, v: normMsValue(view.ms[hk])[0] ?? '', ms: hk });
      if (!hk && i <= 3 && has(view, `NozzleExt${i}`)) cands.push({ src: `=NozzleExt${i}|°C`, label: `NozzleExt${i}`, v: fmt(view.values[`NozzleExt${i}`]) });
      if (i <= nozzleZones && has(view, `HR_Zone${i}`)) cands.push({ src: `=HR_Zone${i}|°C`, label: `Nozzle heater ${i} (sheet: zone ${i})`, v: fmt(view.values[`HR_Zone${i}`]) });
      if (i <= nozzleZones) {
        const zrx = new RegExp(ZONE_MS(i).slice(1).replace(/\|°C$/, ''), 'i');
        const zk = Object.keys(view.ms).find((k) => !MONITOR.test(k) && !r.used.has(k) && zrx.test(k) && !!normMsValue(view.ms[k])[0]);
        if (zk) cands.push({ src: esc(zk), label: `Nozzle heater ${i} (sheet: zone ${i})`, v: normMsValue(view.ms[zk])[0] ?? '', ms: zk });
      }
      const ek = euro.get(i);
      if (ek) cands.push({ src: esc(ek), label: ek.split(' > ').slice(1).join(' > ') || ek, v: normMsValue(view.ms[ek])[0] ?? '', ms: ek });
      const main = cands[0];
      const cell = r.cell(main ? main.src : i <= 3 ? `=NozzleExt${i}|°C` : `=HR_Zone${i}|°C`);
      const same = (a: string, b: string): boolean => a === b || (a !== '' && b !== '' && Number(a) === Number(b));
      const also: string[] = [];
      for (const c of cands.slice(1)) {
        if (!same(c.v, main.v)) continue;
        const key = c.src.slice(1).replace(/\|.*$/, '');
        if (c.ms) {
          r.used.add(c.ms);
          also.push('ms:' + c.ms);
        } else {
          r.used.add('f:' + key);
          also.push(key);
        }
      }
      if (cell.kind === 'value' && also.length) cell.also = (cell.also ?? []).concat(also);
      if (cell.kind === 'value') cell.id = auxId('HEAT', `NOZZLE${two(i)}`);
      heat.push([{ kind: 'label', text: `Nozzle heater ${i}` } as SocCell, cell]);
      for (const c of cands.slice(1)) if (main && !same(c.v, main.v)) heat.push([{ kind: 'label', text: c.label } as SocCell, r.cell(c.src)]);
    }
    const heatLeft = heatMs0.map((row) => unEsc(row[1])).filter((k) => !r.used.has(k));
    out.push({ aux: 'heat', tab: tab('heat', 'NOZZLE HEATERS'), blocks: [{ title: 'Nozzle heaters (Eurotherm) · set point', span: 12, rows: heat, dev: 'heat' }], ...(heatLeft.length ? { left: heatLeft } : {}) });
  }
  // robot cell (ABB on Batt1, KUKA on Batt2 and 1600T)
  if (show('robot', robotOn(layouts, press, opts.today, view))) {
    const c = (typeof layouts.robot?.[press] === 'object' ? layouts.robot[press] : {}) as { panel?: string; brand?: string };
    const rows: SocCell[][] = ROBOT_ITEMS.map(([lab, rx]) => {
      const id = auxId('ROBOT', lab.toUpperCase().replace(/[^A-Z0-9]+/g, '_'));
      const v = r.cell(`@${id} ~` + rx);
      const label = lab === 'Program' ? `${c.brand ?? 'Robot'} program` : lab;
      return [{ kind: 'label', text: label }, v.kind === 'value' && !v.key ? { ...(msCell(`Robot cell > ${label}`, '', '') as Extract<SocCell, { kind: 'value' }>), id } : v];
    });
    out.push({ aux: 'robot', tab: tab('robot', 'ROBOT CELL'), blocks: [{ title: `${c.panel ?? 'Robot cell'} — Setup`, span: 12, rows, dev: 'robot' }] });
  }
  return out;
}

/** Standard columns with a value that no screen or device page shows. */
export function unshownCols(pages: readonly SocLayoutPage[], aux: readonly SocAuxPage[], view: SocView, skip: RegExp): string[] {
  const seen = new Set<string>();
  const blocks = pages.flatMap((p) => resolvePage(p, view)).concat(aux.flatMap((a) => a.blocks));
  for (const b of blocks)
    for (const row of b.rows)
      for (const c of row) if (c.kind === 'value') for (const k of [c.key, ...(c.also ?? [])]) if (k && !k.startsWith('ms:')) seen.add(k);
  return Object.keys(view.values).filter((k) => !seen.has(k) && has(view, k) && !skip.test(k));
}

// ---- carry-over -------------------------------------------------------------

/** An earlier setting of the same die on the same press (a record or another standard). */
export interface SocCarrySource {
  label: string;
  values: Record<string, SocValue>;
  ms: SocMs;
}

/** Product-bound values (and screen headers) that never come from another setting. */
const NO_CARRY_COL = /^(Hold_Total_s|GasDelay_minus_Hold_s|Variant|Product|Material|Colour|ItemNumbers|SetBy|Weight_g|SpecialInstruction|MachineSpecific|ToConfirm|Notes)$/;
const NO_CARRY_MS = /^(\[[^\]]*\] *)?(Monitor|Header|Screen|Notes?)\b/i;

const msNorm = (k: string): string => (coreProfileAlias(k) ?? k).toLowerCase().replace(/[^a-z0-9>]+/g, '');

/**
 * The newest photos are the setting; what they did not show comes from the
 * earlier settings of the die on this press, newest first, so the screens
 * stay complete. Returns the filled values and, per filled edit key
 * (`ms:<label>` or a column), the setting it came from. A screen value is
 * not taken when the setting already holds it under another spelling.
 */
export function carryOver(
  values: Record<string, SocValue>,
  ms: SocMs,
  sources: readonly SocCarrySource[],
  /** The press's template: fill box by box (box IDs), so an earlier value under another name never covers a newer one. */
  press?: { layouts: SocLayouts; press: string },
): { values: Record<string, SocValue>; ms: SocMs; from: Record<string, string> } {
  if (press) return carryOverById(registryFor(press.layouts, press.press), values, ms, sources, press.layouts);
  const outV = { ...values };
  const outM: SocMs = { ...ms };
  const from: Record<string, string> = {};
  const have = new Set(Object.keys(ms).map(msNorm));
  const filled = (v: SocValue | undefined): boolean => v !== undefined && v !== null && v !== '';
  for (const src of sources) {
    for (const [k, v] of Object.entries(src.values)) {
      if (NO_CARRY_COL.test(k) || filled(outV[k]) || !filled(v)) continue;
      outV[k] = v;
      from[k] = src.label;
    }
    for (const [k, a] of Object.entries(src.ms)) {
      if (NO_CARRY_MS.test(k) || !normMsValue(a)[0]) continue;
      const n = msNorm(k);
      if (k in outM || have.has(n)) continue;
      outM[k] = a;
      have.add(n);
      from['ms:' + k] = src.label;
    }
  }
  return { values: outV, ms: outM, from };
}

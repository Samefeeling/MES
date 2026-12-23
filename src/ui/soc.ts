// SOC page — the machine setting of one die on one press, for the die setter:
// special instructions and the press screens with the setting's values (the
// newest photos, completed from the earlier settings), its history and the
// photos that keep it current. Edit changes values, devices (double-tap) and
// special instructions; a supervisor approves in the save dialog. Opened from
// the operator sheet (SOC after Die#) as #/soc/<press>/<die>?part=&job=, or
// from the review page. See docs/SOC.md.
import type { PmdDataLayer } from '../dal/types';
import { SocConflictError } from '../dal/types';
import type { Operator } from '../types';
import {
  type SocBundle,
  type SocChange,
  type SocChoice,
  type SocEvent,
  type SocEventType,
  type SocRecord,
  type SocInstruction,
  type SocRead,
  type SocReadResult,
  type SocStandard,
  type SocWeather,
  type SocWindow,
  applyChanges,
  checkSave,
  emptyConditions,
  emptyOutcome,
  historyRows,
  instructionsFor,
  equipKey,
  isMsKey,
  recordDevices,
  hrZoneCount,
  SOC_DEVICE_NAMES,
  SOC_DEVICES,
  type SocDeviceKey,
  isRetiredPress,
  labelOf,
  localIso,
  markWindows,
  newSocEventId,
  nextStandard,
  parseSocInput,
  photoBatchFolder,
  photoChecklist,
  pickSoc,
  processWindows,
  readProposals,
  shiftStamp,
  socDiff,
  socDieKey,
  socTitle,
  standardForPart,
  standardFromRecord,
} from '../core/soc';
import { type SocBlock, type SocCell, type SocLayouts, type SocRecordNote, type SocView, auxPages, carryOver, robotOn, unitOf } from '../core/soc-layout';
import { screenModel as coreScreenModel } from '../core/soc/screen-model';
import type { SocReviewItem } from '../core/soc/routing';
import { boxChoices, choicesFor, deviceMoveChanges, reviewMoveChanges, reviewRemoveChanges } from '../core/soc/review-resolve';
import { socPhotoFilter, socPhotoLinks, stepPhoto, type SocPhotoLink, type SocPhotoScope } from '../core/soc/photo-history';
import { lastChange, type SocLastChange } from '../core/soc/last-change';
import { readingOfChoice, unsureItems, type SocUnsureCandidate, type SocUnsureItem } from '../core/soc/unsure-review';
import { closeModal, escapeHtml, openModal } from './modal';
import { toast } from './toast';
import { isSupervisor } from './supervisor-auth';
import { peekSocContext, type SocContext } from './nav-context';
import { compressPhoto, dataUrlToBlob } from './photo';
import { takeInReadings } from './soc-intake';
import { calibrationSources, changesWithoutReason, reasonsOf, replacedChanges } from '../core/soc-calibrate';

export interface SocRoute {
  press: string;
  die: string;
  part: string;
  job: string;
}

type Tab = 'setting' | 'history' | 'photos';

interface Pending {
  type: SocEventType;
  crossPress: { fromPress: string; recordId: string; confirmed: boolean; reason: string } | null;
  photosFolder: string;
  sourceRecord: string;
  readBatch: string;
}

interface State {
  dal: PmdDataLayer;
  host: HTMLElement;
  route: SocRoute;
  ctx: SocContext | null;
  bundle: SocBundle | null;
  layouts: SocLayouts | null;
  choice: SocChoice | null;
  /** What is shown (a stored standard, or a draft made from a record). */
  base: SocStandard | null;
  /** The edited copy while editing. */
  draft: SocStandard | null;
  reasons: Record<string, string>;
  pending: Pending;
  windows: Record<string, SocWindow>;
  tab: Tab;
  page: number;
  /** A record opened from the search (read-only view). */
  viewRecord: SocRecord | null;
  search: { q: string; results: SocRecord[]; busy: boolean };
  photos: string[];
  operators: Operator[];
  supervisors: Operator[];
  weather: SocWeather | null;
  spUser: string;
  legacyNotes: string[];
  /** Photo batches of this die on this press not reviewed yet; null when
   *  they could not be read. */
  queue: { waiting: number; read: number } | null;
  /** Edit key → the earlier setting a value was taken from (not on the newest photos). */
  carry: Record<string, string>;
  /** The special instructions being edited (Edit mode). */
  insDraft: SocInstruction[] | null;
  /** What the last read saw, to tell whether a background read brought news. */
  sig: string;
  /** socStamp at the last read. */
  stamp: string;
  /** Photo batches of this press not taken in yet. */
  /** PMD_ProductDieColor.ActualColor of the part (header), when the operator sheet did not hand it over. */
  colour: string;
  /** History's photo links: by machine, by item (die) or by job. */
  photoScope: SocPhotoScope;
  /** The links last read, for `key` (scope and what it asked by); null while none. */
  photoLinks: { key: string; at: number; links: SocPhotoLink[] | null; failed: boolean; reading: boolean } | null;
  /** Photos tab: the die's photo batches and, for the newest, their reading (read.json) when there is one. */
  batches: { at: number; rows: SocRead[] | null; reads: Record<string, SocReadResult | null>; reading: boolean } | null;
  /** PMD_ProductDieColor.ActualColor by part number (upper case). */
  partColours: Record<string, string>;
  /** What the latest SOC changed against the one before (highlighted on the screens). */
  lastCh: SocLastChange | null;
}

let S: State | null = null;

/** Is a SOC being edited, with changes not saved yet? */
export const socHasDraft = (): boolean => !!S?.draft;

const freshPending = (): Pending => ({ type: 'Adjust', crossPress: null, photosFolder: '', sourceRecord: '', readBatch: '' });

/** Is the SOC module there on this backend? (The SOC button hides if not.) */
export function socAvailable(dal: PmdDataLayer): boolean {
  return typeof dal.getSocBundle === 'function' && typeof dal.saveSoc === 'function';
}

export function socHref(press: string, die: string, part: string, job: string): string {
  const q = new URLSearchParams();
  if (part) q.set('part', part);
  if (job) q.set('job', job);
  const qs = q.toString();
  return `#/soc/${encodeURIComponent(press)}/${encodeURIComponent(socDieKey(die))}${qs ? '?' + qs : ''}`;
}

export function parseSocRoute(hash: string): SocRoute | null {
  const m = /^#\/soc\/([^/?]+)\/([^/?]+)(?:\?(.*))?$/.exec(hash);
  if (!m) return null;
  const q = new URLSearchParams(m[3] ?? '');
  return { press: decodeURIComponent(m[1]), die: decodeURIComponent(m[2]), part: q.get('part') ?? '', job: q.get('job') ?? '' };
}

/** Optional hand-off from the review page: apply these AI-read changes. */
let incomingRead: { batchId: string; folder: string; recordId: string; changes: SocChange[] } | null = null;
export function openSocWithReading(r: SocRoute, read: { batchId: string; folder: string; recordId: string; changes: SocChange[] }): void {
  incomingRead = read;
  window.location.hash = socHref(r.press, r.die, r.part, r.job);
}

export async function renderSoc(dal: PmdDataLayer, host: HTMLElement, route: SocRoute): Promise<void> {
  const ctx = peekSocContext();
  S = {
    dal,
    host,
    route: { ...route, die: socDieKey(route.die), part: route.part.trim().toUpperCase() },
    // The hand-off belongs to the order it was made from — not to a later
    // visit through a bookmark or the review page.
    ctx: ctx && ctx.machine === route.press && ctx.jobNumber === route.job ? ctx : null,
    bundle: null,
    layouts: null,
    choice: null,
    base: null,
    draft: null,
    reasons: {},
    pending: freshPending(),
    windows: {},
    tab: 'setting',
    page: 0,
    viewRecord: null,
    search: { q: socDieKey(route.die), results: [], busy: false },
    photos: [],
    operators: [],
    supervisors: [],
    weather: null,
    spUser: '',
    legacyNotes: [],
    queue: null,
    carry: {},
    insDraft: null,
    sig: '',
    stamp: '',
    colour: '',
    photoScope: 'item',
    photoLinks: null,
    batches: null,
    partColours: {},
    lastCh: null,
  };
  host.innerHTML = '<div class="soc"><div class="soc-loading">Loading SOC…</div></div>';
  if (isRetiredPress(route.press)) {
    host.innerHTML = `<div class="soc"><div class="soc-banner soc-ret">${escapeHtml(route.press)} is scrapped — it has no SOC standard. Open the die on the press it runs on now; its old ${escapeHtml(route.press)} records are in Search.</div></div>`;
    return;
  }
  await load();
  if (incomingRead && S) {
    const r = incomingRead;
    incomingRead = null;
    startEdit();
    S.draft = applyChanges(S.draft!, r.changes);
    S.pending = { ...freshPending(), type: 'AIRead', photosFolder: r.folder, sourceRecord: r.recordId, readBatch: r.batchId };
  }
  paint();
  // Slow, optional extras after the first paint.
  void Promise.all([
    dal.listOperators().catch(() => []),
    dal.listSupervisors().catch(() => []),
    dal.getWeatherNow?.().catch(() => null) ?? Promise.resolve(null),
    dal.whoAmI().catch(() => ({ name: '' })),
    dal.listDieMaster?.().catch(() => []) ?? Promise.resolve([]),
    // every part's colour: the header's, and the one after each item number in History's photo links
    dal.listProductDieColors?.().catch(() => []) ?? Promise.resolve([]),
  ]).then(([ops, sups, w, me, dm, pdc]) => {
    if (!S) return;
    S.operators = (ops as Operator[]).filter((o) => o.active);
    S.supervisors = (sups as Operator[]).filter((o) => o.active);
    S.weather = w as SocWeather | null;
    S.spUser = (me as { name: string }).name;
    const die = (dm as Array<{ dieNumber: string; notes?: string }>).find((d) => socDieKey(d.dieNumber) === S!.route.die);
    S.legacyNotes = (die?.notes ?? '').split(/\r?\n/).filter((l) => l.trim());
    S.partColours = {};
    for (const c of pdc as Array<{ partNumber: string; name: string }>) if (c.name) S.partColours[c.partNumber.trim().toUpperCase()] ??= c.name;
    const col = S.ctx?.colour ? '' : (S.partColours[S.route.part] ?? '');
    if (col && !S.colour) {
      S.colour = col;
      if (!S.draft) paint();
    } else if (S.tab === 'history') paint();
  });
}

async function load(): Promise<void> {
  const s = S!;
  const fetch = () =>
    Promise.all([
      s.dal.getSocBundle!(s.route.die, s.route.press, s.route.part),
      s.dal.getSocLayouts?.() ?? Promise.resolve(null),
      s.dal.listSocReads
        ? s.dal.listSocReads({ die: s.route.die, status: ['Waiting', 'Read'] }).catch(() => null)
        : Promise.resolve(null),
      s.dal.socStamp?.(s.route.die).catch(() => '') ?? Promise.resolve(''),
    ]);
  let [bundle, layouts, reads, stamp] = await fetch();
  // Readings of this press that are ready become the setting now (no review).
  if (reads && (await takeInReadings(s.dal, reads.filter((r) => r.press === s.route.press), s.spUser)).length) [bundle, layouts, reads, stamp] = await fetch();
  s.bundle = bundle;
  s.layouts = layouts;
  s.stamp = stamp;
  const mine = reads?.filter((r) => r.press === s.route.press) ?? null;
  s.queue = mine
    ? {
        waiting: mine.filter((r) => r.status === 'Waiting').length,
        read: mine.filter((r) => r.status === 'Read').length,
      }
    : null;
  s.choice = pickSoc(bundle);
  const shown = s.choice.standard
    ? s.choice.standard
    : s.choice.record
      ? standardFromRecord(s.choice.record, s.route.die, s.route.press, '')
      : null;
  const filled = shown ? completed(shown) : null;
  s.base = filled?.std ?? null;
  s.carry = filled?.from ?? {};
  s.lastCh = s.choice.standard ? lastChange(bundle.events, s.choice.standard.title) : null;
  s.windows = processWindows(bundle.records, s.route.press, s.base ? [s.base.values] : []);
  s.draft = null;
  s.insDraft = null;
  s.reasons = {};
  s.pending = freshPending();
  s.sig = signature(s);
}

/**
 * The newest photos are the setting; a box they did not show is filled only
 * from trusted settings of the die on this press (src/core/soc-calibrate.ts:
 * MES-saved settings and HMI photos, newest first, then paper values two or
 * more sheets agree on) and only into a box whose parameter ID the photos did
 * not fill. A box nothing trusted holds stays empty. Saving keeps the result.
 */
function completed(std: SocStandard): { std: SocStandard; from: Record<string, string> } {
  const s = S!;
  const b = s.bundle!;
  if (!s.layouts) return { std, from: {} };
  // trusted sources only (soc-calibrate.ts): MES-saved settings and HMI photos
  // (newest first), then paper values 2+ sheets agree on; box by box (box IDs),
  // so an earlier value under another name never covers a newer one
  const got = carryOver(std.values, std.ms, calibrationSources(b.records, b.standards, std), { layouts: s.layouts, press: s.route.press });
  const keys = Object.keys(got.from);
  if (!keys.length) return { std, from: {} };
  const out: SocStandard = { ...std, values: got.values, ms: got.ms };
  const boxes = screenKeys(out);
  const from: Record<string, string> = {};
  for (const k of keys) {
    if (boxes.has(k)) from[k] = got.from[k];
    else if (isMsKey(k)) delete out.ms[k.slice(3)];
    else delete out.values[k];
  }
  return { std: out, from };
}

/** Edit keys of every value in a box of the press screens and device pages. */
function screenKeys(std: SocStandard): Set<string> {
  const m = screenModel(std, S!.route.press);
  const keys = new Set<string>();
  for (const bl of [...m.shown.flat(), ...m.aux.flatMap((a) => a.blocks)]) {
    for (const c of bl.rows.flat()) {
      if (c.kind !== 'value') continue;
      if (c.value) keys.add(c.key);
      for (const k of c.also ?? []) keys.add(k);
    }
  }
  return keys;
}

/** What a background read compares: new standards, records, instructions, events or photo readings. */
function signature(s: State): string {
  const b = s.bundle!;
  return JSON.stringify([
    b.standards.map((x) => `${x.title}|${x.revision}|${x.etag ?? ''}|${x.status}`),
    b.records.map((r) => r.recordId),
    b.instructions.map((i) => `${i.title}|${i.instruction}|${i.priority}|${i.active}`),
    b.events.map((e) => `${e.id}|${e.state}`),
    s.queue,
  ]);
}

/**
 * New SOC data comes in the background. No timer of its own: main.ts calls
 * this on the app's background beat (LIVE_TICK_MS) after the plant-wide
 * reading intake, and when the iPad wakes. Each call costs one small request
 * per SOC list (newest change only); the SOC data is read again only when
 * one of those changed (a reading taken in changes PMD_SOCRead and the
 * standard). Never while editing or with a dialog
 * open; repaints only when what is shown changed.
 */
let ticking = false;
export function socTick(): void {
  const s = S;
  if (!s || ticking || !s.bundle || s.draft || document.hidden || document.getElementById('modal')?.classList.contains('open')) return;
  ticking = true;
  void (async () => {
    const stamp = (await s.dal.socStamp?.(s.route.die).catch(() => null)) ?? null;
    // readings are taken in plant-wide on the same beat (soc-intake), which changes the stamp
    const fresh = stamp !== null && stamp !== s.stamp;
    if (!fresh || S !== s || s.draft) return;
    const was = s.sig;
    const page = s.page;
    await load();
    if (S !== s || s.sig === was) return;
    s.page = page;
    s.batches = null;
    paint();
    toast('SOC updated', 'ok');
  })()
    .catch((e) => console.warn('[pmd] SOC background read failed:', e))
    .finally(() => {
      ticking = false;
    });
}

// ---- painting ------------------------------------------------------------

function paint(): void {
  const s = S;
  if (!s) return;
  const editing = !!s.draft;
  const body = s.tab === 'setting' ? settingTab() : s.tab === 'history' ? historyTab() : photosTab();
  s.host.innerHTML = `<div class="soc${editing ? ' soc-editing' : ''}">${header()}<div class="soc-body">${body}</div>${editing ? editBar() : ''}</div>`;
  wire();
  fitHmi(s.host);
  if (s.tab === 'history' && !s.viewRecord) void loadPhotoLinks();
  if (s.tab === 'photos') void paintBatches();
}

/** Width the HMI grid is laid out at; narrower screens scale it down whole (never reflowed). */
const HMI_WIDTH = 960;
function fitHmi(host: HTMLElement): void {
  for (const b of host.querySelectorAll<HTMLElement>('.soc-sbody')) {
    const w = b.clientWidth - 20;
    b.style.setProperty('--hmi-zoom', w > 0 ? String(Math.min(1.25, Math.max(0.5, w / HMI_WIDTH))) : '1');
  }
}

/** Back · Die and product · Setting / History / Photos · Edit. */
function header(): string {
  const s = S!;
  const r = s.route;
  const std = s.base;
  const b = s.bundle!;
  // the part's colour (PMD_ProductDieColor.ActualColor), not the long product name
  const colour = s.ctx?.colour || s.colour || String(std?.values.Colour ?? '');
  const product = s.ctx?.product || std?.product || b.records[0]?.product || '';
  const back = s.ctx ? `<a class="soc-back" href="#/op/${encodeURIComponent(s.ctx.machine)}">← Operator</a>` : `<a class="soc-back" href="#/">← MES</a>`;
  const q = s.queue;
  const pending = q ? q.waiting + q.read : 0;
  const tabs: Array<[Tab, string, string]> = [
    ['setting', 'Setting', ''],
    ['history', 'History', ''],
    ['photos', 'Photos', pending ? `<span class="soc-tabn" title="Photo batches being read">${pending}</span>` : ''],
  ];
  const editing = !!s.draft;
  const canEdit = !!std && s.tab === 'setting' && !s.viewRecord && !editing;
  // where the setting comes from, for whoever asks (hover / long-press): not shown to the setter
  const c = s.choice!;
  const from =
    c.source === 'part' ? `Part standard ${std!.partNum}, ${std!.status} r${std!.revision}`
    : c.source === 'base' ? `Die standard, ${std!.status} r${std!.revision}`
    : c.source === 'legacy' ? 'Old SOC row'
    : c.source === 'record' ? `Record ${c.record!.date}`
    : '';
  return `<header class="soc-head">${back}
    <div class="soc-title" title="${escapeHtml(from)}"><span class="soc-die">Die <b>${escapeHtml(r.die)}</b></span><span class="soc-press" title="Press">${escapeHtml(r.press)}</span>${
      colour ? `<span class="soc-colour" title="${escapeHtml(product || 'Colour')}">${escapeHtml(colour)}</span>` : ''
    }</div>
    <nav class="soc-tabs" aria-label="SOC">${tabs
      .map(([k, l, n]) => `<button type="button" data-tab="${k}" class="${s.tab === k ? 'on' : ''}" ${editing && k !== 'setting' ? 'disabled' : ''}>${escapeHtml(l)}${n}</button>`)
      .join('')}</nav>
    ${canEdit ? '<button type="button" class="soc-edit" data-edit>Edit</button>' : '<span class="soc-edit-gap"></span>'}
  </header>${
    std?.fromPress
      ? `<div class="soc-banner soc-warn">Values taken from <b>${escapeHtml(std.fromPress)}</b>${isRetiredPress(std.fromPress) ? ' (scrapped press)' : ''} — a starting point only: units, screw and press differ. Trial shot and first-off needed.</div>`
      : ''
  }`;
}

function settingTab(): string {
  const s = S!;
  const b = s.bundle!;
  const insAll = s.insDraft ?? b.instructions;
  const ins = instructionsFor(insAll, s.route.press, s.route.part);
  const notes = s.base && s.layouts ? screenModel(s.draft ?? s.base, s.route.press).notes : [];
  const insHtml = siPanel(ins, notes, s.route.press, !!s.insDraft);
  if (!s.base) {
    const others = b.otherPressRecords;
    return `${insHtml}<section class="soc-empty">
      <h2>No setting for die ${escapeHtml(s.route.die)} on ${escapeHtml(s.route.press)} yet</h2>
      <p>Photograph each screen of the press once it runs good parts. The setting shows here by itself once the photos are read and checked.</p>
      <button type="button" class="btn-primary-big" data-tab="photos">Take photos</button>
      ${
        others.length
          ? `<p class="soc-mu">Records on other presses: ${others
              .map((o) => `${escapeHtml(o.press)}${o.retired ? ' (scrapped)' : ''} ${o.count}×, latest ${escapeHtml(o.latest || '—')}`)
              .join(', ')} — open one in History to start from it (a trial only).</p>`
          : ''
      }
      ${b.exportProblem ? `<p class="soc-mu">${escapeHtml(b.exportProblem)}</p>` : ''}
    </section>`;
  }
  const inh = Object.keys(s.carry).length;
  const why = s.draft ? [] : unexplained();
  return `${insHtml}${
    why.length
      ? `<p class="soc-why">${why.length} change${why.length === 1 ? '' : 's'} from photos without a reason <button type="button" class="soc-mini" data-why>Say why</button></p>`
      : ''
  }${screens(s.draft ?? s.base, s.route.press, true)}${
    inh ? `<p class="soc-mu soc-inh-key"><span class="soc-inh-sw"></span>${inh} value${inh === 1 ? '' : 's'} not on the latest photos — taken from earlier photos or from paper sheets that agree (tap for where).</p>` : ''
  }`;
}

/** Most hot-runner zones with a set point in any standard or record of this
 *  die, on any press: 1–3 means its "hot runner" is nozzle heaters. */
function dieZones(): number {
  const b = S?.bundle;
  if (!b) return 0;
  const all = [...b.standards, ...b.records, ...(b.otherRecords ?? [])];
  return all.reduce((n, x) => Math.max(n, hrZoneCount(x.values)), 0);
}

/** Device pages drawn for a standard: by hand settings (`hand`), or as the values say. */
function devicePages(std: SocStandard, hand: boolean): Set<string> {
  const L = S!.layouts;
  if (!L) return new Set();
  const equip = hand ? std.equip : { ...(std.equip ?? {}), on: {} };
  return new Set(auxPages(L, S!.route.press, viewOf(std), { equip, today: localIso(new Date()).slice(0, 10), dieZones: dieZones() }).map((a) => a.aux));
}

/** DME / Gas / Robot / VG chips of a record (what the die uses), instead of the record's source. */
function devChips(r: SocRecord): string {
  const names: Record<string, string> = { dme: 'DME', gas: 'Gas', robot: 'Robot', vg: 'VG', heat: 'Nozzle' };
  return recordDevices(r)
    .map((d) => `<span class="soc-chip">${names[d]}</span>`)
    .join('');
}

function viewOf(std: SocStandard | SocRecord): SocView {
  return 'recordId' in std
    ? { values: std.values, ms: std.ms, flags: std.flags, units: std.units }
    : { values: std.values, ms: std.ms };
}


/**
 * The press as the die setter sees it: the press's own screens (one template
 * per press, from its HMI photos), then the devices beside it (hot runner,
 * gas, valve gates, nozzle heaters, robot cell), then "Other" for values no
 * screen shows — so nothing on the standard is hidden.
 */
const SI_CATS = ['Quality', 'Setup', 'Material', 'Process'] as const;
const siCat = (c: string): (typeof SI_CATS)[number] => (/Packing|Quality/i.test(c) ? 'Quality' : /Material/i.test(c) ? 'Material' : /Setup/i.test(c) ? 'Setup' : 'Process');

/** Special instructions and the record's notes, grouped Quality / Setup / Material / Process; MUST first.
 *  `editing`: the instructions (not the notes read off the screens) can be tapped to change, and added. */
function siPanel(ins: { here: SocInstruction[]; other: SocInstruction[] }, notes: readonly SocRecordNote[], press: string, editing = false): string {
  const ord: Record<string, number> = { MUST: 0, CHECK: 1, INFO: 2 };
  type Row = { pri: string; text: string; src: string; at: number };
  const by = new Map<string, Row[]>();
  const add = (c: string, r: Row): void => void (by.get(c) ?? by.set(c, []).get(c)!).push(r);
  const at = (i: SocInstruction): number => (editing ? S!.insDraft!.indexOf(i) : -1);
  // quality, packing and material apply on any press; other setup notes stay folded away
  const dieWide = ins.other.filter((i) => /Quality|Material/.test(siCat(i.category)));
  const otherSetup = ins.other.filter((i) => !dieWide.includes(i));
  for (const i of ins.here.concat(dieWide)) add(siCat(i.category), { pri: i.priority, text: i.instruction, src: i.press && i.press !== press ? i.press : '', at: at(i) });
  for (const n of notes) add(n.cat, { pri: '', text: n.text, src: 'on this record', at: -1 });
  const row = (r: Row): string => {
    const tag = r.at >= 0 ? 'button type="button"' : 'div';
    return `<${tag} class="soc-si-row soc-si-${escapeHtml((r.pri || 'note').toLowerCase())}${r.at >= 0 ? ' ed' : ''}"${r.at >= 0 ? ` data-si="${r.at}"` : ''}>${
      r.pri && r.pri !== 'INFO' ? `<span class="soc-pri">${escapeHtml(r.pri)}</span>` : ''
    }<span class="soc-si-t">${escapeHtml(r.text)}</span>${r.src ? `<span class="soc-si-src">${escapeHtml(r.src)}</span>` : ''}</${tag.split(' ')[0]}>`;
  };
  const cats = SI_CATS.filter((c) => by.get(c)?.length);
  if (!cats.length && !otherSetup.length && !editing) return '';
  return `<section class="soc-si${editing ? ' soc-si-edit' : ''}"><div class="soc-sih">Special instructions${
    editing ? '<button type="button" class="soc-si-add" data-si-add>+ Add</button>' : ''
  }</div><div class="soc-sig">${cats
    .map((c) => {
      const rows = by.get(c)!.sort((a, b) => (ord[a.pri] ?? 3) - (ord[b.pri] ?? 3));
      const m = rows.filter((r) => r.pri === 'MUST').length;
      return `<div class="soc-sic"><h4>${c}${m ? ` <span class="soc-mustn">${m} MUST</span>` : ''}</h4>${rows.map(row).join('')}</div>`;
    })
    .join('')}${editing && !cats.length ? '<p class="soc-mu">None yet — add what the next setter must know.</p>' : ''}</div>${
    otherSetup.length
      ? `<details class="soc-si-other"><summary>${otherSetup.length} from other presses</summary>${otherSetup
          .map((i) => `<div class="soc-si-row"><span class="soc-cat">${escapeHtml(i.press)} · ${siCat(i.category)}</span><span>${escapeHtml(i.instruction)}</span></div>`)
          .join('')}</details>`
      : ''
  }</section>`;
}

/** The press's screens and device pages for a standard or record (core screen model: the same code the audits and tests run). */
function screenModel(std: SocStandard | SocRecord, press: string) {
  return coreScreenModel(S!.layouts!, press, viewOf(std), { equip: 'recordId' in std ? undefined : std.equip, today: localIso(new Date()).slice(0, 10), dieZones: dieZones() });
}

const DEVICE_TAB: Record<SocDeviceKey, string> = { dme: 'HOT RUNNER', gas: 'AIR MOULD', vg: 'VALVE GATES', heat: 'NOZZLE HEATERS', robot: 'ROBOT CELL' };

function screens(std: SocStandard | SocRecord, press: string, editable: boolean): string {
  const s = S!;
  if (!s.layouts) return '<p class="soc-mu">Press screens unavailable.</p>';
  const L = s.layouts;
  const { layout, pages, aux, shown, review } = screenModel(std, press);
  const nav = L.machines?.[press]?.nav ?? [];
  const all: Array<{ label: string; title: string; dev?: boolean; device?: SocDeviceKey; off?: boolean; blocks: () => SocBlock[] }> = pages.map((p, i) => ({
    label: nav[i] ?? p.tab.replace(/\n/g, ' '),
    title: (p.title ?? p.tab).replace(/[[\]]/g, '').replace(/\n/g, ' '),
    blocks: () => shown[i],
  }));
  for (const a of aux) all.push({ label: a.tab, title: a.tab, dev: true, device: a.aux as SocDeviceKey, blocks: () => a.blocks });
  // The die's own setting: every device a double-tap can switch on or off.
  // Editing shows the ones not in use too (struck through).
  const own = editable && !s.viewRecord && 'equip' in std;
  if (own && s.draft) {
    const robot = robotOn(L, press, localIso(new Date()).slice(0, 10));
    for (const d of SOC_DEVICES) {
      if (aux.some((a) => a.aux === d) || (d === 'robot' && !robot)) continue;
      all.push({
        label: DEVICE_TAB[d],
        title: `${SOC_DEVICE_NAMES[d]} — not used`,
        dev: true,
        device: d,
        off: true,
        blocks: () => [{ title: '', span: 12, plain: true, rows: [] }],
      });
    }
  }
  let page = Math.min(s.page, all.length - 1);
  if (all[page].off) page = 0;
  const cur = all[page];
  // the latest SOC's changes, page by page (not while editing, nor on a record from the search)
  const lcOn = editable && !s.viewRecord && !s.draft && !!s.lastCh;
  const lcN = all.map((t) => (lcOn && !t.off ? lastChanged(t.blocks()) : 0));
  const lcTotal = lcN.reduce((a, b) => a + b, 0);
  const lcWhat = s.lastCh ? { AIRead: 'photos', Adjust: 'edit', Setup: 'setup', CrossPress: 'copied from another press', Revert: 'restored', Approve: 'approval' }[s.lastCh.type as string] ?? s.lastCh.type : '';
  const name = L.machines?.[press]?.name ?? layout?.brand ?? press;
  return `<section class="soc-scr t-${escapeHtml(layout?.theme ?? 'paper')}" aria-label="${escapeHtml(press)} screens">
    <div class="soc-stitle"><span>${escapeHtml(cur.title)}</span><span class="soc-strec">${escapeHtml(name)}</span></div>
    <div class="soc-sbody"><div class="soc-grid">${blocksHtml(cur.blocks(), editable)}</div></div>
    <nav class="soc-snav">${all
      .map(
        (t, i) =>
          `<button type="button" data-page="${i}" class="${i === page ? 'on' : ''}${t.dev ? ' dev' : ''}${t.off ? ' off' : ''}"${
            own && t.device ? ` data-dev="${t.device}" title="Double-tap: ${t.off ? 'in use' : 'not used'} on this die"` : ''
          }>${escapeHtml(t.label)}${lcN[i] ? `<i class="soc-lcn" title="${lcN[i]} changed in the latest SOC">${lcN[i]}</i>` : ''}</button>`,
      )
      .join('')}</nav></section>${devMoveHtml(own, cur.device, cur.off ? [] : cur.blocks())}${
    lcTotal
      ? `<p class="soc-mu soc-lc-key"><span class="soc-lc-sw"></span>${lcTotal} value${lcTotal === 1 ? '' : 's'} differ from the SOC before — changed in the latest SOC, ${escapeHtml(s.lastCh!.at)} (${escapeHtml(lcWhat)}${
          s.lastCh!.by ? ' · ' + escapeHtml(s.lastCh!.by) : ''
        }). Tap a highlighted box for its earlier value; the number on a page tab is how many changed there.</p>`
      : ''
  }${layout?.assumed && layout.pages.length ? '<p class="soc-mu">Screens assumed: no photo of this press\'s own screens.</p>' : ''}${
    layout?.template && !layout.template.verified ? `<p class="soc-mu soc-tpl">Screen template ${escapeHtml(layout.template.version)}: ${escapeHtml(layout.template.status)}.</p>` : ''
  }${review.length ? `<button type="button" class="soc-revq" data-revq>Review ${review.length} value${review.length === 1 ? '' : 's'} with no box on this press's template ›</button>` : ''}`;
}

/** Edit mode, hot-runner or nozzle-heater page with values: move them all to the other device (a device read as the wrong one). */
function devMoveHtml(own: boolean, device: SocDeviceKey | undefined, blocks: SocBlock[]): string {
  if (!own || !S!.draft || (device !== 'dme' && device !== 'heat')) return '';
  const n = blocks.reduce((a, b) => a + b.rows.flat().filter((c) => c.kind === 'value' && c.value !== '' && /^AUX\.(DME\.ZONE|HEAT\.NOZZLE)\d+$/.test(c.id ?? '')).length, 0);
  if (!n) return '';
  const to = device === 'dme' ? 'heat' : 'dme';
  return `<p class="soc-devmove"><button type="button" class="btn-ghost-big" data-devmove="${device}">${
    to === 'heat' ? `These are nozzle heaters — move ${n} value${n === 1 ? '' : 's'} to Nozzle heaters` : `These are hot-runner zones — move ${n} value${n === 1 ? '' : 's'} to Hot runner`
  }</button></p>`;
}

const fmtWas = (v: unknown): string => (v === null || v === undefined || v === '' ? 'empty' : String(v));

/** Boxes of these blocks the latest SOC changed. */
function lastChanged(blocks: SocBlock[]): number {
  const lc = S!.lastCh;
  if (!lc) return 0;
  let n = 0;
  for (const b of blocks) for (const c of b.rows.flat()) if (c.kind === 'value' && [c.key, ...(c.also ?? [])].some((k) => lc.from.has(k))) n++;
  return n;
}

function blocksHtml(blocks: SocBlock[], editable: boolean): string {
  const s = S!;
  const editing = editable && !!s.draft && !s.viewRecord;
  const own = editable && !s.viewRecord;
  const changed = editing ? new Map(markWindows(socDiff(s.base!, s.draft!), s.windows).map((c) => [c.key, c])) : new Map<string, SocChange>();
  const valueAttrs = (c: Extract<SocCell, { kind: 'value' }>, base: string[]): string => {
    const ch = changed.get(c.key);
    const cls = base.slice();
    if (!c.value) cls.push('na');
    if (c.flag && c.flag[0] !== 'AUTO') cls.push('f-' + c.flag[0]);
    // greyed like the press greys a field it does not use
    if (c.note && /\boff\b/i.test(c.note)) cls.push('off');
    if (ch) cls.push(ch.outOfWindow ? 'oow' : 'chg');
    const inh = own && !ch ? [c.key, ...(c.also ?? [])].map((k) => s.carry[k]).find(Boolean) : '';
    if (inh) cls.push('inh');
    if (editing && c.key) cls.push('ed');
    if (c.conflict) cls.push('cf');
    // changed by the latest SOC (not while editing: then the edit's own changes are marked)
    const lcKey = own && !editing && s.lastCh ? [c.key, ...(c.also ?? [])].find((k) => s.lastCh!.from.has(k)) : undefined;
    const lc = lcKey !== undefined ? `Changed in the latest SOC (${s.lastCh!.at}): was ${fmtWas(s.lastCh!.from.get(lcKey))}` : '';
    if (lc) cls.push('lc');
    const note = !c.note
      ? ''
      : /^truncated$/i.test(c.note)
        ? 'Text cut off on the press screen'
        : /\boff\b/i.test(c.note)
          ? `Not in use on the press (${c.note})`
          : c.note;
    const from = inh ? `Not on the latest photos — from the ${inh}` : '';
    const cf = c.conflict ? `Different values stored for this box (review): ${c.conflict.join(' / ')}` : '';
    const tip = [c.id ?? '', c.key ? labelOf(c.key) : '', c.flag ? `${c.flag[0]}: ${c.flag[1]}` : '', note, ch ? `was ${ch.from ?? '—'}` : '', lc, from, cf].filter(Boolean).join('\n');
    return `class="${cls.join(' ')}"${c.id ? ` data-id="${escapeHtml(c.id)}"` : ''}${inh && !editing ? ` data-inh="${escapeHtml(from)}"` : ''}${lc ? ` data-lc="${escapeHtml(lc)}"` : ''}${editing && c.key ? ` data-k="${escapeHtml(c.key)}"${c.also?.length ? ` data-also="${escapeHtml(c.also.join('\n'))}"` : ''}` : ''} title="${escapeHtml(tip)}"`;
  };
  const cellHtml = (c: SocCell): string => {
    if (c.kind === 'empty' || c.kind === 'span') return '<td></td>';
    if (c.kind === 'head') return `<td class="h">${escapeHtml(c.text)}</td>`;
    if (c.kind === 'label') return `<td class="l">${escapeHtml(c.text)}</td>`;
    return `<td ${valueAttrs(c, ['v'])}>${escapeHtml(c.value) || '&nbsp;'}${c.unit && c.value ? `<span class="u">${escapeHtml(c.unit)}</span>` : ''}</td>`;
  };
  return blocks
    .map((b) => {
      if (b.dev === 'dme') {
        const mods = b.rows
          .map((row) => {
            const lab = row[0].kind === 'label' ? row[0].text : '';
            const c = row[1];
            if (c.kind !== 'value') return '';
            const on = c.value !== '' && Number(c.value) !== 0;
            return `<div ${valueAttrs(c, ['soc-mod'])}><div class="lab">${escapeHtml(lab.toUpperCase())}</div><div class="seg${on ? '' : ' off'}">${on ? escapeHtml(c.value) : '---'}</div><div class="sw"><span><i class="${on ? 'on' : ''}"></i>HEAT</span><span><i class="${on ? '' : 'on'}"></i>OFF</span><span>°C</span></div></div>`;
          })
          .join('');
        return `<div class="soc-dev soc-dev-dme"><div class="soc-dev-h">${escapeHtml(b.title)}</div><div class="soc-rack">${mods}</div><p class="soc-dev-n">A zone showing --- has no setting on this standard: off, or not written down — check the controller. One DME controller per press; zone numbers are wired per press.</p></div>`;
      }
      if (b.dev === 'robot') {
        const items = b.rows
          .map((row) => {
            const lab = row[0].kind === 'label' ? row[0].text : '';
            const c = row[1];
            if (c.kind !== 'value') return '';
            const st = !c.value ? 'miss' : /^(enabled?|on|yes)$/i.test(c.value) ? 'en' : /^(disabled?|off|no)$/i.test(c.value) ? 'dis' : '';
            return `<div class="dl">${escapeHtml(lab)}</div><div ${valueAttrs(c, ['dv', st])}>${escapeHtml(c.value) || '—'}</div>`;
          })
          .join('');
        const none = b.rows.every((row) => row[1].kind !== 'value' || !row[1].value);
        return `<div class="soc-dev soc-dev-panel"><div class="pvhead">${escapeHtml(b.title)}</div><div class="di">${items}</div>${
          none ? '<p class="soc-dev-n">Robot cell setup not recorded yet — photograph the robot setup screen with the press screens.</p>' : ''
        }</div>`;
      }
      // a cell followed by `<` cells spans their columns (one HMI box over several stages)
      const rowHtml = (row: SocCell[]): string =>
        row
          .map((c, i) => {
            if (c.kind === 'span') return '';
            let n = 1;
            while (row[i + n]?.kind === 'span') n++;
            const td = cellHtml(c);
            return n > 1 ? td.replace('<td', `<td colspan="${n}"`) : td;
          })
          .join('');
      const rows = b.rows.map((row) => '<tr>' + rowHtml(row) + '</tr>').join('');
      const dev = (b.dev ? ` soc-dev soc-dev-${b.dev}` : '') + (b.plain ? ' soc-plain' : '');
      // the block's width on the press screen, in twelfths (layouts' span)
      const sp = b.dev ? 12 : Math.min(12, Math.max(2, Math.round(b.span || 6)));
      return `<div class="soc-blk${dev}${sp === 12 ? ' w' : ''}" style="--sp:${sp}">${b.title ? `<div class="soc-bt">${escapeHtml(b.title)}</div>` : ''}${
        rows ? `<table>${rows}</table>` : '<p class="soc-dev-n">Nothing recorded for this device on this standard.</p>'
      }</div>`;
    })
    .join('');
}

/** Special instructions added, changed or removed in Edit. */
function insChanges(): SocInstruction[] {
  const s = S!;
  if (!s.insDraft) return [];
  const was = new Map(s.bundle!.instructions.map((i) => [i.title, JSON.stringify(i)]));
  return s.insDraft.filter((i) => !i.title || was.get(i.title) !== JSON.stringify(i));
}

function editBar(): string {
  const s = S!;
  const n = socDiff(s.base!, s.draft!).length + insChanges().length;
  const approve = isSupervisor() && !!s.base && (s.base.status !== 'Approved' || !s.base.id);
  const label =
    s.pending.type === 'CrossPress'
      ? `Setting from ${escapeHtml(s.pending.crossPress?.fromPress ?? '')} — check, then save`
      : s.pending.type === 'AIRead'
        ? 'AI reading applied — check each value, then save'
        : s.pending.type === 'Revert'
          ? 'Older version restored — check, then save'
          : 'Tap a value or an instruction to change it · double-tap a device to switch it on or off';
  const go = n || s.pending.type === 'CrossPress' || s.pending.type === 'Revert' || approve;
  return `<div class="soc-editbar"><span class="soc-eb-t">${label}</span><span class="soc-eb-n"><b>${n}</b> change${n === 1 ? '' : 's'}</span>
    <button type="button" class="btn-ghost-big" data-cancel>Cancel</button>
    <button type="button" class="btn-save" data-review ${go ? '' : 'disabled'}>${!n && approve && s.pending.type === 'Adjust' ? 'Approve…' : 'Save…'}</button></div>`;
}

/** What changed and when, the digitised records, and a search over every record (any press). */
function historyTab(): string {
  const s = S!;
  if (s.viewRecord) return recordView(s.viewRecord);
  const evs = s.bundle!.events.filter((e) => e.type !== 'Reason');
  const why = reasonsOf(s.bundle!.events);
  const sv = isSupervisor();
  const rows = evs
    .map((e) => {
      const ch = e.changes.slice(0, 40).map((c) => `<li><code>${escapeHtml(labelOf(c.key))}</code> ${escapeHtml(String(c.from ?? '—'))} → <b>${escapeHtml(String(c.to ?? '—'))}</b>${c.reason ? ` <i>(${escapeHtml(c.reason)})</i>` : ''}</li>`).join('');
      const cond = [
        e.airTemp !== null ? `${e.airTemp}°C` : '',
        e.rh !== null ? `${e.rh}% RH` : '',
        e.towerWaterTemp !== null ? `tower ${e.towerWaterTemp}°C` : '',
        e.material ? escapeHtml(e.material) : '',
        e.firstOff ? `first-off ${escapeHtml(e.firstOff)}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      const restore = sv && e.snapshot && e.press === s.route.press ? `<button type="button" class="soc-mini" data-restore="${escapeHtml(e.id)}">Restore this version</button>` : '';
      return `<details class="soc-ev soc-ev-${escapeHtml(e.type.toLowerCase())}"><summary><span class="soc-ev-at">${escapeHtml(e.at.replace('T', ' ').slice(0, 16))}</span>
        <span class="soc-ev-type">${escapeHtml(e.type)}</span> ${escapeHtml(e.press)}${e.partNum ? ` · ${escapeHtml(e.partNum)}` : ''}${e.revTo ? ` · r${e.revTo}` : ''}
        · ${escapeHtml(e.setBy || e.spUser || '')}${e.shift ? ` · ${escapeHtml(e.shift)}` : ''}${e.jobNumber ? ` · ${escapeHtml(e.jobNumber)}` : ''}
        ${e.needsApproval ? '<span class="soc-flag">needs approval</span>' : ''}${e.state !== 'Done' ? `<span class="soc-flag">${escapeHtml(e.state)}</span>` : ''}</summary>
        ${cond ? `<div class="soc-mu">${cond}</div>` : ''}${e.reason ? `<div>${escapeHtml(e.reason)}</div>` : ''}${
          e.type === 'AIRead' && why.get(e.id) ? `<div>Why: <b>${escapeHtml([why.get(e.id)!.code, why.get(e.id)!.text].filter(Boolean).join(' — '))}</b> (${escapeHtml(why.get(e.id)!.by)})</div>` : ''
        }${e.note ? `<div class="soc-note">${escapeHtml(e.note)}</div>` : ''}
        ${ch ? `<ul class="soc-ch">${ch}</ul>` : ''}${e.changes.length > 40 ? `<div class="soc-mu">… ${e.changes.length - 40} more</div>` : ''}${restore}</details>`;
    })
    .join('');
  const legacy = s.legacyNotes.length
    ? `<details class="soc-legacy"><summary>Older SOC notes (Die page) — ${s.legacyNotes.length}</summary><ul>${s.legacyNotes.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul></details>`
    : '';
  const recs = s.bundle!.records
    .map((r) => `<li><button type="button" class="soc-link" data-open-rec="${escapeHtml(r.recordId)}">${escapeHtml(r.date || '—')}${r.setBy ? ` · ${escapeHtml(r.setBy)}` : ''}${r.product ? ` · ${escapeHtml(r.product)}` : ''} ${devChips(r)}</button></li>`)
    .join('');
  const res = s.search.results
    .map(
      (r) => `<li><button type="button" class="soc-link" data-open-rec="${escapeHtml(r.recordId)}"><b>${escapeHtml(r.die)}</b> · ${escapeHtml(r.press)}${
        r.retired ? ' <span class="soc-ret-chip">scrapped</span>' : ''
      } · ${escapeHtml(r.date || '—')} · ${escapeHtml(r.product)} ${devChips(r)}</button></li>`,
    )
    .join('');
  return `<section class="soc-hist">
    ${photoHistory()}
    <form class="soc-search" data-search-form role="search"><input type="search" name="q" value="${escapeHtml(s.search.q)}" placeholder="Search records: die, product, press…" autocomplete="off" aria-label="Search records">
      <button type="submit" class="btn-load">Search</button></form>
    ${s.search.busy ? '<p class="soc-mu">Searching…</p>' : res ? `<div class="soc-h">Found ${s.search.results.length}</div><ul class="soc-results">${res}</ul>` : ''}
    <div class="soc-h">Changes</div>${rows || '<p class="soc-mu">No changes recorded in the MES yet.</p>'}${legacy}
    <div class="soc-h">Records on ${escapeHtml(s.route.press)}</div><ul class="soc-recs">${recs || '<li class="soc-mu">none</li>'}</ul></section>`;
}

const PHOTO_SCOPES: Array<{ scope: SocPhotoScope; label: string; title: (r: SocRoute) => string }> = [
  { scope: 'press', label: 'By machine', title: (r) => `Every die photographed on ${r.press}` },
  { scope: 'item', label: 'By item', title: (r) => `Die ${socDieKey(r.die)} on every press` },
  { scope: 'job', label: 'By job', title: (r) => (r.job ? `Job ${r.job}` : 'No job on this page') },
];

/** How long a list of photo links is used before it is read again. */
const PHOTO_LINKS_TTL_MS = 2 * 60_000;

const photoKey = (s: State): string => `${s.photoScope}|${s.route.press}|${socDieKey(s.route.die)}|${s.route.job}`;

/**
 * The SOC photos kept in PMDSOC/Photos, as links — by machine (this press),
 * by item (this die, every press) or by job — newest first. A link opens its
 * photos to swipe through. Read when shown; kept two minutes.
 */
function photoHistory(): string {
  const s = S!;
  if (!s.dal.listSocReads || !s.dal.listSocPhotos) return '';
  const r = s.route;
  const tabs = PHOTO_SCOPES.map(
    (p) =>
      `<button type="button" class="${p.scope === s.photoScope ? 'on' : ''}" data-photo-scope="${p.scope}" title="${escapeHtml(p.title(r))}"${
        p.scope === 'job' && !r.job ? ' disabled' : ''
      }>${p.label}</button>`,
  ).join('');
  const what = PHOTO_SCOPES.find((p) => p.scope === s.photoScope)!.title(r);
  const held = s.photoLinks && s.photoLinks.key === photoKey(s) ? s.photoLinks : null;
  const list = !held || (!held.links && !held.failed)
    ? '<p class="soc-mu">Reading the photo folders…</p>'
    : held.failed
      ? '<p class="soc-mu">The photo list could not be read — try ↻.</p>'
      : held.links!.length
        ? `<ul class="soc-plinks">${held.links!.map((l, i) => photoLinkRow(l, i)).join('')}</ul>`
        : '<p class="soc-mu">No SOC photos here yet.</p>';
  return `<div class="soc-h soc-ph-head">SOC photos <span class="soc-tabs soc-ph-tabs">${tabs}</span>
      <button type="button" class="soc-mini soc-ph-reload" data-photo-reload title="Read the photo folders again">↻</button></div>
    <p class="soc-mu soc-ph-what">${escapeHtml(what)}${held?.links ? ` · ${held.links.length} batch${held.links.length === 1 ? '' : 'es'}` : ''}</p>
    ${list}`;
}

/** " (Black)": the part's ActualColor after its item number, so the batch is found by colour too. */
function partColour(part: string): string {
  const c = S!.partColours[part.trim().toUpperCase()];
  return c ? ` (${c})` : '';
}

function photoLinkRow(l: SocPhotoLink, i: number): string {
  const s = S!;
  const bits = [
    l.at,
    s.photoScope === 'item' ? l.press : `die ${l.die}`,
    l.jobNumber,
    l.shift,
    l.setter,
    l.partNum && s.photoScope !== 'job' ? l.partNum + partColour(l.partNum) : '',
  ].filter(Boolean);
  const src = l.source === 'operator' ? 'operator 📷' : l.source === 'folder' ? 'folder' : l.source === 'manual' ? 'lookup page' : 'SOC';
  return `<li><button type="button" class="soc-link" data-photo-link="${i}" title="${escapeHtml(l.folder)}">📷 ${escapeHtml(bits.join(' · '))}${
    l.photos !== null ? ` · <b>${l.photos}</b> photo${l.photos === 1 ? '' : 's'}` : ''
  } <span class="soc-ph-src">${src}</span></button></li>`;
}

/** Read the links of the scope shown, unless a recent read holds them. */
async function loadPhotoLinks(): Promise<void> {
  const s = S;
  if (!s || s.tab !== 'history' || s.viewRecord || !s.dal.listSocReads) return;
  const key = photoKey(s);
  const held = s.photoLinks;
  if (held && held.key === key && (held.reading || Date.now() - held.at < PHOTO_LINKS_TTL_MS)) return;
  const filter = socPhotoFilter(s.photoScope, { press: s.route.press, die: s.route.die, job: s.route.job });
  // The links shown stay usable while they are read again.
  s.photoLinks = { key, at: Date.now(), links: held?.key === key ? held.links : null, failed: false, reading: true };
  let next: State['photoLinks'];
  try {
    const [reads, folders] = await Promise.all([
      filter ? s.dal.listSocReads(filter) : Promise.resolve([]),
      s.photoScope === 'item' && s.dal.listSocPhotoFolders ? s.dal.listSocPhotoFolders(s.route.die).catch(() => []) : Promise.resolve([]),
    ]);
    next = { key, at: Date.now(), links: socPhotoLinks(reads, folders), failed: false, reading: false };
  } catch {
    next = { key, at: Date.now(), links: null, failed: true, reading: false };
  }
  if (S !== s || photoKey(s) !== key) return;
  s.photoLinks = next;
  if (s.tab === 'history' && !s.viewRecord) paint();
}

/**
 * One batch's photos, full screen: swipe (or ‹ ›, the arrow keys) for the
 * next, the strip below to jump, ✕ or Escape to close.
 */
async function openPhotoViewer(link: SocPhotoLink): Promise<void> {
  const s = S!;
  closePhotoViewer();
  const box = document.createElement('div');
  box.className = 'soc-viewer';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', 'SOC photos');
  const title = [link.at, link.press, `die ${link.die}`, link.jobNumber, link.shift, link.setter].filter(Boolean).join(' · ');
  const folderUrl = s.dal.socFolderUrl?.(link.folder) ?? '';
  box.innerHTML = `<div class="soc-vw-bar"><span class="soc-vw-title">${escapeHtml(title)}</span><span class="soc-vw-n" data-vw-n></span>
    ${folderUrl ? `<a class="soc-vw-open" href="${escapeHtml(folderUrl)}" target="_blank" rel="noopener" title="${escapeHtml(link.folder)}">Folder ↗</a>` : ''}
    <a class="soc-vw-open" data-vw-open target="_blank" rel="noopener" title="Open the photo on its own (zoom)">Open ↗</a>
    <button type="button" class="soc-vw-x" data-vw-close aria-label="Close">✕</button></div>
    <div class="soc-vw-stage" data-vw-stage><p class="soc-vw-msg">Reading the photos…</p></div>
    <div class="soc-vw-strip" data-vw-strip></div>`;
  // Beside #app, inside the SharePoint page's full-screen layer: on the body
  // it sat under that layer (z-index 2147483000) and opened unseen.
  const app = document.getElementById('app');
  (app?.parentElement ?? document.body).appendChild(box);
  viewer = { box, onKey: () => undefined };
  const close = (): void => closePhotoViewer();
  box.querySelector('[data-vw-close]')!.addEventListener('click', close);

  let photos: Array<{ name: string; url: string }> = [];
  let failed = '';
  try {
    photos = await s.dal.listSocPhotos!(link.folder);
  } catch (e) {
    failed = (e as Error).message;
  }
  if (!viewer || viewer.box !== box) return;
  const stage = box.querySelector<HTMLElement>('[data-vw-stage]')!;
  if (!photos.length) {
    stage.innerHTML = `<p class="soc-vw-msg">${failed ? `The folder could not be read (${escapeHtml(failed)}).` : 'No photos found in this folder.'}<br>${escapeHtml(link.folder)}${
      folderUrl ? `<br><a class="soc-vw-open" href="${escapeHtml(folderUrl)}" target="_blank" rel="noopener">Open the folder in SharePoint ↗</a>` : ''
    }</p>`;
    return;
  }
  const strip = box.querySelector<HTMLElement>('[data-vw-strip]')!;
  strip.innerHTML = photos
    .map((p, i) => `<button type="button" data-vw-go="${i}" title="${escapeHtml(p.name)}"><img src="${escapeHtml(p.url)}" alt="" loading="lazy"></button>`)
    .join('');
  stage.innerHTML = `<button type="button" class="soc-vw-nav prev" data-vw-step="-1" aria-label="Previous photo">‹</button>
    <img class="soc-vw-img" data-vw-img alt="" draggable="false">
    <button type="button" class="soc-vw-nav next" data-vw-step="1" aria-label="Next photo">›</button>`;
  const img = stage.querySelector<HTMLImageElement>('[data-vw-img]')!;
  const miss = document.createElement('p');
  miss.className = 'soc-vw-msg soc-vw-miss';
  miss.hidden = true;
  stage.appendChild(miss);
  img.addEventListener('error', () => {
    img.hidden = true;
    miss.hidden = false;
    miss.innerHTML = `${escapeHtml(photos[at]?.name ?? '')} could not be shown here — <a class="soc-vw-open" href="${escapeHtml(photos[at]?.url ?? '')}" target="_blank" rel="noopener">open it ↗</a>`;
  });
  img.addEventListener('load', () => {
    img.hidden = false;
    miss.hidden = true;
  });
  let at = 0;
  const show = (i: number): void => {
    at = stepPhoto(i, 0, photos.length);
    const p = photos[at];
    img.src = p.url;
    img.alt = p.name;
    box.querySelector<HTMLAnchorElement>('[data-vw-open]')!.href = p.url;
    box.querySelector('[data-vw-n]')!.textContent = `${at + 1} / ${photos.length} · ${p.name}`;
    strip.querySelectorAll('button').forEach((b, j) => b.classList.toggle('on', j === at));
    strip.children[at]?.scrollIntoView({ block: 'nearest', inline: 'center' });
    // the neighbours, so a swipe shows the next photo at once
    for (const d of [1, -1]) new Image().src = photos[stepPhoto(at, d, photos.length)].url;
  };
  stage.querySelectorAll<HTMLElement>('[data-vw-step]').forEach((b) =>
    b.addEventListener('click', () => show(stepPhoto(at, Number(b.dataset.vwStep), photos.length))),
  );
  strip.querySelectorAll<HTMLElement>('[data-vw-go]').forEach((b) => b.addEventListener('click', () => show(Number(b.dataset.vwGo))));
  // Swipe: a mostly-sideways drag of 40 px or more turns the page.
  let start: { x: number; y: number } | null = null;
  img.addEventListener('pointerdown', (e) => {
    start = { x: e.clientX, y: e.clientY };
  });
  img.addEventListener('pointerup', (e) => {
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    start = null;
    if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy)) show(stepPhoto(at, dx < 0 ? 1 : -1, photos.length));
  });
  img.addEventListener('pointercancel', () => {
    start = null;
  });
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'ArrowRight') show(stepPhoto(at, 1, photos.length));
    else if (e.key === 'ArrowLeft') show(stepPhoto(at, -1, photos.length));
    else if (e.key === 'Escape') close();
    else return;
    e.preventDefault();
  };
  document.addEventListener('keydown', onKey);
  viewer.onKey = onKey;
  show(0);
}

let viewer: { box: HTMLElement; onKey: (e: KeyboardEvent) => void } | null = null;

function closePhotoViewer(): void {
  if (!viewer) return;
  document.removeEventListener('keydown', viewer.onKey);
  viewer.box.remove();
  viewer = null;
}

function recordView(r: SocRecord): string {
  const s = S!;
  const here = r.press === s.route.press;
  return `<section class="soc-recview"><div class="soc-recbar"><button type="button" class="btn-ghost-big" data-close-rec>← Back</button>
    <div><b>${escapeHtml(r.recordId)}</b><div class="soc-mu">${escapeHtml(r.press)}${r.retired ? ' (scrapped)' : ''} · ${escapeHtml(r.date || '—')} · ${escapeHtml(r.kind)}${
      r.setBy ? ' · ' + escapeHtml(r.setBy) : ''
    } · ${escapeHtml(r.product)}${r.material ? ' · ' + escapeHtml(r.material) : ''}</div></div>
    <button type="button" class="btn-primary-big" data-use-rec="${escapeHtml(r.recordId)}">${here ? 'Start from this record' : `Use on ${escapeHtml(s.route.press)}…`}</button></div>
    ${r.notes ? `<details class="soc-mu"><summary>Notes</summary><pre>${escapeHtml(r.notes)}</pre></details>` : ''}
    ${s.layouts ? siPanel({ here: [], other: [] }, screenModel(r, r.press).notes, r.press) : ''}
    ${screens(r, r.press, false)}</section>`;
}

function photosTab(): string {
  const s = S!;
  const list = photoChecklist(s.route.press, !!s.layouts && robotOn(s.layouts, s.route.press, localIso(new Date()).slice(0, 10)));
  const q = s.queue;
  const status = q && (q.waiting || q.read)
    ? `<p class="soc-qline">${q.waiting + q.read} batch${q.waiting + q.read === 1 ? '' : 'es'} being read — the setting updates by itself when the reading is ready.</p>`
    : '';
  return `<section class="soc-photos">${status}<p>Photograph each screen of <b>${escapeHtml(s.route.press)}</b> and the hot runner, gas and robot screens the die uses. The newest photos become the setting; screens not photographed keep the earlier values. This page picks up the reading by itself.</p>
    <ol class="soc-check">${list.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ol>
    <label class="btn-primary-big soc-file">📷 Add photos<input type="file" accept="image/*" capture="environment" multiple data-photo-input hidden></label>
    <div class="soc-thumbs">${s.photos.map((p, i) => `<figure><img src="${p}" alt=""><button type="button" data-photo-del="${i}">✕</button></figure>`).join('')}</div>
    ${s.photos.length ? `<button type="button" class="btn-save" data-photo-upload>Send ${s.photos.length} photo(s) for reading</button>` : ''}
    <div class="soc-h">Batches of this die</div><div data-batches class="soc-mu">…</div></section>`;
}

// ---- wiring --------------------------------------------------------------

function wire(): void {
  const s = S!;
  const q = <T extends HTMLElement>(sel: string): T | null => s.host.querySelector<T>(sel);
  const all = (sel: string): HTMLElement[] => [...s.host.querySelectorAll<HTMLElement>(sel)];
  all('[data-tab]').forEach((b) =>
    b.addEventListener('click', () => {
      s.tab = b.dataset.tab as Tab;
      s.viewRecord = null;
      paint();
    }),
  );
  all('[data-page]').forEach((b) =>
    b.addEventListener('click', () => {
      // a device tab: a second tap within DOUBLE_TAP_MS switches the device on or off
      const dev = b.dataset.dev as SocDeviceKey | undefined;
      const now = Date.now();
      if (dev && lastTap.dev === dev && now - lastTap.at < DOUBLE_TAP_MS) {
        lastTap.dev = '';
        toggleDevice(dev);
        return;
      }
      lastTap.dev = dev ?? '';
      lastTap.at = now;
      if (b.classList.contains('off')) {
        toast(`${SOC_DEVICE_NAMES[dev!]} is not used on this die — double-tap to use it`);
        return;
      }
      s.page = Number(b.dataset.page);
      paint();
    }),
  );
  all('.ed[data-k]').forEach((td) => td.addEventListener('click', () => editCell(td.dataset.k!, td.dataset.also ? td.dataset.also.split('\n') : [])));
  all('[data-inh]').forEach((td) => td.addEventListener('click', () => toast(td.dataset.inh!)));
  all('[data-lc]:not([data-inh])').forEach((td) => td.addEventListener('click', () => toast(td.dataset.lc!)));
  all('[data-si]').forEach((b) => b.addEventListener('click', () => editInstruction(Number(b.dataset.si))));
  q('[data-si-add]')?.addEventListener('click', () => editInstruction(-1));
  q('[data-revq]')?.addEventListener('click', () => openReviewQueue());
  q('[data-devmove]')?.addEventListener('click', (ev) => {
    const from = (ev.currentTarget as HTMLElement).dataset.devmove as 'dme' | 'heat';
    const to = from === 'dme' ? 'heat' : 'dme';
    const page = screenModel(s.draft!, s.route.press).aux.find((a) => a.aux === from);
    if (!page || !s.draft) return;
    const ch = deviceMoveChanges(s.draft, page.blocks, to);
    if (!ch.length) return;
    s.draft = applyChanges(s.draft, ch);
    // the values are now on the other device's page: show it
    const turnedOff = s.draft.equip?.on?.[to] === false;
    if (turnedOff) s.draft = applyChanges(s.draft, [{ key: equipKey(to), from: 'No', to: 'Yes' }]);
    toast(`Moved to ${SOC_DEVICE_NAMES[to]} — press Save… to keep it`);
    paint();
  });
  q('[data-edit]')?.addEventListener('click', () => {
    startEdit();
    paint();
  });
  q('[data-cancel]')?.addEventListener('click', () => {
    if ((socDiff(s.base!, s.draft!).length || insChanges().length) && !confirm('Drop the changes?')) return;
    void load().then(paint);
  });
  q('[data-review]')?.addEventListener('click', () => {
    if (!socDiff(s.base!, s.draft!).length && insChanges().length && s.pending.type === 'Adjust') return openInstructionSave();
    if (s.pending.type === 'Approve') s.pending = freshPending();
    if (!socDiff(s.base!, s.draft!).length && !insChanges().length && s.pending.type === 'Adjust') s.pending = { ...freshPending(), type: 'Approve' };
    openSaveDialog();
  });
  q<HTMLFormElement>('[data-search-form]')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = (e.currentTarget as HTMLFormElement).querySelector<HTMLInputElement>('input[name=q]')!.value;
    void runSearch(v);
  });
  all('[data-open-rec]').forEach((b) => b.addEventListener('click', () => void openRecord(b.dataset.openRec!)));
  q('[data-close-rec]')?.addEventListener('click', () => {
    s.viewRecord = null;
    paint();
  });
  q('[data-use-rec]')?.addEventListener('click', () => useRecord(s.viewRecord!));
  all('[data-restore]').forEach((b) => b.addEventListener('click', () => restoreVersion(b.dataset.restore!)));
  q('[data-why]')?.addEventListener('click', openWhy);
  q<HTMLInputElement>('[data-photo-input]')?.addEventListener('change', (e) => void addPhotos((e.target as HTMLInputElement).files));
  all('[data-photo-del]').forEach((b) =>
    b.addEventListener('click', () => {
      s.photos.splice(Number(b.dataset.photoDel), 1);
      paint();
    }),
  );
  q('[data-photo-upload]')?.addEventListener('click', () => void uploadPhotos());
  all('[data-photo-scope]').forEach((b) =>
    b.addEventListener('click', () => {
      s.photoScope = b.dataset.photoScope as SocPhotoScope;
      paint();
    }),
  );
  q('[data-photo-reload]')?.addEventListener('click', () => {
    s.photoLinks = null; // the paint reads them again
    paint();
  });
  all('[data-photo-link]').forEach((b) =>
    b.addEventListener('click', () => {
      const link = s.photoLinks?.links?.[Number(b.dataset.photoLink)];
      if (link) void openPhotoViewer(link);
    }),
  );
}

function startEdit(): void {
  const s = S!;
  s.draft = JSON.parse(JSON.stringify(s.base)) as SocStandard;
  s.insDraft = JSON.parse(JSON.stringify(s.bundle!.instructions)) as SocInstruction[];
  s.reasons = {};
  if (s.pending.type === 'Approve') s.pending = freshPending();
}

const DOUBLE_TAP_MS = 450;
const lastTap = { dev: '', at: 0 };

/** In use ⇄ not used, for this die on this press: a change like any value (saved, in History).
 *  From the plain view it starts Edit. */
function toggleDevice(d: SocDeviceKey): void {
  const s = S!;
  if (!s.base || s.viewRecord) return;
  if (!s.draft) startEdit();
  const inUse = s.draft!.equip?.on?.[d] ?? devicePages(s.draft!, false).has(d);
  const was = s.draft!.equip?.on?.[d];
  s.draft = applyChanges(s.draft!, [{ key: equipKey(d), from: was === undefined ? null : was ? 'Yes' : 'No', to: inUse ? 'No' : 'Yes' }]);
  if (inUse) s.page = 0;
  toast(`${SOC_DEVICE_NAMES[d]}: ${inUse ? 'not used' : 'in use'} — save to keep it`);
  paint();
}

const SI_PRI = ['MUST', 'CHECK', 'INFO'] as const;

/** Change, remove or (at = -1) add a special instruction. */
function editInstruction(at: number): void {
  const s = S!;
  const list = s.insDraft!;
  const cur: SocInstruction =
    at >= 0
      ? list[at]
      : { title: '', die: s.route.die, press: s.route.press, partNum: '', priority: 'MUST', category: 'Setup', instruction: '', source: 'MES', date: '', active: true };
  const cat = siCat(cur.category);
  const mc = openModal(`<form class="soc-modal soc-si-form" data-si-form><h3>${at >= 0 ? 'Special instruction' : 'Add special instruction'}</h3>
    <textarea name="text" rows="3" class="soc-input" placeholder="What the setter must do or check" required>${escapeHtml(cur.instruction)}</textarea>
    <fieldset class="soc-seg"><legend>Priority</legend>${SI_PRI.map((p) => `<label><input type="radio" name="pri" value="${p}" ${cur.priority === p ? 'checked' : ''}><span>${p}</span></label>`).join('')}</fieldset>
    <fieldset class="soc-seg"><legend>Group</legend>${SI_CATS.map((c) => `<label><input type="radio" name="cat" value="${c}" ${cat === c ? 'checked' : ''}><span>${c}</span></label>`).join('')}</fieldset>
    <fieldset class="soc-seg"><legend>Applies on</legend>
      <label><input type="radio" name="press" value="${escapeHtml(s.route.press)}" ${cur.press ? 'checked' : ''}><span>${escapeHtml(cur.press || s.route.press)}</span></label>
      <label><input type="radio" name="press" value="" ${cur.press ? '' : 'checked'}><span>Every press</span></label></fieldset>
    ${s.route.part ? `<label class="soc-chk"><input type="checkbox" name="part" ${cur.partNum ? 'checked' : ''}> Only part ${escapeHtml(s.route.part)}</label>` : ''}
    <div class="soc-modal-btns">${at >= 0 ? '<button type="button" class="btn-ghost-big soc-del" data-del>Remove</button>' : ''}<button type="button" class="btn-ghost-big" data-x>Cancel</button><button type="submit" class="btn-primary-big">OK</button></div></form>`);
  mc.querySelector('[data-x]')!.addEventListener('click', closeModal);
  mc.querySelector('[data-del]')?.addEventListener('click', () => {
    closeModal();
    if (cur.title) list[at] = { ...cur, active: false };
    else list.splice(at, 1);
    paint();
  });
  mc.querySelector<HTMLFormElement>('[data-si-form]')!.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget as HTMLFormElement);
    const text = String(f.get('text') ?? '').trim();
    if (!text) return;
    const next: SocInstruction = {
      ...cur,
      instruction: text,
      priority: String(f.get('pri') || 'INFO'),
      category: String(f.get('cat') || 'Setup'),
      press: String(f.get('press') ?? ''),
      partNum: f.get('part') === 'on' ? s.route.part : '',
    };
    closeModal();
    if (at >= 0) list[at] = next;
    else list.push(next);
    paint();
  });
}

const REVIEW_WHY: Record<SocReviewItem['reason'], string> = {
  'unknown-id': 'box ID not on this template',
  'other-press-id': 'box ID of another press',
  ambiguous: 'name fits several boxes',
  unmapped: 'no box has this name',
  'unmapped-column': 'column with no box on this press',
  'device-unmapped': 'device value with no box',
  conflict: 'different values for one box',
};

/** The review queue of the shown setting: every value the press's template does not place (never on a screen). */
function openReviewQueue(): void {
  const s = S!;
  const std = s.viewRecord ?? s.draft ?? s.base;
  if (!std || !s.layouts) return;
  const press = s.viewRecord?.press ?? s.route.press;
  const model = screenModel(std, press);
  const { review } = model;
  // A record from the search is read-only; the die's own setting can be resolved.
  const act = !s.viewRecord && !!s.base;
  const boxes = act ? boxChoices(model.shown, model.pages.map((p) => (p.title ?? p.tab).replace(/\n/g, ' '))) : [];
  const rows = review
    .map((r, i) => {
      const what = `<td>${escapeHtml(r.key.startsWith('ms:') ? r.key.slice(3) : r.key)}</td><td><b>${escapeHtml(r.value)}</b>${r.unit ? ' ' + escapeHtml(r.unit) : ''}</td><td>${escapeHtml(REVIEW_WHY[r.reason])}${
        r.candidates?.length ? ': ' + escapeHtml(r.candidates.join(', ')) : ''
      }${r.detail ? `<div class="soc-mu">${escapeHtml(r.detail)}</div>` : ''}</td>`;
      if (!act) return `<tr>${what}</tr>`;
      const fix =
        r.reason === 'conflict'
          ? `<button type="button" class="btn-ghost-big" data-rq-pick="${i}" title="Choose which value the box keeps">Choose value</button>`
          : r.reason === 'device-unmapped'
            ? ''
            : `<select data-rq-to="${i}" aria-label="Box to move it to"><option value="">Move to box…</option>${choicesFor(r, boxes)
                .map((b) => `<option value="${escapeHtml(b.key)}">${escapeHtml(b.label)}${b.id ? ` (${escapeHtml(b.id)})` : ''}${b.value ? ` — now ${escapeHtml(b.value)}` : ''}</option>`)
                .join('')}</select><button type="button" class="btn-ghost-big" data-rq-move="${i}">Move</button>`;
      const drop = r.reason === 'conflict' ? '' : `<button type="button" class="btn-ghost-big" data-rq-drop="${i}" title="Not a setting of this press, or read in error">Remove</button>`;
      return `<tr class="soc-rq-item">${what}</tr><tr class="soc-rq-row"><td colspan="3"><div class="soc-rq-act">${fix}${drop}</div></td></tr>`;
    })
    .join('');
  const mc = openModal(`<div class="soc-modal soc-revq-m"><h3>Review queue — ${escapeHtml(press)}</h3>
    <p class="soc-mu">Values of this setting that no box of the press's screen template takes: kept as read, not shown on the press screens.${
      act
        ? ' For each: <b>Move</b> it into the box it belongs to, <b>Remove</b> it if it is not a setting of this press (or was read in error), or leave it here. Each choice is a change like any other — press <b>Save…</b> afterwards to keep it (a supervisor approves there).'
        : ' Open the die\'s own setting to resolve them.'
    }</p>
    ${review.length ? `<table class="soc-chtab"><tr><th>Read as</th><th>Value</th><th>Why</th></tr>${rows}</table>` : '<p><b>Nothing left to review.</b></p>'}
    <div class="soc-modal-btns"><button type="button" class="btn-primary-big" data-x>${act && s.draft ? 'Done — Save next' : 'Close'}</button></div></div>`);
  mc.querySelector('[data-x]')!.addEventListener('click', () => {
    closeModal();
    paint();
  });
  const apply = (changes: SocChange[], msg: string): void => {
    if (!s.draft) startEdit();
    s.draft = applyChanges(s.draft!, changes);
    toast(`${msg} — press Save… to keep it`);
    paint();
    openReviewQueue();
  };
  mc.querySelectorAll<HTMLButtonElement>('[data-rq-move]').forEach((b) =>
    b.addEventListener('click', () => {
      const i = Number(b.dataset.rqMove);
      const key = mc.querySelector<HTMLSelectElement>(`[data-rq-to="${i}"]`)?.value ?? '';
      const target = boxes.find((x) => x.key === key);
      if (!target) return toast('Choose the box first', 'warn');
      apply(reviewMoveChanges(s.draft ?? s.base!, review[i], target), `Moved to ${target.label}`);
    }),
  );
  mc.querySelectorAll<HTMLButtonElement>('[data-rq-drop]').forEach((b) =>
    b.addEventListener('click', () => {
      const r = review[Number(b.dataset.rqDrop)];
      apply(reviewRemoveChanges(s.draft ?? s.base!, r), `Removed ${r.key.replace(/^ms:/, '')}`);
    }),
  );
  mc.querySelectorAll<HTMLButtonElement>('[data-rq-pick]').forEach((b) =>
    b.addEventListener('click', () => {
      const r = review[Number(b.dataset.rqPick)];
      const cell = model.shown.flat().flatMap((blk) => blk.rows.flat()).find((c) => c.kind === 'value' && c.key === r.key);
      closeModal();
      if (!s.draft) startEdit();
      paint();
      editCell(r.key, cell && cell.kind === 'value' ? cell.also ?? [] : []);
    }),
  );
}

/** `also`: screen names holding the same value as the column: kept equal to it. */
function editCell(key: string, also: string[] = []): void {
  const s = S!;
  const d = s.draft!;
  const cur = isMsKey(key) ? d.ms[key.slice(3)]?.[0] ?? '' : d.values[key] ?? '';
  const was = isMsKey(key) ? s.base!.ms[key.slice(3)]?.[0] ?? '' : s.base!.values[key] ?? '';
  const w = isMsKey(key) ? undefined : s.windows[key];
  const numeric = typeof cur === 'number' || (cur === '' && !!w);
  const mc = openModal(`<div class="soc-modal"><h3>${escapeHtml(labelOf(key))}</h3>
    <div class="soc-mu">Standard: <b>${escapeHtml(String(was === '' ? '—' : was))}</b>${w ? ` · usual on ${escapeHtml(s.route.press)}: ${w.lo} – ${w.hi} (${w.n} readings)` : ''}</div>
    <input class="soc-input" ${numeric ? 'inputmode="decimal"' : ''} value="${escapeHtml(String(cur))}" autofocus>
    <div class="soc-modal-btns"><button type="button" class="btn-ghost-big" data-x>Cancel</button><button type="button" class="btn-ghost-big" data-clear>Clear</button><button type="button" class="btn-primary-big" data-ok>OK</button></div></div>`);
  const input = mc.querySelector<HTMLInputElement>('input')!;
  setTimeout(() => input.select(), 30);
  const done = (val: string | null): void => {
    closeModal();
    if (val === null) return;
    const to = parseSocInput(val);
    s.draft = applyChanges(d, [
      { key, from: cur === '' ? null : cur, to },
      ...also.map((k) => (isMsKey(k) ? { key: k, from: d.ms[k.slice(3)]?.[0] ?? null, to: to === null ? null : String(to) } : { key: k, from: d.values[k] ?? null, to })),
    ]);
    paint();
  };
  mc.querySelector('[data-x]')!.addEventListener('click', () => done(null));
  mc.querySelector('[data-clear]')!.addEventListener('click', () => done(''));
  mc.querySelector('[data-ok]')!.addEventListener('click', () => done(input.value));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') done(input.value);
  });
}

async function runSearch(qv: string): Promise<void> {
  const s = S!;
  s.search = { q: qv, results: [], busy: true };
  paint();
  try {
    s.search.results = await s.dal.searchSocRecords!({ q: qv });
  } catch (e) {
    toast(`Search failed: ${(e as Error).message}`, 'err');
  }
  s.search.busy = false;
  paint();
}

async function openRecord(id: string): Promise<void> {
  const s = S!;
  let r = s.bundle!.records.find((x) => x.recordId === id) ?? s.search.results.find((x) => x.recordId === id) ?? null;
  if (!r) r = (await s.dal.searchSocRecords!({ q: id })).find((x) => x.recordId === id) ?? null;
  if (!r) return;
  s.viewRecord = r;
  s.tab = 'history';
  s.page = 0;
  paint();
}

function useRecord(r: SocRecord): void {
  const s = S!;
  const fresh = standardFromRecord(r, s.route.die, s.route.press, '', s.base?.equip ?? {});
  if (!s.base) {
    s.base = { ...fresh, values: {}, ms: {}, basisRecord: '' };
  }
  s.draft = { ...JSON.parse(JSON.stringify(s.base)), values: { ...fresh.values }, ms: { ...fresh.ms }, basisRecord: r.recordId, sheetDate: fresh.sheetDate, ...(fresh.fromPress ? { fromPress: fresh.fromPress } : {}) } as SocStandard;
  s.pending =
    r.press !== s.route.press
      ? { ...freshPending(), type: 'CrossPress', sourceRecord: r.recordId, crossPress: { fromPress: r.press, recordId: r.recordId, confirmed: false, reason: '' } }
      : { ...freshPending(), type: 'Setup', sourceRecord: r.recordId };
  s.insDraft ??= JSON.parse(JSON.stringify(s.bundle!.instructions)) as SocInstruction[];
  s.viewRecord = null;
  s.tab = 'setting';
  paint();
}

function restoreVersion(eventId: string): void {
  const s = S!;
  const e = s.bundle!.events.find((x) => x.id === eventId);
  if (!e?.snapshot || !s.base) return;
  s.draft = { ...JSON.parse(JSON.stringify(s.base)), values: { ...e.snapshot.values }, ms: { ...e.snapshot.ms } } as SocStandard;
  s.pending = { ...freshPending(), type: 'Revert', sourceRecord: eventId };
  s.insDraft ??= JSON.parse(JSON.stringify(s.bundle!.instructions)) as SocInstruction[];
  s.tab = 'setting';
  paint();
}

// ---- save ----------------------------------------------------------------

const REASONS = ['Start-up', 'Quality problem', 'Material change', 'Cycle time', 'Correction of the record', 'Trial', 'Other'];

function personOptions(list: Operator[], selected: string): string {
  const names = [...new Set(list.map((o) => o.operatorName))].sort();
  if (selected && !names.includes(selected)) names.unshift(selected);
  return `<option value=""></option>${names.map((n) => `<option${n === selected ? ' selected' : ''}>${escapeHtml(n)}</option>`).join('')}`;
}

function numIn(name: string, label: string, v: number | null, unit = ''): string {
  return `<label>${label}<input name="${name}" inputmode="decimal" value="${v ?? ''}">${unit ? `<span class="u">${unit}</span>` : ''}</label>`;
}

function openSaveDialog(): void {
  const s = S!;
  const sv = isSupervisor();
  const changes = markWindows(socDiff(s.base!, s.draft!), s.windows);
  const now = new Date();
  const st = shiftStamp(now);
  const c = { ...emptyConditions(), ...emptyOutcome() };
  c.shift = (s.ctx?.shift as typeof c.shift) || st.shift;
  c.setBy = s.ctx?.operator ?? '';
  c.supervisor = s.ctx?.supervisor ?? '';
  c.crew = s.ctx?.supervisor ?? '';
  c.airTemp = s.weather?.airTemp ?? null;
  c.rh = s.weather?.rh ?? null;
  c.material = String(s.draft!.values.Material ?? '');
  const part = s.route.part;
  const hasPartStd = s.bundle!.standards.some((x) => x.partNum === part && x.status !== 'Superseded');
  const defaultPart = !!part && (s.choice!.source === 'part' || hasPartStd || s.pending.type !== 'Approve');
  const type = s.pending.type;
  const many = changes.length > 30;
  const chRows = changes
    .map(
      (ch, i) => `<tr class="${ch.outOfWindow ? 'oow' : ''}"><td><code>${escapeHtml(labelOf(ch.key))}</code></td><td>${escapeHtml(String(ch.from ?? '—'))}</td><td><b>${escapeHtml(String(ch.to ?? '—'))}</b></td>
      <td>${ch.window ? `${ch.window.lo}–${ch.window.hi}` : ''}</td><td>${ch.outOfWindow ? `<input name="r${i}" placeholder="Why outside the usual range?" value="${escapeHtml(s.reasons[ch.key] ?? '')}">` : ''}</td></tr>`,
    )
    .join('');
  const cross = s.pending.crossPress;
  const mc = openModal(`<form class="soc-modal soc-save" data-save-form><h3>${type === 'Approve' ? 'Approve SOC standard' : 'Save SOC change'}</h3>
    ${cross ? `<div class="soc-banner soc-warn">Using a setting from <b>${escapeHtml(cross.fromPress)}</b>${isRetiredPress(cross.fromPress) ? ' (scrapped press)' : ''} on ${escapeHtml(s.route.press)}.<label class="soc-chk"><input type="checkbox" name="xconf"> I understand units, screw and press differ — this is a starting point; the first shots are a trial.</label><label>Reason<input name="xreason" placeholder="e.g. product moved from 650T"></label></div>` : ''}
    ${changes.length ? `<details ${many ? '' : 'open'}><summary>${changes.length} change(s)${changes.some((x) => x.outOfWindow) ? ' — some outside the usual range' : ''}</summary><table class="soc-chtab"><tr><th>Value</th><th>Was</th><th>Now</th><th>Usual</th><th></th></tr>${chRows}</table></details>` : type === 'Approve' ? '<p>No values change — the shown setting becomes the approved standard.</p>' : ''}
    ${insChanges().length ? `<details><summary>${insChanges().length} special instruction change(s)</summary><ul class="soc-ch">${insSummary(insChanges()).split('\n').map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul></details>` : ''}
    <fieldset><legend>Save as</legend>
      ${part ? `<label class="soc-chk"><input type="radio" name="saveas" value="part" ${defaultPart ? 'checked' : ''}> Standard of part <b>${escapeHtml(part)}</b></label>` : ''}
      <label class="soc-chk"><input type="radio" name="saveas" value="base" ${!defaultPart ? 'checked' : ''}> Die standard on ${escapeHtml(s.route.press)} (every part without its own)</label>
      ${sv && type !== 'Approve' ? '<label class="soc-chk"><input type="checkbox" name="approve"> Approve now (supervisor)</label>' : ''}
    </fieldset>
    <fieldset class="soc-grid2"><legend>Who and when</legend>
      <label>Set by<select name="setBy">${personOptions(s.operators, c.setBy)}</select></label>
      <label>Supervisor<select name="supervisor">${personOptions(s.supervisors, c.supervisor)}</select></label>
      <label>Shift<select name="shift">${['Day', 'Afternoon', 'Night'].map((x) => `<option${x === c.shift ? ' selected' : ''}>${x}</option>`).join('')}</select></label>
      <label>Crew<input name="crew" value="${escapeHtml(c.crew)}"></label>
      <label>Reason<select name="reasonCode"><option></option>${REASONS.map((r) => `<option>${r}</option>`).join('')}</select></label>
      <label class="soc-wide">Notes<input name="reason" placeholder="What and why" value="${escapeHtml(s.ctx?.colour ? `Colour: ${s.ctx.colour}` : '')}"></label>
    </fieldset>
    <fieldset class="soc-grid2"><legend>Conditions ${s.weather ? `<span class="soc-mu">(weather ${escapeHtml(s.weather.source)})</span>` : ''}</legend>
      ${numIn('airTemp', 'Air temp', c.airTemp, '°C')}${numIn('rh', 'Humidity', c.rh, '%')}
      ${numIn('towerWaterTemp', 'Tower water', null, '°C')}${numIn('chillerWaterTemp', 'Chiller water', null, '°C')}
      <label>Material<input name="material" value="${escapeHtml(c.material)}"></label><label>Material lot<input name="materialLot"></label>
      ${numIn('mbPct', 'Masterbatch', null, '%')}${numIn('regrindPct', 'Regrind', null, '%')}
      ${numIn('dryerTemp', 'Dryer temp', null, '°C')}${numIn('dryerTime', 'Dryer time', null, 'h')}
    </fieldset>
    <fieldset class="soc-grid2"><legend>Result</legend>
      <label>First-off<select name="firstOff"><option></option><option>Pass</option><option>Fail</option></select></label>
      ${numIn('cycleActual', 'Cycle', null, 's')}${numIn('weightActual', 'Part weight', null, 'g')}${numIn('scrapQty', 'Scrap', null, 'pcs')}${numIn('changeoverMin', 'Changeover', null, 'min')}
      <label class="soc-wide">Defects<input name="defects"></label>
    </fieldset>
    <div class="soc-problems" data-problems></div>
    <div class="soc-modal-btns"><button type="button" class="btn-ghost-big" data-x>Back</button><button type="submit" class="btn-save" data-go>Save</button></div></form>`);
  mc.querySelector('[data-x]')!.addEventListener('click', closeModal);
  mc.querySelector<HTMLFormElement>('[data-save-form]')!.addEventListener('submit', (e) => {
    e.preventDefault();
    void doSave(e.currentTarget as HTMLFormElement, changes);
  });
}

async function doSave(form: HTMLFormElement, changes0: SocChange[]): Promise<void> {
  const s = S!;
  const f = new FormData(form);
  const g = (k: string): string => String(f.get(k) ?? '').trim();
  const nn = (k: string): number | null => {
    const v = parseSocInput(g(k));
    return typeof v === 'number' ? v : null;
  };
  const sv = isSupervisor();
  const changes = changes0.map((c, i) => {
    const r = g(`r${i}`);
    if (r) s.reasons[c.key] = r;
    return { ...c, reason: r || undefined };
  });
  const cross = s.pending.crossPress ? { ...s.pending.crossPress, confirmed: f.get('xconf') === 'on', reason: g('xreason') } : null;
  const check = checkSave({ changes, supervisor: sv, setBy: g('setBy'), crossPress: cross });
  const probs = form.querySelector<HTMLElement>('[data-problems]')!;
  if (check.problems.length) {
    probs.innerHTML = check.problems.map((p) => `<div>${escapeHtml(p)}</div>`).join('');
    return;
  }
  const btn = form.querySelector<HTMLButtonElement>('[data-go]')!;
  btn.disabled = true;
  btn.textContent = 'Saving…';
  const now = new Date();
  const at = localIso(now);
  const saveAs = g('saveas') || 'base';
  const approve = s.pending.type === 'Approve' ? sv : sv && f.get('approve') === 'on';
  const part = s.route.part;
  const b = s.bundle!;
  const draft = s.draft!;
  let target: SocStandard;
  if (saveAs === 'part' && part) {
    const ex = b.standards.find((x) => x.partNum === part && x.status !== 'Superseded');
    target = ex ? { ...ex, values: draft.values, ms: draft.ms, equip: { ...ex.equip, on: draft.equip?.on }, basisRecord: draft.basisRecord || ex.basisRecord } : standardForPart(draft, part);
  } else {
    const ex = b.standards.find((x) => x.partNum === '' && x.status !== 'Legacy' && x.status !== 'Superseded');
    target = ex
      ? { ...ex, values: draft.values, ms: draft.ms, equip: { ...ex.equip, on: draft.equip?.on }, basisRecord: draft.basisRecord || ex.basisRecord }
      : { ...draft, title: socTitle(s.route.die, s.route.press), partNum: '', id: undefined, etag: undefined, status: 'Provisional', revision: 0, lastEventId: '' };
  }
  if (draft.fromPress) target.fromPress = draft.fromPress;
  if (!target.product) target.product = s.ctx?.product || draft.product;
  const device = s.dal.getDeviceId?.() ?? 'web';
  const id = newSocEventId(now, device);
  const firstOff = g('firstOff') as SocEvent['firstOff'];
  // A first-off pass clears the "from another press, trial needed" mark.
  if (firstOff === 'Pass' && s.pending.type !== 'CrossPress') delete target.fromPress;
  const stored = nextStandard(target, { eventId: id, approve, approver: g('supervisor') || s.spUser, at });
  if (check.needsApproval && stored.status === 'Approved' && !approve) stored.status = 'Provisional';
  const type: SocEventType = s.pending.type === 'Adjust' && !target.id ? 'Setup' : s.pending.type;
  const event: SocEvent = {
    id,
    type,
    die: s.route.die,
    press: s.route.press,
    partNum: stored.partNum,
    jobNumber: s.route.job,
    product: stored.product,
    socTitle: stored.title,
    revFrom: target.revision || null,
    revTo: stored.revision,
    at,
    reasonCode: g('reasonCode'),
    reason: [g('reason'), cross ? `From ${cross.fromPress} (${cross.recordId}): ${cross.reason}` : ''].filter(Boolean).join(' — '),
    note: '',
    sourceRecord: s.pending.sourceRecord,
    photosFolder: s.pending.photosFolder,
    changes,
    snapshot: { values: stored.values, ms: stored.ms },
    state: 'Saving',
    needsApproval: check.needsApproval,
    shift: g('shift') as SocEvent['shift'],
    shiftId: s.ctx?.date ? `${s.ctx.date}-${g('shift')}` : shiftStamp(now).shiftId,
    crew: g('crew'),
    setBy: g('setBy'),
    supervisor: g('supervisor'),
    spUser: s.spUser,
    airTemp: nn('airTemp'),
    rh: nn('rh'),
    dewPoint: null,
    towerWaterTemp: nn('towerWaterTemp'),
    chillerWaterTemp: nn('chillerWaterTemp'),
    material: g('material'),
    materialLot: g('materialLot'),
    mbPct: nn('mbPct'),
    regrindPct: nn('regrindPct'),
    dryerTemp: nn('dryerTemp'),
    dryerTime: nn('dryerTime'),
    cycleActual: nn('cycleActual'),
    weightActual: nn('weightActual'),
    firstOff,
    defects: g('defects'),
    scrapQty: nn('scrapQty'),
    changeoverMin: nn('changeoverMin'),
  };
  event.dewPoint = s.weather?.dewPoint ?? null;
  try {
    const v = viewOf(s.draft!);
    const unitOfKey = (k: string): string => (isMsKey(k) ? (s.draft!.ms[k.slice(3)]?.[1] ?? s.base!.ms[k.slice(3)]?.[1] ?? '') : unitOf(v, k));
    await s.dal.saveSoc!({ event, history: historyRows(event, changes, unitOfKey), standard: stored });
    await saveInstructions(g('setBy')).catch((err) => toast(`Setting saved; special instructions not saved: ${(err as Error).message}`, 'err'));
    if (s.pending.readBatch) {
      await s.dal.updateSocRead?.(s.pending.readBatch, { status: 'Accepted', reviewedBy: g('supervisor') || s.spUser, reviewedAt: at, eventId: id }).catch(() => undefined);
    }
    closeModal();
    toast(`Saved ${stored.title} r${stored.revision}${stored.status === 'Approved' ? ' (approved)' : check.needsApproval ? ' — waits for a supervisor' : ''}`, 'ok');
    await load();
    paint();
  } catch (e) {
    btn.disabled = false;
    btn.textContent = 'Save';
    if (e instanceof SocConflictError) {
      probs.innerHTML = `<div>${escapeHtml(e.message)}</div>`;
      return;
    }
    probs.innerHTML = `<div>Not saved: ${escapeHtml((e as Error).message)}</div>`;
  }
}

/** One line per changed special instruction, for the History note. */
function insSummary(list: readonly SocInstruction[]): string {
  return list
    .map((i) => `${!i.title ? 'Added' : i.active ? 'Changed' : 'Removed'} instruction (${i.priority} ${siCat(i.category)}${i.press ? '' : ', every press'}): ${i.instruction}`)
    .join('\n');
}

/** Photo readings of this press that replaced values and still have no reason. */
function unexplained(): SocEvent[] {
  const s = S!;
  return changesWithoutReason(s.bundle!.events.filter((e) => e.press === s.route.press));
}

/** Say why the photos changed values: one Reason event per photo event (no standard change). */
function openWhy(): void {
  const s = S!;
  const list = unexplained();
  if (!list.length) return;
  const items = list
    .map(
      (e, i) => `<fieldset class="soc-why-ev"><legend>${escapeHtml(e.at.replace('T', ' ').slice(0, 16))}${e.setBy ? ` · ${escapeHtml(e.setBy)}` : ''}${e.jobNumber ? ` · ${escapeHtml(e.jobNumber)}` : ''}</legend>
      <ul class="soc-ch">${replacedChanges(e)
        .slice(0, 20)
        .map((c) => `<li><code>${escapeHtml(labelOf(c.key))}</code> ${escapeHtml(String(c.from ?? '—'))} → <b>${escapeHtml(String(c.to ?? '—'))}</b></li>`)
        .join('')}</ul>
      <label>Reason<select name="code${i}"><option></option>${REASONS.map((r) => `<option>${r}</option>`).join('')}</select></label>
      <label>Why (optional)<input name="text${i}" autocomplete="off"></label></fieldset>`,
    )
    .join('');
  const mc = openModal(`<form class="soc-modal" data-why-form><h3>Why were these values changed?</h3>${items}
    <label>By<select name="setBy">${personOptions(s.operators, s.ctx?.operator ?? '')}</select></label>
    <div class="soc-problems" data-problems></div>
    <div class="soc-modal-btns"><button type="button" class="btn-ghost-big" data-x>Back</button><button type="submit" class="btn-save" data-go>Save</button></div></form>`);
  mc.querySelector('[data-x]')!.addEventListener('click', closeModal);
  mc.querySelector<HTMLFormElement>('[data-why-form]')!.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.currentTarget as HTMLFormElement);
    const by = String(f.get('setBy') ?? '').trim();
    const probs = mc.querySelector<HTMLElement>('[data-problems]')!;
    const given = list.map((e, i) => ({ e, code: String(f.get(`code${i}`) ?? '').trim(), text: String(f.get(`text${i}`) ?? '').trim() })).filter((g) => g.code || g.text);
    if (!given.length) {
      probs.textContent = 'Give a reason for at least one.';
      return;
    }
    if (!by) {
      probs.textContent = 'Choose who gives the reason (By).';
      return;
    }
    const btn = mc.querySelector<HTMLButtonElement>('[data-go]')!;
    btn.disabled = true;
    btn.textContent = 'Saving…';
    void (async () => {
      for (const g of given) await saveReason(g.e, g.code, g.text, by);
    })()
      .then(async () => {
        closeModal();
        toast('Reason saved', 'ok');
        await load();
        paint();
      })
      .catch((err) => {
        btn.disabled = false;
        btn.textContent = 'Save';
        probs.textContent = `Not saved: ${(err as Error).message}`;
      });
  });
}

async function saveReason(of: SocEvent, code: string, text: string, by: string): Promise<void> {
  const s = S!;
  const now = new Date();
  const st = shiftStamp(now);
  await s.dal.saveSoc!({
    event: {
      ...emptyConditions(),
      ...emptyOutcome(),
      id: newSocEventId(now, s.dal.getDeviceId?.() ?? 'web'),
      type: 'Reason',
      die: of.die,
      press: of.press,
      partNum: of.partNum,
      jobNumber: of.jobNumber,
      product: of.product,
      socTitle: of.socTitle,
      revFrom: null,
      revTo: null,
      at: localIso(now),
      reasonCode: code,
      reason: text,
      note: `Reason for ${of.type} ${of.at.replace('T', ' ').slice(0, 16)}`,
      sourceRecord: of.id,
      photosFolder: '',
      changes: [],
      snapshot: null,
      state: 'Done',
      needsApproval: false,
      shift: st.shift,
      shiftId: st.shiftId,
      setBy: by,
      supervisor: s.ctx?.supervisor ?? '',
      spUser: s.spUser,
      airTemp: s.weather?.airTemp ?? null,
      rh: s.weather?.rh ?? null,
      dewPoint: s.weather?.dewPoint ?? null,
    },
    history: [],
    standard: null,
  });
}

/** Store the changed special instructions; a note in History says what changed and who. */
async function saveInstructions(by: string): Promise<void> {
  const s = S!;
  const list = insChanges();
  if (!list.length) return;
  if (!s.dal.saveSocInstruction) throw new Error('This backend cannot store special instructions.');
  const today = localIso(new Date()).slice(0, 10);
  for (const i of list) await s.dal.saveSocInstruction({ ...i, die: s.route.die, source: i.source || 'MES', date: i.title ? i.date : today });
  const now = new Date();
  const st = shiftStamp(now);
  await s.dal.saveSoc!({
    event: {
      ...emptyConditions(),
      ...emptyOutcome(),
      id: newSocEventId(now, s.dal.getDeviceId?.() ?? 'web'),
      type: 'Note',
      die: s.route.die,
      press: s.route.press,
      partNum: s.route.part,
      jobNumber: s.route.job,
      product: s.ctx?.product ?? '',
      socTitle: s.base?.title ?? '',
      revFrom: null,
      revTo: null,
      at: localIso(now),
      reasonCode: '',
      reason: '',
      note: insSummary(list),
      sourceRecord: '',
      photosFolder: '',
      changes: [],
      snapshot: null,
      state: 'Done',
      needsApproval: false,
      shift: st.shift,
      shiftId: st.shiftId,
      setBy: by,
      supervisor: s.ctx?.supervisor ?? '',
      spUser: s.spUser,
      airTemp: s.weather?.airTemp ?? null,
      rh: s.weather?.rh ?? null,
      dewPoint: s.weather?.dewPoint ?? null,
    },
    history: [],
    standard: null,
  });
}

/** Save when only special instructions changed: who, then store. */
function openInstructionSave(): void {
  const s = S!;
  const list = insChanges();
  const mc = openModal(`<form class="soc-modal" data-ins-form><h3>Save special instructions</h3>
    <ul class="soc-ch">${insSummary(list)
      .split('\n')
      .map((l) => `<li>${escapeHtml(l)}</li>`)
      .join('')}</ul>
    <label>By<select name="setBy">${personOptions(s.operators, s.ctx?.operator ?? '')}</select></label>
    <div class="soc-problems" data-problems></div>
    <div class="soc-modal-btns"><button type="button" class="btn-ghost-big" data-x>Back</button><button type="submit" class="btn-save" data-go>Save</button></div></form>`);
  mc.querySelector('[data-x]')!.addEventListener('click', closeModal);
  mc.querySelector<HTMLFormElement>('[data-ins-form]')!.addEventListener('submit', (e) => {
    e.preventDefault();
    const by = String(new FormData(e.currentTarget as HTMLFormElement).get('setBy') ?? '').trim();
    const probs = mc.querySelector<HTMLElement>('[data-problems]')!;
    if (!by) {
      probs.textContent = 'Choose who made the change (By).';
      return;
    }
    const btn = mc.querySelector<HTMLButtonElement>('[data-go]')!;
    btn.disabled = true;
    btn.textContent = 'Saving…';
    void saveInstructions(by)
      .then(async () => {
        closeModal();
        toast('Special instructions saved', 'ok');
        await load();
        paint();
      })
      .catch((err) => {
        btn.disabled = false;
        btn.textContent = 'Save';
        probs.textContent = `Not saved: ${(err as Error).message}`;
      });
  });
}

// ---- photos --------------------------------------------------------------

async function addPhotos(files: FileList | null): Promise<void> {
  const s = S!;
  if (!files) return;
  for (const f of [...files]) {
    try {
      // 2200 px: the small print on a press screen must stay readable.
      s.photos.push(await compressPhoto(f, 2200, 0.8));
    } catch (e) {
      toast(`Photo not added: ${(e as Error).message}`, 'err');
    }
  }
  paint();
}

async function uploadPhotos(): Promise<void> {
  const s = S!;
  if (!s.dal.uploadSocPhotos || !s.photos.length) return;
  const now = new Date();
  const st = shiftStamp(now);
  const setter = s.ctx?.operator ?? '';
  const batchId = newSocEventId(now, s.dal.getDeviceId?.() ?? 'web').replace(/^SOC-/, 'B-');
  const folder = photoBatchFolder({ die: s.route.die, press: s.route.press, at: now, jobNumber: s.route.job, setter });
  const btn = s.host.querySelector<HTMLButtonElement>('[data-photo-upload]');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Sending…';
  }
  try {
    await s.dal.uploadSocPhotos(
      {
        batchId,
        die: s.route.die,
        press: s.route.press,
        partNum: s.route.part,
        jobNumber: s.route.job,
        setter,
        shift: st.shift,
        takenAt: localIso(now),
        photosFolder: folder,
        photoCount: s.photos.length,
        status: 'Waiting',
        reviewedBy: '',
        reviewedAt: '',
        eventId: '',
      },
      s.photos.map((p, i) => ({ name: `${String(i + 1).padStart(2, '0')}.jpg`, data: dataUrlToBlob(p) })),
    );
    s.photos = [];
    toast('Photos sent — the setting updates by itself once they are read', 'ok');
    await load().catch(() => undefined);
  } catch (e) {
    toast(`Photos not sent (kept here — try again): ${(e as Error).message}`, 'err');
  }
  s.batches = null;
  paint();
}

/** A batch not read after this long is called overdue (the reader on the office PC runs every 30 min). */
const BATCH_OVERDUE_MS = 3 * 3600_000;
/** How many of the newest batches have their reading (read.json) opened, for its unsure values. */
const BATCH_READ_LOOK = 8;
/** The batch list is read again after this. */
const BATCH_TTL_MS = 60_000;

const autoTaken = (r: SocRead): boolean => r.status === 'Accepted' && (r.reviewedBy === 'auto' || r.reviewedBy.startsWith('auto:'));

/** Batches of the die: what each is waiting for, what it brought, and the
 *  unsure values the reading left for a person (reviewUnsureInMes). */
async function paintBatches(force = false): Promise<void> {
  const s = S!;
  const draw = (): void => {
    const el = s.host.querySelector<HTMLElement>('[data-batches]');
    if (el) el.innerHTML = batchesHtml();
    wireBatches();
  };
  if (!s.dal.listSocReads) return;
  const b = s.batches;
  if (b && !force && (b.reading || Date.now() - b.at < BATCH_TTL_MS)) return draw();
  s.batches = { at: Date.now(), rows: b?.rows ?? null, reads: b?.reads ?? {}, reading: true };
  draw();
  let rows: SocRead[] | null = null;
  try {
    rows = [...(await s.dal.listSocReads({ die: s.route.die }))].sort((x, y) => y.takenAt.localeCompare(x.takenAt));
  } catch {
    rows = null;
  }
  const reads: Record<string, SocReadResult | null> = {};
  if (rows && s.dal.getSocReadResult) {
    const look = rows.filter((r) => r.status === 'Waiting' || r.status === 'Read' || autoTaken(r)).slice(0, BATCH_READ_LOOK);
    await Promise.all(
      look.map(async (r) => {
        reads[r.batchId] = await s.dal.getSocReadResult!(r).catch(() => null);
      }),
    );
  }
  if (S !== s) return;
  s.batches = { at: Date.now(), rows, reads, reading: false };
  if (s.tab === 'photos') draw();
}

function batchStatus(r: SocRead, read: SocReadResult | null | undefined): string {
  const who = (x: string): string => (x && !x.startsWith('auto') ? ' by ' + escapeHtml(x) : '');
  if (r.status === 'Rejected') return `<b>Closed</b>${who(r.reviewedBy)} — the reading is not used`;
  const rev = r.reviewedBy && !r.reviewedBy.startsWith('auto') ? ` · reviewed by ${escapeHtml(r.reviewedBy)}` : '';
  if (r.status === 'Accepted') return r.eventId ? `<b>Taken in</b>${rev}` : `<b>Read</b> — nothing new for the setting${rev}`;
  if (read) return `<b>${escapeHtml(r.status)}</b> — the reading is there; the setting takes it in by itself within minutes`;
  const age = Date.now() - new Date(r.takenAt).getTime();
  const hrs = Math.floor(age / 3600_000);
  return age > BATCH_OVERDUE_MS
    ? `<b class="soc-bw-late">Waiting ${hrs} h</b> — no reading yet. The photo reader on the office PC has not returned it: it stopped at a check or is not running. Saving the setting by hand does not close it — <b>Close</b> it if the setting was entered by hand.`
    : `<b>Waiting</b> — the photo reader on the office PC has not read it yet (it runs every 30 min).`;
}

function batchesHtml(): string {
  const s = S!;
  const b = s.batches;
  if (!b || (!b.rows && b.reading)) return '…';
  if (!b.rows) return 'Could not read the batches.';
  if (!b.rows.length) return 'none yet';
  return `<ul class="soc-batches">${b.rows
    .map((r) => {
      const read = b.reads[r.batchId];
      const open = r.status === 'Waiting' || r.status === 'Read';
      const items = read && autoTaken(r) ? unsureItems(read) : [];
      const here = r.press === s.route.press;
      const review = items.length
        ? here
          ? `<button type="button" class="btn-ghost-big soc-bunsure" data-bunsure="${escapeHtml(r.batchId)}">Review ${items.length} unsure ›</button>`
          : `<span class="soc-bunsure-n">${items.length} unsure — review on ${escapeHtml(r.press)}</span>`
        : '';
      const close = open ? `<button type="button" class="btn-ghost-big" data-bclose="${escapeHtml(r.batchId)}" title="Stop waiting for this reading (e.g. the setting was entered by hand)">Close…</button>` : '';
      return `<li class="soc-bline"><div>${escapeHtml(r.takenAt.replace('T', ' ').slice(0, 16))} · ${escapeHtml(r.press)} · ${r.photoCount} photos${
        r.setter ? ' · ' + escapeHtml(r.setter) : ''
      }${r.partNum ? ' · ' + escapeHtml(r.partNum + partColour(r.partNum)) : ''}</div><div class="soc-mu">${batchStatus(r, read)}</div>${review || close ? `<div class="soc-bact">${review}${close}</div>` : ''}</li>`;
    })
    .join('')}</ul>`;
}

function wireBatches(): void {
  const s = S!;
  const rows = s.batches?.rows ?? [];
  s.host.querySelectorAll<HTMLButtonElement>('[data-bclose]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const r = rows.find((x) => x.batchId === btn.dataset.bclose);
      if (!r || !s.dal.updateSocRead) return;
      if (!confirm(`Close the ${r.takenAt.replace('T', ' ').slice(0, 16)} batch on ${r.press}?\n\nUse this when the setting was entered by hand. A reading that arrives later is then not applied. The photos stay in their folder and in History.`)) return;
      btn.disabled = true;
      try {
        await s.dal.updateSocRead(r.batchId, { status: 'Rejected', reviewedBy: s.spUser || 'MES', reviewedAt: localIso(new Date()) });
        toast('Batch closed', 'ok');
        if (s.queue && r.press === s.route.press) {
          if (r.status === 'Waiting') s.queue.waiting = Math.max(0, s.queue.waiting - 1);
          else s.queue.read = Math.max(0, s.queue.read - 1);
        }
      } catch (e) {
        toast(`Not closed: ${(e as Error).message}`, 'err');
      }
      s.batches = null;
      paint();
    }),
  );
  s.host.querySelectorAll<HTMLButtonElement>('[data-bunsure]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const r = rows.find((x) => x.batchId === btn.dataset.bunsure);
      const read = r ? s.batches?.reads[r.batchId] : null;
      if (r && read) openUnsureReview(r, read);
    }),
  );
}

/** The values a reading delivered as unsure: what the photos showed, what the
 *  setting has now; the person picks (a change like any other: Save… keeps
 *  it), then marks the batch reviewed. */
function openUnsureReview(r: SocRead, read: SocReadResult): void {
  const s = S!;
  if (!s.base) return toast('No setting to compare with yet', 'warn');
  const items = unsureItems(read);
  const cur = s.draft ?? s.base;
  const changesFor = (it: SocUnsureItem, c: SocUnsureCandidate): SocChange[] => readProposals(cur, readingOfChoice(read, it, c), s.layouts);
  const fmt = (v: unknown): string => (v === null || v === undefined || v === '' ? '—' : escapeHtml(String(v)));
  const rows = items
    .map((it, i) => {
      if (it.kind === 'photo')
        return `<tr><td>Photo ${escapeHtml(it.label)}</td><td colspan="2">${escapeHtml(it.note || 'page not identified')} — open the batch folder in History to look at it</td></tr>`;
      const per = it.candidates.map((c) => ({ c, ch: changesFor(it, c) }));
      const now = per.find((p) => p.ch.length)?.ch[0]?.from ?? per.find((p) => !p.ch.length)?.c.value ?? '';
      const btns = per
        .map(({ c, ch }, j) =>
          ch.length
            ? `<button type="button" class="btn-ghost-big" data-un="${i}:${j}" title="${escapeHtml(c.photo ? 'read on ' + c.photo : '')}">Use ${escapeHtml(c.value)}${c.unit ? ' ' + escapeHtml(c.unit) : ''}</button>`
            : `<span class="soc-un-same" title="The setting already has this value">${escapeHtml(c.value)}${c.unit ? ' ' + escapeHtml(c.unit) : ''} ✓ same</span>`,
        )
        .join(' ');
      return `<tr><td>${escapeHtml(it.label)}${it.id ? `<div class="soc-mu">${escapeHtml(it.id)}</div>` : ''}</td><td>Now <b>${fmt(now)}</b><div class="soc-un-btns">${
        btns || '<span class="soc-mu">no value on the photos</span>'
      }</div></td><td>${it.kind === 'conflict' ? '<b>Two photos, two values.</b> ' : ''}${escapeHtml(it.note.replace(/^review in MES \(\w+\): /, ''))}</td></tr>`;
    })
    .join('');
  const mc = openModal(`<div class="soc-modal soc-revq-m"><h3>Unsure values — ${escapeHtml(r.takenAt.replace('T', ' ').slice(0, 16))} · ${escapeHtml(r.press)}</h3>
    <p class="soc-mu">The photo reader was not sure of these, so they did not replace the setting. For each, keep what the setting has now, or <b>Use</b> what the photos showed (a change like any other: press <b>Save…</b> afterwards). Then <b>Mark reviewed</b>.</p>
    ${items.length ? `<table class="soc-chtab"><tr><th>Box</th><th>Setting · photos</th><th>Why unsure</th></tr>${rows}</table>` : '<p><b>Nothing unsure.</b></p>'}
    <div class="soc-modal-btns"><button type="button" class="btn-ghost-big" data-x>Close</button><button type="button" class="btn-primary-big" data-done>Mark reviewed</button></div></div>`);
  const leave = (): void => {
    closeModal();
    if (s.draft && socDiff(s.base!, s.draft).length) {
      s.tab = 'setting';
      toast('Press Save… to keep the values you chose', 'warn');
    }
    paint();
  };
  mc.querySelector('[data-x]')!.addEventListener('click', leave);
  mc.querySelectorAll<HTMLButtonElement>('[data-un]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const [i, j] = btn.dataset.un!.split(':').map(Number);
      const it = items[i];
      const c = it?.candidates[j];
      if (!it || !c) return;
      if (!s.draft) startEdit();
      s.draft = applyChanges(s.draft!, changesFor(it, c));
      toast(`${it.label}: ${c.value}${c.unit ? ' ' + c.unit : ''} — press Save… to keep it`);
      closeModal();
      openUnsureReview(r, read);
    }),
  );
  mc.querySelector('[data-done]')!.addEventListener('click', async () => {
    try {
      await s.dal.updateSocRead?.(r.batchId, { reviewedBy: s.spUser || 'MES', reviewedAt: localIso(new Date()) });
      toast('Batch marked reviewed', 'ok');
    } catch (e) {
      toast(`Not marked: ${(e as Error).message}`, 'err');
    }
    s.batches = null;
    leave();
  });
}

/** Forget the page (route change). */
export function unmountSoc(): void {
  closePhotoViewer();
  S = null;
}

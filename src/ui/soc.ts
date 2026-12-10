// SOC page — the machine setting of one die on one press, for the die setter:
// special instructions, the die's equipment on this press, the press screens
// with the standard's values, and its history. Setters adjust and record;
// a supervisor approves. Opened from the operator sheet (SOC after Die#) as
// #/soc/<press>/<die>?part=&job=, or from the review page. See docs/SOC.md.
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
  HOT_RUNNER_MIN_ZONES,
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
  shiftStamp,
  socDiff,
  socDieKey,
  socTitle,
  standardForPart,
  standardFromRecord,
} from '../core/soc';
import { type SocBlock, type SocCell, type SocLayouts, type SocRecordNote, type SocView, auxPages, msKeysOf, pagesFor, recordNotes, resolvePages, robotOn, unitOf, unshownCols } from '../core/soc-layout';
import { closeModal, escapeHtml, openModal } from './modal';
import { toast } from './toast';
import { isSupervisor } from './supervisor-auth';
import { peekSocContext, type SocContext } from './nav-context';
import { compressPhoto, dataUrlToBlob } from './photo';

export interface SocRoute {
  press: string;
  die: string;
  part: string;
  job: string;
}

type Tab = 'setting' | 'history' | 'search' | 'photos';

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
  /** The Refresh button is reading the export and lists again. */
  refreshing: boolean;
  /** When the page last read the SOC data (HH:MM). */
  loadedAt: string;
}

let S: State | null = null;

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
    refreshing: false,
    loadedAt: '',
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
  ]).then(([ops, sups, w, me, dm]) => {
    if (!S) return;
    S.operators = (ops as Operator[]).filter((o) => o.active);
    S.supervisors = (sups as Operator[]).filter((o) => o.active);
    S.weather = w as SocWeather | null;
    S.spUser = (me as { name: string }).name;
    const die = (dm as Array<{ dieNumber: string; notes?: string }>).find((d) => socDieKey(d.dieNumber) === S!.route.die);
    S.legacyNotes = (die?.notes ?? '').split(/\r?\n/).filter((l) => l.trim());
    if (S.tab === 'history') paint();
  });
}

async function load(): Promise<void> {
  const s = S!;
  const [bundle, layouts, reads] = await Promise.all([
    s.dal.getSocBundle!(s.route.die, s.route.press, s.route.part),
    s.dal.getSocLayouts?.() ?? Promise.resolve(null),
    s.dal.listSocReads
      ? s.dal.listSocReads({ die: s.route.die, status: ['Waiting', 'Read'] }).catch(() => null)
      : Promise.resolve(null),
  ]);
  s.bundle = bundle;
  s.layouts = layouts;
  const mine = reads?.filter((r) => r.press === s.route.press) ?? null;
  s.queue = mine
    ? {
        waiting: mine.filter((r) => r.status === 'Waiting').length,
        read: mine.filter((r) => r.status === 'Read').length,
      }
    : null;
  s.loadedAt = new Date().toTimeString().slice(0, 5);
  s.choice = pickSoc(bundle);
  s.base = s.choice.standard
    ? s.choice.standard
    : s.choice.record
      ? standardFromRecord(s.choice.record, s.route.die, s.route.press, '')
      : null;
  s.windows = processWindows(bundle.records, s.route.press, s.base ? [s.base.values] : []);
  s.draft = null;
  s.reasons = {};
  s.pending = freshPending();
}

/** The Refresh button: forget the cached export, read everything again and
 *  repaint the tab on screen. Not while editing (load() drops the draft). */
async function refreshSoc(): Promise<void> {
  const s = S;
  if (!s || s.refreshing || s.draft) return;
  s.refreshing = true;
  paint();
  try {
    s.dal.refreshSocData?.();
    await load();
  } catch (e) {
    console.warn('[pmd] SOC refresh failed:', e);
    toast(`SOC refresh failed: ${(e as Error).message}`, 'err');
  } finally {
    if (S === s) {
      s.refreshing = false;
      s.viewRecord = null;
      paint();
      if (s.tab === 'photos') void paintBatches();
    }
  }
}

// ---- painting ------------------------------------------------------------

function paint(): void {
  const s = S;
  if (!s) return;
  const b = s.bundle!;
  const editing = !!s.draft;
  const tabs: Array<[Tab, string]> = [
    ['setting', 'Setting'],
    ['history', `History${b.events.length ? ` (${b.events.length})` : ''}`],
    ['search', 'Search'],
    ['photos', 'Photos'],
  ];
  s.host.innerHTML = `<div class="soc${editing ? ' soc-editing' : ''}">
    ${header()}
    <nav class="soc-tabs">${tabs
      .map(([k, l]) => `<button type="button" data-tab="${k}" class="${s.tab === k ? 'on' : ''}">${escapeHtml(l)}</button>`)
      .join('')}${isSupervisor() ? '<a class="soc-tablink" href="#/soc/review">Review &amp; import</a>' : ''}</nav>
    <div class="soc-body">${s.tab === 'setting' ? settingTab() : s.tab === 'history' ? historyTab() : s.tab === 'search' ? searchTab() : photosTab()}</div>
    ${editing ? editBar() : ''}
  </div>`;
  wire();
}

function header(): string {
  const s = S!;
  const r = s.route;
  const c = s.choice!;
  const std = s.base;
  const product = s.ctx?.product || std?.product || s.bundle!.records[0]?.product || '';
  let badge = '';
  if (c.source === 'part') badge = `<span class="soc-src soc-src-part">Part standard ${escapeHtml(std!.partNum)} · ${escapeHtml(std!.status)} r${std!.revision}</span>`;
  else if (c.source === 'base') badge = `<span class="soc-src soc-src-base">Die standard (all parts) · ${escapeHtml(std!.status)} r${std!.revision}</span>`;
  else if (c.source === 'legacy') badge = `<span class="soc-src">Old SOC row — not a standard yet</span>`;
  else if (c.source === 'record') badge = `<span class="soc-src soc-src-rec">Latest record ${escapeHtml(c.record!.date || '')} — not a standard yet</span>`;
  // no SOC: the page itself says so ("No SOC for die … yet")
  const back = s.ctx ? `<a class="soc-back" href="#/op/${encodeURIComponent(s.ctx.machine)}">← Operator</a>` : `<a class="soc-back" href="#/">← MES</a>`;
  // Refresh: read the export and the lists again (new SOC data from the
  // office PC's reader or a fresh export), without leaving the page.
  const queue = s.queue;
  const queueText = queue
    ? [
        queue.waiting ? `${queue.waiting} photo batch${queue.waiting === 1 ? '' : 'es'} waiting to be read` : '',
        queue.read ? `${queue.read} read, waiting for review` : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : '';
  const queueHtml = queueText
    ? isSupervisor() && queue!.read
      ? `<a class="soc-queue" href="#/soc/review">${escapeHtml(queueText)}</a>`
      : `<span class="soc-queue">${escapeHtml(queueText)}</span>`
    : '';
  const loaded = s.loadedAt
    ? `Loaded ${escapeHtml(s.loadedAt)}${s.bundle?.exportBuilt ? ` · export ${escapeHtml(s.bundle.exportBuilt)}` : ''}`
    : '';
  const refresh = `<div class="soc-refresh-box">
      <button type="button" class="soc-refresh" data-soc-refresh ${s.refreshing || s.draft ? 'disabled' : ''} title="${
        s.draft ? 'Save or cancel the edit first' : 'Read the SOC export and lists again, with any new SOC data waiting'
      }">${s.refreshing ? 'Refreshing…' : '⟳ Refresh'}</button>
      <div class="soc-loaded">${loaded}${queueHtml ? `<br>${queueHtml}` : ''}</div>
    </div>`;
  return `<header class="soc-head">${back}
    <div class="soc-title">SOC · Die <b>${escapeHtml(r.die)}</b><div class="soc-sub">${escapeHtml(product)}</div></div>
    ${badge}${refresh}</header>${
      std?.fromPress
        ? `<div class="soc-banner soc-warn">Values taken from <b>${escapeHtml(std.fromPress)}</b>${isRetiredPress(std.fromPress) ? ' (scrapped press)' : ''} — a starting point only: units, screw and press differ. Trial shot and first-off needed.</div>`
        : ''
    }${std?.status === 'Provisional' && std.toConfirm ? `<details class="soc-banner soc-info"><summary>To confirm on this standard</summary><pre>${escapeHtml(std.toConfirm)}</pre></details>` : ''}`;
}

function settingTab(): string {
  const s = S!;
  const b = s.bundle!;
  const view = s.viewRecord;
  if (view) return recordView(view);
  const ins = instructionsFor(b.instructions, s.route.press, s.route.part);
  const notes = s.base && s.layouts ? screenModel(s.draft ?? s.base, s.route.press).notes : [];
  const insHtml = siPanel(ins, notes, s.route.press);
  if (!s.base) {
    const others = b.otherPressRecords;
    return `${insHtml}<section class="soc-empty">
      <p>No SOC for die <b>${escapeHtml(s.route.die)}</b> on <b>${escapeHtml(s.route.press)}</b> yet.</p>
      ${
        others.length
          ? `<p>Records on other presses: ${others
              .map((o) => `<b>${escapeHtml(o.press)}</b>${o.retired ? ' (scrapped)' : ''} ${o.count}×, latest ${escapeHtml(o.latest || '—')}`)
              .join(' · ')}</p><p>A setting from another press can be used as a starting point — confirm it, and the first shots are a trial.</p>`
          : ''
      }
      ${others.length ? `<button type="button" class="btn-primary-big" data-basis>Copy from another press…</button>` : ''}
      ${b.exportProblem ? `<p class="soc-mu">${escapeHtml(b.exportProblem)}</p>` : ''}
    </section>`;
  }
  return `${insHtml}${equipPanel(s.draft ?? s.base)}${screens(s.draft ?? s.base, s.route.press, true)}${actions()}`;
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

function equipPanel(std: SocStandard): string {
  const s = S!;
  const e = std.equip ?? {};
  const on = e.on ?? {};
  if (s.draft && !s.viewRecord) {
    // adding or removing a device is a change like any value: it goes to History.
    // "In use" is exactly what the device pages below show.
    const auto = devicePages(std, false);
    const rows = SOC_DEVICES.map((d) => {
      const inUse = on[d] ?? auto.has(d);
      return `<div class="soc-eqt"><span><b>${escapeHtml(SOC_DEVICE_NAMES[d])}</b>${on[d] !== undefined ? ' <span class="soc-mu">(set by hand)</span>' : ''}</span>
        <button type="button" data-eqdev="${d}" data-on="${inUse ? 1 : 0}" class="${inUse ? 'on' : ''}">${inUse ? 'In use' : 'Not used'}</button></div>`;
    }).join('');
    return `<section class="soc-equip"><div class="soc-h">Equipment for this die on ${escapeHtml(s.route.press)} — tap to add or remove</div>${rows}</section>`;
  }
  const item = (key: 'dme' | 'gas' | 'vg', name: string): string => {
    const it = e[key];
    if (on[key] === false) return '';
    if (!it) return on[key] ? `<div class="soc-eq"><b>${name}</b> <span class="soc-eq-ok">Added by hand</span></div>` : '';
    const extra = key === 'vg' && it.VG_Count ? ` · ${escapeHtml(String(it.VG_Count))} gates` : '';
    const ctl = key === 'vg' && it.VG_Controller ? ` · ${escapeHtml(String(it.VG_Controller))}` : '';
    const state =
      it.state === 'press'
        ? `<span class="soc-eq-ok">Needed on this press</span>`
        : it.state === 'other'
          ? `<span class="soc-eq-chk">Used on ${escapeHtml(it.presses.join(', '))} — check before the first shot</span>`
          : `<span class="soc-eq-chk">Tooling list says the die has it — check</span>`;
    return `<div class="soc-eq"><b>${name}</b>${extra}${ctl} ${state}</div>`;
  };
  const hand = (d: 'heat' | 'robot'): string => (on[d] ? `<div class="soc-eq"><b>${SOC_DEVICE_NAMES[d]}</b> <span class="soc-eq-ok">Added by hand</span></div>` : '');
  // 1–3 heated zones on every sheet of the die: nozzle heaters, not a hot runner
  const zones = dieZones();
  const dmeName =
    zones > 0 && zones < HOT_RUNNER_MIN_ZONES && !devicePages(std, true).has('dme') ? `Nozzle heaters (${zones} zone${zones === 1 ? '' : 's'})` : 'Hot runner (DME)';
  const html = item('dme', dmeName) + item('gas', 'Gas assist (Airmould)') + item('vg', 'Valve gates') + (dmeName.startsWith('Nozzle') && e.dme ? '' : hand('heat')) + hand('robot');
  return html ? `<section class="soc-equip"><div class="soc-h">Connect before start-up</div>${html}</section>` : '';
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

// Values that are not settings on a screen (product, units, derived totals,
// equipment flags): never listed under "Other".
const NOT_SCREEN = /^(MachineSpecific|ToConfirm|Product|Material|Colour|SetBy|ItemNumbers|PressUnit|SpeedUnit|SpecialInstruction|Variant|Hold_Total_s|GasDelay_minus_Hold_s|Gas_Use|Gas_Stages|Gas_Trigger|VG_|DME_|Weight_g|Cycle_s)/;

/**
 * The press as the die setter sees it: the press's own screens (one template
 * per press, from its HMI photos), then the devices beside it (hot runner,
 * gas, valve gates, nozzle heaters, robot cell), then "Other" for values no
 * screen shows — so nothing on the standard is hidden.
 */
const SI_CATS = ['Quality', 'Setup', 'Material', 'Process'] as const;
const siCat = (c: string): (typeof SI_CATS)[number] => (/Packing|Quality/i.test(c) ? 'Quality' : /Material/i.test(c) ? 'Material' : /Setup/i.test(c) ? 'Setup' : 'Process');

/** Special instructions and the record's notes, grouped Quality / Setup / Material / Process; MUST first. */
function siPanel(ins: { here: SocInstruction[]; other: SocInstruction[] }, notes: readonly SocRecordNote[], press: string): string {
  const ord: Record<string, number> = { MUST: 0, CHECK: 1, INFO: 2 };
  type Row = { pri: string; text: string; src: string };
  const by = new Map<string, Row[]>();
  const add = (c: string, r: Row): void => void (by.get(c) ?? by.set(c, []).get(c)!).push(r);
  // quality, packing and material apply on any press; other setup notes stay folded away
  const dieWide = ins.other.filter((i) => /Quality|Material/.test(siCat(i.category)));
  const otherSetup = ins.other.filter((i) => !dieWide.includes(i));
  for (const i of ins.here.concat(dieWide)) add(siCat(i.category), { pri: i.priority, text: i.instruction, src: i.press && i.press !== press ? i.press : '' });
  for (const n of notes) add(n.cat, { pri: '', text: n.text, src: 'on this record' });
  const row = (r: Row): string =>
    `<div class="soc-si-row soc-si-${escapeHtml((r.pri || 'note').toLowerCase())}">${r.pri && r.pri !== 'INFO' ? `<span class="soc-pri">${escapeHtml(r.pri)}</span>` : ''}<span class="soc-si-t">${escapeHtml(r.text)}</span>${
      r.src ? `<span class="soc-si-src">${escapeHtml(r.src)}</span>` : ''
    }</div>`;
  const cats = SI_CATS.filter((c) => by.get(c)?.length);
  if (!cats.length && !otherSetup.length) return '';
  return `<section class="soc-si"><div class="soc-sih">Special instructions</div><div class="soc-sig">${cats
    .map((c) => {
      const rows = by.get(c)!.sort((a, b) => (ord[a.pri] ?? 3) - (ord[b.pri] ?? 3));
      const m = rows.filter((r) => r.pri === 'MUST').length;
      return `<div class="soc-sic"><h4>${c}${m ? ` <span class="soc-mustn">${m} MUST</span>` : ''}</h4>${rows.map(row).join('')}</div>`;
    })
    .join('')}</div>${
    otherSetup.length
      ? `<details class="soc-si-other"><summary>${otherSetup.length} from other presses</summary>${otherSetup
          .map((i) => `<div class="soc-si-row"><span class="soc-cat">${escapeHtml(i.press)} · ${siCat(i.category)}</span><span>${escapeHtml(i.instruction)}</span></div>`)
          .join('')}</details>`
      : ''
  }</section>`;
}

/** The press's screens and device pages for a standard or record; values that are notes go to the instructions. */
function screenModel(std: SocStandard | SocRecord, press: string) {
  const L = S!.layouts!;
  const { layout, pages } = pagesFor(L, press);
  const view = viewOf(std);
  const aux = auxPages(L, press, view, { equip: 'recordId' in std ? undefined : std.equip, today: localIso(new Date()).slice(0, 10), dieZones: dieZones() });
  const auxMs = new Set(
    aux
      .flatMap((a) => a.blocks.flatMap((b) => b.rows.flat()))
      .flatMap(msKeysOf)
      .concat(aux.flatMap((a) => a.hidden ?? [])),
  );
  const shown = resolvePages(pages, { ...view, ms: Object.fromEntries(Object.entries(view.ms).filter(([k]) => !auxMs.has(k))) });
  const seen = new Set(shown.flatMap((bl) => bl.flatMap((b) => b.rows.flat())).flatMap(msKeysOf));
  const left = Object.keys(view.ms).filter((k) => !auxMs.has(k) && !seen.has(k) && !/^(\[[^\]]*\] *)?Monitor/i.test(k));
  const { notes, taken } = recordNotes(L, view, left);
  // tool cooling (tower / chiller / hot water per half) is a set-up note, not a press setting
  const derived = L.machines?.[press]?.derived ?? {};
  const cols = unshownCols(pages, aux, view, NOT_SCREEN).filter((c) => !(c in derived));
  for (const k of cols.filter((c) => /^Cool_/.test(c))) {
    notes.push({ cat: 'Setup', text: `Tool cooling › ${k.slice(5).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()}: ${String(view.values[k])}`, key: k });
  }
  return { layout, pages, view, aux, shown, notes, extraMs: left.filter((k) => !taken.has(k)), extraCols: cols.filter((c) => !/^Cool_/.test(c)) };
}

function screens(std: SocStandard | SocRecord, press: string, editable: boolean): string {
  const s = S!;
  if (!s.layouts) return '<p class="soc-mu">Press screens unavailable.</p>';
  const L = s.layouts;
  const { layout, pages, aux, shown, extraMs, extraCols, view } = screenModel(std, press);
  const nav = L.machines?.[press]?.nav ?? [];
  const all: Array<{ label: string; title: string; dev?: boolean; blocks: () => SocBlock[] }> = pages.map((p, i) => ({
    label: nav[i] ?? p.tab.replace(/\n/g, ' '),
    title: (p.title ?? p.tab).replace(/[[\]]/g, '').replace(/\n/g, ' '),
    blocks: () => shown[i],
  }));
  for (const a of aux) all.push({ label: a.tab, title: a.tab, dev: true, blocks: () => a.blocks });
  if (extraMs.length || extraCols.length) {
    all.push({
      label: 'Other',
      title: 'Other values (not on the screens)',
      dev: true,
      blocks: () => [
        {
          title: '',
          span: 12,
          plain: true,
          rows: [
            ...extraCols.map((k) => [{ kind: 'label', text: labelOf(k) } as SocCell, { kind: 'value', key: k, value: String(view.values[k] ?? ''), unit: '' } as SocCell]),
            ...extraMs.map((k) => [{ kind: 'label', text: k } as SocCell, { kind: 'value', key: 'ms:' + k, value: view.ms[k][0] ?? '', unit: view.ms[k][1] ?? '' } as SocCell]),
          ],
        },
      ],
    });
  }
  const page = Math.min(s.page, all.length - 1);
  const cur = all[page];
  const name = L.machines?.[press]?.name ?? layout?.brand ?? press;
  return `<section class="soc-scr t-${escapeHtml(layout?.theme ?? 'paper')}" aria-label="${escapeHtml(press)} screens">
    <div class="soc-stitle"><span>${escapeHtml(cur.title)}</span><span class="soc-strec">${escapeHtml(name)}</span></div>
    <div class="soc-sbody"><div class="soc-grid">${blocksHtml(cur.blocks(), editable)}</div></div>
    <nav class="soc-snav">${all
      .map((t, i) => `<button type="button" data-page="${i}" class="${i === page ? 'on' : ''}${t.dev ? ' dev' : ''}">${escapeHtml(t.label)}</button>`)
      .join('')}</nav></section>${layout?.assumed && layout.pages.length ? '<p class="soc-mu">Screens assumed: no photo of this press\'s own screens.</p>' : ''}`;
}

function blocksHtml(blocks: SocBlock[], editable: boolean): string {
  const s = S!;
  const editing = editable && !!s.draft && !s.viewRecord;
  const changed = editing ? new Map(markWindows(socDiff(s.base!, s.draft!), s.windows).map((c) => [c.key, c])) : new Map<string, SocChange>();
  const valueAttrs = (c: Extract<SocCell, { kind: 'value' }>, base: string[]): string => {
    const ch = changed.get(c.key);
    const cls = base.slice();
    if (!c.value) cls.push('na');
    if (c.flag && c.flag[0] !== 'AUTO') cls.push('f-' + c.flag[0]);
    // greyed like the press greys a field it does not use
    if (c.note && /\boff\b/i.test(c.note)) cls.push('off');
    if (ch) cls.push(ch.outOfWindow ? 'oow' : 'chg');
    if (editing && c.key) cls.push('ed');
    const note = !c.note
      ? ''
      : /^truncated$/i.test(c.note)
        ? 'Text cut off on the press screen'
        : /\boff\b/i.test(c.note)
          ? `Not in use on the press (${c.note})`
          : c.note;
    const tip = [c.key ? labelOf(c.key) : '', c.flag ? `${c.flag[0]}: ${c.flag[1]}` : '', note, ch ? `was ${ch.from ?? '—'}` : ''].filter(Boolean).join('\n');
    return `class="${cls.join(' ')}"${editing && c.key ? ` data-k="${escapeHtml(c.key)}"${c.also?.length ? ` data-also="${escapeHtml(c.also.join('\n'))}"` : ''}` : ''} title="${escapeHtml(tip)}"`;
  };
  const cellHtml = (c: SocCell): string => {
    if (c.kind === 'empty') return '<td></td>';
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
      const rows = b.rows.map((row) => '<tr>' + row.map(cellHtml).join('') + '</tr>').join('');
      const dev = (b.dev ? ` soc-dev soc-dev-${b.dev}` : '') + (b.plain ? ' soc-plain' : '');
      // the block's width on the press screen, in twelfths (layouts' span)
      const sp = b.dev ? 12 : Math.min(12, Math.max(2, Math.round(b.span || 6)));
      return `<div class="soc-blk${dev}${sp === 12 ? ' w' : ''}" style="--sp:${sp}">${b.title ? `<div class="soc-bt">${escapeHtml(b.title)}</div>` : ''}${
        rows ? `<table>${rows}</table>` : '<p class="soc-dev-n">Nothing recorded for this device on this standard.</p>'
      }</div>`;
    })
    .join('');
}

function actions(): string {
  const s = S!;
  if (s.draft) return '';
  const std = s.base!;
  const sv = isSupervisor();
  const canApprove = sv && (std.status !== 'Approved' || !std.id);
  return `<div class="soc-actions">
    <button type="button" class="btn-primary-big" data-edit>Adjust / record setting</button>
    <button type="button" class="btn-ghost-big" data-basis>Copy from…</button>
    ${canApprove ? `<button type="button" class="btn-ghost-big soc-approve" data-approve>Approve as standard</button>` : ''}
    <button type="button" class="btn-ghost-big" data-note>Add note</button>
  </div>`;
}

function editBar(): string {
  const s = S!;
  const n = socDiff(s.base!, s.draft!).length;
  const label =
    s.pending.type === 'CrossPress'
      ? `Setting from ${escapeHtml(s.pending.crossPress?.fromPress ?? '')} — check, then save`
      : s.pending.type === 'AIRead'
        ? 'AI reading applied — check each value, then save'
        : 'Tap a value to change it';
  return `<div class="soc-editbar"><span>${label} · <b>${n}</b> change${n === 1 ? '' : 's'}</span>
    <button type="button" class="btn-ghost-big" data-cancel>Cancel</button>
    <button type="button" class="btn-save" data-review ${n || s.pending.type === 'CrossPress' ? '' : 'disabled'}>Review &amp; save</button></div>`;
}

function historyTab(): string {
  const s = S!;
  const evs = s.bundle!.events;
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
        ${cond ? `<div class="soc-mu">${cond}</div>` : ''}${e.reason ? `<div>${escapeHtml(e.reason)}</div>` : ''}${e.note ? `<div class="soc-note">${escapeHtml(e.note)}</div>` : ''}
        ${ch ? `<ul class="soc-ch">${ch}</ul>` : ''}${e.changes.length > 40 ? `<div class="soc-mu">… ${e.changes.length - 40} more</div>` : ''}${restore}</details>`;
    })
    .join('');
  const legacy = s.legacyNotes.length
    ? `<details class="soc-legacy"><summary>Older SOC notes (Die page) — ${s.legacyNotes.length}</summary><ul>${s.legacyNotes.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul></details>`
    : '';
  const recs = s.bundle!.records
    .map((r) => `<li><button type="button" class="soc-link" data-open-rec="${escapeHtml(r.recordId)}">${escapeHtml(r.date || '—')}${r.setBy ? ` · ${escapeHtml(r.setBy)}` : ''} ${devChips(r)}</button></li>`)
    .join('');
  return `<section class="soc-hist">${rows || '<p class="soc-mu">No changes recorded in the MES yet.</p>'}${legacy}
    <div class="soc-h">Digitised records on ${escapeHtml(s.route.press)}</div><ul class="soc-recs">${recs || '<li class="soc-mu">none</li>'}</ul></section>`;
}

function searchTab(): string {
  const s = S!;
  const res = s.search.results
    .map(
      (r) => `<li><button type="button" class="soc-link" data-open-rec="${escapeHtml(r.recordId)}"><b>${escapeHtml(r.die)}</b> · ${escapeHtml(r.press)}${
        r.retired ? ' <span class="soc-ret-chip">scrapped</span>' : ''
      } · ${escapeHtml(r.date || '—')} · ${escapeHtml(r.product)} ${devChips(r)}</button></li>`,
    )
    .join('');
  return `<section class="soc-search"><form data-search-form><input type="search" name="q" value="${escapeHtml(s.search.q)}" placeholder="Die no., product, press…" autocomplete="off">
    <button type="submit" class="btn-load">Search</button></form>
    <p class="soc-mu">Every digitised record, the scrapped 650T included. A record of another press is shown on its own press's screens; using it here asks you to confirm it is only a starting point.</p>
    ${s.search.busy ? '<p>Searching…</p>' : res ? `<ul class="soc-results">${res}</ul>` : ''}</section>`;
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
  return `<section class="soc-photos"><p>Photograph each screen of <b>${escapeHtml(s.route.press)}</b> (and the hot runner / gas controllers). The photos go to PMDSOC; the reading comes back for a supervisor to check — nothing changes until it is accepted.</p>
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
  q('[data-soc-refresh]')?.addEventListener('click', () => void refreshSoc());
  all('[data-tab]').forEach((b) =>
    b.addEventListener('click', () => {
      s.tab = b.dataset.tab as Tab;
      s.viewRecord = null;
      paint();
      if (s.tab === 'photos') void paintBatches();
    }),
  );
  all('[data-page]').forEach((b) =>
    b.addEventListener('click', () => {
      s.page = Number(b.dataset.page);
      paint();
    }),
  );
  all('.ed[data-k]').forEach((td) => td.addEventListener('click', () => editCell(td.dataset.k!, td.dataset.also ? td.dataset.also.split('\n') : [])));
  all('[data-eqdev]').forEach((b) =>
    b.addEventListener('click', () => {
      const d = b.dataset.eqdev as SocDeviceKey;
      const was = s.draft!.equip?.on?.[d];
      const to = b.dataset.on === '1' ? 'No' : 'Yes';
      s.draft = applyChanges(s.draft!, [{ key: equipKey(d), from: was === undefined ? null : was ? 'Yes' : 'No', to }]);
      paint();
    }),
  );
  q('[data-edit]')?.addEventListener('click', () => {
    startEdit();
    paint();
  });
  q('[data-cancel]')?.addEventListener('click', () => {
    if (socDiff(s.base!, s.draft!).length && !confirm('Drop the changes?')) return;
    void load().then(paint);
  });
  q('[data-review]')?.addEventListener('click', openSaveDialog);
  q('[data-basis]')?.addEventListener('click', openBasisDialog);
  q('[data-approve]')?.addEventListener('click', () => {
    s.draft = JSON.parse(JSON.stringify(s.base)) as SocStandard;
    s.pending = { ...freshPending(), type: 'Approve' };
    openSaveDialog();
  });
  q('[data-note]')?.addEventListener('click', openNoteDialog);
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
  q<HTMLInputElement>('[data-photo-input]')?.addEventListener('change', (e) => void addPhotos((e.target as HTMLInputElement).files));
  all('[data-photo-del]').forEach((b) =>
    b.addEventListener('click', () => {
      s.photos.splice(Number(b.dataset.photoDel), 1);
      paint();
    }),
  );
  q('[data-photo-upload]')?.addEventListener('click', () => void uploadPhotos());
}

function startEdit(): void {
  const s = S!;
  s.draft = JSON.parse(JSON.stringify(s.base)) as SocStandard;
  s.reasons = {};
  if (s.pending.type === 'Approve') s.pending = freshPending();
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
  s.tab = 'setting';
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
  s.viewRecord = null;
  s.tab = 'setting';
  paint();
}

/** "Copy from…": any record of this die — this press first, then the other presses in shop-floor order
 *  (a record of another press goes through the cross-press confirmation). */
function openBasisDialog(): void {
  const s = S!;
  const others = s.bundle!.otherRecords ?? [];
  const recs = [...s.bundle!.records, ...others];
  const li = (r: SocRecord): string =>
    `<li><button type="button" class="soc-link" data-pick="${escapeHtml(r.recordId)}">${r.press !== s.route.press ? `<b>${escapeHtml(r.press)}</b>${isRetiredPress(r.press) ? ' (scrapped)' : ''} · ` : ''}${escapeHtml(r.date || '—')}${r.setBy ? ' · ' + escapeHtml(r.setBy) : ''} ${devChips(r)}${r.recordId === s.base?.basisRecord ? ' (current basis)' : ''}</button></li>`;
  const mc = openModal(`<div class="soc-modal"><h3>Copy from a record of die ${escapeHtml(s.route.die)}</h3>
    ${s.bundle!.records.length ? `<div class="soc-h">${escapeHtml(s.route.press)}</div><ul class="soc-results">${s.bundle!.records.map(li).join('')}</ul>` : `<p>No records on ${escapeHtml(s.route.press)}.</p>`}
    ${others.length ? `<div class="soc-h">Other presses — settings differ: confirm before use</div><ul class="soc-results">${others.map(li).join('')}</ul>` : ''}
    <div class="soc-modal-btns"><button type="button" class="btn-ghost-big" data-x>Close</button></div></div>`);
  mc.querySelector('[data-x]')!.addEventListener('click', closeModal);
  mc.querySelectorAll<HTMLElement>('[data-pick]').forEach((b) =>
    b.addEventListener('click', () => {
      closeModal();
      const r = recs.find((x) => x.recordId === b.dataset.pick);
      if (r) useRecord(r);
    }),
  );
}

function restoreVersion(eventId: string): void {
  const s = S!;
  const e = s.bundle!.events.find((x) => x.id === eventId);
  if (!e?.snapshot || !s.base) return;
  s.draft = { ...JSON.parse(JSON.stringify(s.base)), values: { ...e.snapshot.values }, ms: { ...e.snapshot.ms } } as SocStandard;
  s.pending = { ...freshPending(), type: 'Revert', sourceRecord: eventId };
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

function openNoteDialog(): void {
  const s = S!;
  const mc = openModal(`<form class="soc-modal" data-note-form><h3>SOC note — die ${escapeHtml(s.route.die)} on ${escapeHtml(s.route.press)}</h3>
    <textarea name="note" rows="4" class="soc-input" placeholder="What did you see or change?"></textarea>
    <label>By<select name="setBy">${personOptions(s.operators, s.ctx?.operator ?? '')}</select></label>
    <div class="soc-problems" data-problems></div>
    <div class="soc-modal-btns"><button type="button" class="btn-ghost-big" data-x>Cancel</button><button type="submit" class="btn-primary-big">Add note</button></div></form>`);
  mc.querySelector('[data-x]')!.addEventListener('click', closeModal);
  mc.querySelector<HTMLFormElement>('[data-note-form]')!.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget as HTMLFormElement);
    const note = String(f.get('note') ?? '').trim();
    const by = String(f.get('setBy') ?? '').trim();
    if (!note) return;
    const now = new Date();
    const st = shiftStamp(now);
    const ev: SocEvent = {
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
      note,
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
    };
    void s.dal
      .saveSoc!({ event: ev, history: [], standard: null })
      .then(async () => {
        closeModal();
        toast('Note added', 'ok');
        await load();
        s.tab = 'history';
        paint();
      })
      .catch((err) => {
        mc.querySelector('[data-problems]')!.textContent = `Not saved: ${(err as Error).message}`;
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
  void paintBatches();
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
    toast('Photos sent — a supervisor checks the reading before anything changes', 'ok');
  } catch (e) {
    toast(`Photos not sent (kept here — try again): ${(e as Error).message}`, 'err');
  }
  paint();
  void paintBatches();
}

async function paintBatches(): Promise<void> {
  const s = S!;
  const el = s.host.querySelector<HTMLElement>('[data-batches]');
  if (!el || !s.dal.listSocReads) return;
  try {
    const rs = await s.dal.listSocReads({ die: s.route.die });
    el.innerHTML = rs.length
      ? `<ul>${rs.map((r) => `<li>${escapeHtml(r.takenAt.replace('T', ' ').slice(0, 16))} · ${escapeHtml(r.press)} · ${r.photoCount} photos · <b>${escapeHtml(r.status)}</b>${r.setter ? ' · ' + escapeHtml(r.setter) : ''}</li>`).join('')}</ul>`
      : 'none yet';
  } catch {
    el.textContent = '—';
  }
}

/** Forget the page (route change). */
export function unmountSoc(): void {
  S = null;
}

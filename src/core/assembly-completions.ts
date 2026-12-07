/**
 * What `ASSY_CompletedJobs` adds up to — every figure on KPIs · Assembly.
 *
 * One row of the list is one order finished (in part or in full) on one day,
 * as Epicor reported it in `CompletedJobs.csv` and a supervisor confirmed who
 * finished it on the Assembly board. A big order finished over three days is
 * three rows and one order: orders are always counted distinct.
 *
 * ## People and efficiency
 *
 * An order finished by three people credits each with a third of its standard
 * hours. A **person-day** is one person named on at least one completion on
 * one day; **Std h / person-day** is standard hours over person-days, and
 * **Efficiency** is that over the 7.5 productive hours of a day. A day spent
 * on an order that was not finished that day earns nothing, so this reads low
 * for anyone on long orders: it is what was *finished* per day.
 */

import type { AssemblyResult } from '../types/assembly';
import { NO_LINE, PRODUCTIVE_HOURS_PER_PERSON, hoursPerUnit, lineLabel } from './assembly-metrics';

/** One confirmed completion: an order, a day. */
export interface CompletedOrderDay {
  job: string;
  day: string;
  line: string;
  partNum: string;
  /** The part's description; '' when the row does not carry it. */
  description: string;
  qty: number;
  stdHours: number;
  due: string | null;
  onTime: boolean | null;
  /**
   * The day finished the order in full: JobCompleted, or nothing left of it
   * (RemainingQty 0) — or, when the order's quantity was not known as it was
   * confirmed, its last completion in the rows read (see `assumedFull`).
   */
  finished: boolean;
  /** Finished in full by assumption: no quantity said otherwise, and no later completion of it. */
  assumedFull?: boolean;
  /** A part of the order: what was left of it after the day, and its quantity, when known. */
  left?: { qty: number; of: number | null } | null;
  /** The order's quantity (Epicor's ProdQty), when known. */
  orderQty?: number | null;
  /** Quantity reported on the order up to and including this day, when known. */
  doneToDate?: number | null;
  people: string[];
  /** Temporary help on it, not on the roster, with their hours on it. */
  temps: Array<{ name: string; hours: number }>;
  confirmedBy: string;
}

export interface CompletionSummary {
  /** Distinct orders. */
  orders: number;
  qty: number;
  stdHours: number;
  /** Distinct people named. */
  people: number;
  /** Their names, as first written, in alphabetical order. */
  names: string[];
  /** Distinct person × day pairs — on a line or an order (completionsByLine), each person counting for their share of a day spent on several orders. */
  personDays: number;
  /** Temporary help: their names (distinct, alphabetical), and the hours they put in. */
  tempNames: string[];
  tempHours: number;
  /** Hours used: person-days × 7.5 h, plus the temps' own hours. */
  hours: number;
  /** Std h per 7.5 h of those hours (a person-day's worth); null with nobody named. */
  perPersonDay: number | null;
  /** `perPersonDay` over a 7.5 h day, as a percentage. */
  efficiency: number | null;
  /**
   * Orders finished in full in the period that have a Due Date, and of those
   * the ones finished on or before it.
   */
  datedOrders: number;
  onTimeOrders: number;
  /** The judged orders finished after their Due Date: the order, the day it was finished, its Due Date. */
  lateOrders: Array<{ job: string; day: string; due: string }>;
}

export interface PersonCompletions {
  name: string;
  orders: number;
  /** Their share of the standard hours of what they finished. */
  stdHours: number;
  /** Days they are named on a completion. */
  days: number;
  perDay: number;
  /** `perDay` over a 7.5 h day, as a percentage. */
  efficiency: number;
}

/** One order on one line, across the days of the window. */
export interface OrderCompletions {
  job: string;
  partNum: string;
  description: string;
  days: number;
  lastDay: string;
  due: string | null;
  finished: boolean;
  summary: CompletionSummary;
}

export interface LineCompletions {
  line: string;
  summary: CompletionSummary;
  orders: OrderCompletions[];
}

/**
 * The day a stored Date cell stands for, in this browser's (the site's) time:
 * a plain `YYYY-MM-DD` as it is; an instant by its local date, so the site's
 * midnight (`2026-11-18T13:00:00Z` in Sydney) and UTC midnight both read as
 * the 19th. The board's sync reads the column the same way.
 */
export function localDay(raw: unknown): string {
  const text = String(raw ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const at = Date.parse(text);
  if (Number.isNaN(at)) return text.slice(0, 10);
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const day10 = (s: string | null): string | null => {
  const day = s ? localDay(s) : '';
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
};
const round = (n: number, places = 2): number => Math.round(n * 10 ** places) / 10 ** places;
const names = (s: string): string[] => s.split(',').map((p) => p.trim()).filter(Boolean);

/**
 * Every completion in the rows, newest first. Epicor's own figures where the
 * row carries them; a row somebody added by hand without them is read from
 * its Complete, standard and Operators instead.
 */
/**
 * What Epicor's export says of each order: the quantity reported on it up to
 * a day (`LaborDtl_LaborQty`) — every labour entry of the order the export
 * holds, whatever day it falls on. The export has no order quantity; that is
 * Planning1.csv's ProdQty, which the board keeps in ASSY_Planning's OrderQty
 * and writes onto each completion it confirms.
 */
export interface OrderLedger {
  /** null when the export holds nothing of the order. */
  doneThrough(job: string, day: string): number | null;
}

/** The ledger of `CompletedJobs.csv`'s entries. */
export function orderLedger(rows: ReadonlyArray<{ jobNum?: string; day: string; qty?: number }>): OrderLedger {
  const entries = new Map<string, Array<[string, number]>>();
  for (const r of rows) {
    if (!r.jobNum) continue;
    const held = entries.get(r.jobNum);
    const e: [string, number] = [r.day, r.qty ?? 0];
    if (held) held.push(e);
    else entries.set(r.jobNum, [e]);
  }
  return {
    doneThrough: (job, day) => {
      const held = entries.get(job);
      if (!held) return null;
      return held.reduce((sum, [d, q]) => (d <= day ? sum + q : sum), 0);
    },
  };
}

export function completedOrderDays(rows: readonly AssemblyResult[], ledger: OrderLedger | null = null): CompletedOrderDay[] {
  // Each order's last completion in the rows read: where an order whose
  // quantity nobody knew is taken to have been finished.
  const lastDay = new Map<string, string>();
  // Each order's quantity: the OrderQty the board wrote from ASSY_Planning
  // (Planning1.csv's ProdQty) — on a row that also says what was left, the
  // mark that the board knew the order's quantity; without it OrderQty is
  // only that day's quantity. The same for every row of the order.
  const orderQtyOf = new Map<string, number>();
  for (const row of rows) {
    if (row.remainingQty != null && Number.isFinite(row.remainingQty) && (row.orderQty ?? 0) > (orderQtyOf.get(row.job) ?? 0)) {
      orderQtyOf.set(row.job, row.orderQty!);
    }
    if (!row.epicor && !(row.complete > 0)) continue;
    if ((lastDay.get(row.job) ?? '') < row.day) lastDay.set(row.job, row.day);
  }
  const out = rows
    .flatMap((row): CompletedOrderDay[] => {
      const due = day10(row.due);
      const e = row.epicor;
      const qty = e ? e.qty : row.complete;
      if (!e && !(qty > 0)) return [];
      const perUnit = hoursPerUnit(row);
      // In full: JobCompleted, or nothing left of it. A completion with a
      // RemainingQty above 0 is a part of the order. One with no RemainingQty
      // at all was confirmed without the order's quantity — nothing says it
      // was a part, so its last completion is taken as the order finished in
      // full; earlier ones are parts.
      const remaining = row.remainingQty ?? null;
      const known = remaining !== null && Number.isFinite(remaining);
      const orderQty = orderQtyOf.get(row.job) ?? null;
      // Reported to date: the export's running total, else what the row's
      // RemainingQty implies — the larger, should the export not reach back
      // to the order's first entries.
      const fromLedger = ledger?.doneThrough(row.job, row.day) ?? null;
      const fromRow = known && orderQty !== null ? orderQty - remaining! : null;
      const doneToDate = fromLedger === null && fromRow === null ? null : Math.max(fromLedger ?? 0, fromRow ?? 0);
      // In full once the quantity reported reaches the order's; with neither
      // known, its last completion (nothing says it was a part).
      const byQty = orderQty !== null && doneToDate !== null;
      const assumedFull = !row.completed && !byQty && !known && lastDay.get(row.job) === row.day;
      const finished = row.completed || (byQty ? doneToDate! >= orderQty! : (known && remaining! <= 0) || assumedFull);
      return [{
        job: row.job,
        day: row.day,
        line: lineLabel(row.line),
        partNum: e?.partNum ?? '',
        description: row.partDescription ?? '',
        qty,
        stdHours: e ? e.hours : perUnit === null ? 0 : round(qty * perUnit),
        due,
        // Judged against the order's Due Date on the day it was finished in
        // full. A part of it delivered after the Due Date is already late; a
        // part delivered before it says nothing yet about the order.
        onTime: !due ? null : finished ? row.day <= due : row.day > due ? false : null,
        finished,
        assumedFull,
        left: finished
          ? null
          : byQty
            ? { qty: Math.max(0, orderQty! - doneToDate!), of: orderQty }
            : known
              ? { qty: remaining!, of: row.orderQty && row.orderQty > 0 ? row.orderQty : null }
              : null,
        orderQty,
        doneToDate,
        people: e?.people.length ? e.people : names(row.operators),
        temps: (row.temps ?? []).filter((t) => t.name && t.hours > 0),
        confirmedBy: e?.confirmedBy ?? '',
      }];
    });
  return shareTempDays(out).sort((a, b) => b.day.localeCompare(a.day) || a.job.localeCompare(b.job));
}

/**
 * A temp's day is counted once, however many orders they are on.
 *
 * Their hours are typed on each order in the completed-orders dialog, and the
 * box starts at a full 7.5 h — so a temp on two orders was two days' work,
 * 15 h, against one person-day for anybody on the roster. Per temp per day,
 * the hours entered are now added up and held to one day: 7.5 h, or the
 * longest single entry where somebody typed more for overtime. When the
 * entries come to more than that, each order keeps its share of the day in
 * proportion to what was entered on it (7.5 + 7.5 → 3.75 each; 4 + 3.5
 * stands as typed).
 */
export function shareTempDays(done: readonly CompletedOrderDay[]): CompletedOrderDay[] {
  const byDay = new Map<string, number[]>();
  done.forEach((d, i) =>
    d.temps.forEach((t) => {
      const key = `${d.day}|${t.name.trim().toLowerCase()}`;
      byDay.set(key, [...(byDay.get(key) ?? []), i]);
    }),
  );
  const scale = new Map<string, number>();
  for (const [key, rows] of byDay) {
    const name = key.slice(key.indexOf('|') + 1);
    const hours = rows.flatMap((i) => done[i].temps.filter((t) => t.name.trim().toLowerCase() === name).map((t) => t.hours));
    const total = hours.reduce((a, h) => a + h, 0);
    const day = Math.min(total, Math.max(PRODUCTIVE_HOURS_PER_PERSON, ...hours));
    if (total > day) scale.set(key, day / total);
  }
  if (scale.size === 0) return [...done];
  return done.map((d) => ({
    ...d,
    temps: d.temps.map((t) => {
      const k = scale.get(`${d.day}|${t.name.trim().toLowerCase()}`);
      return k === undefined ? t : { ...t, hours: round(t.hours * k) };
    }),
  }));
}

/** Names once each, whatever their case, alphabetically. */
function distinctNames(all: readonly string[]): string[] {
  const seen = new Map<string, string>();
  for (const name of all) if (!seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

/** The completions a person is named on and/or of one order — the page's filter. */
export function filterCompletions(
  done: readonly CompletedOrderDay[],
  filter: { person?: string | null; job?: string | null },
): CompletedOrderDay[] {
  const person = filter.person?.toLowerCase();
  return done.filter(
    (d) => (!person || d.people.some((p) => p.toLowerCase() === person)) && (!filter.job || d.job === filter.job),
  );
}

/**
 * How each person's 7.5 h day is divided between the lines they finished
 * orders on, per day: `person (lower case)|day|line` → hours ('' = no line).
 * Somebody on one line has all 7.5 h there. Somebody on several:
 *
 * - a line they are alone on that day (nobody else named, no temp) gets its
 *   Std h — the hours that put it at 100% — and what is left of the 7.5 h
 *   goes to their other lines, by the number of orders they finished on each;
 * - lines they are alone on that need 7.5 h or more between them: the 7.5 h
 *   is split between all their lines by their Std h on each (a line they are
 *   alone on: all of its Std h; one shared: their share of its orders'), so
 *   every one of their lines reads the same efficiency;
 * - alone on every line and less than 7.5 h needed: the rest is spread over
 *   them by orders too (each then a little under 100%), so the lines always
 *   add up to the person's day — and to the floor's TOTAL, which counts them
 *   once.
 */
export function personLineHours(
  done: readonly CompletedOrderDay[],
  lineOf: (d: CompletedOrderDay) => string | null = (d) => d.line || null,
): Map<string, number> {
  const DAY = PRODUCTIVE_HOURS_PER_PERSON;
  // Everyone on each line each day, and what each person did on each.
  const crew = new Map<string, { names: Set<string>; temps: boolean; std: number }>();
  const mine = new Map<string, Map<string, number>>();
  // Their Std h on each line that day: an order's split among who finished it.
  const theirStd = new Map<string, number>();
  for (const d of done) {
    const line = lineOf(d) ?? '';
    const at = `${d.day}|${line}`;
    const c = crew.get(at) ?? { names: new Set<string>(), temps: false, std: 0 };
    for (const p of d.people) c.names.add(p.toLowerCase());
    c.temps ||= d.temps.length > 0;
    c.std += d.stdHours;
    crew.set(at, c);
    for (const p of d.people) {
      const who = `${p.toLowerCase()}|${d.day}`;
      const lines = mine.get(who) ?? new Map<string, number>();
      lines.set(line, (lines.get(line) ?? 0) + 1);
      mine.set(who, lines);
      theirStd.set(`${who}|${line}`, (theirStd.get(`${who}|${line}`) ?? 0) + d.stdHours / d.people.length);
    }
  }
  const out = new Map<string, number>();
  for (const [who, lines] of mine) {
    const day = who.slice(who.lastIndexOf('|') + 1);
    const give = (line: string, h: number): void => {
      out.set(`${who}|${line}`, (out.get(`${who}|${line}`) ?? 0) + h);
    };
    if (lines.size === 1) {
      give([...lines.keys()][0], DAY);
      continue;
    }
    const alone = [...lines.keys()].filter((line) => {
      const c = crew.get(`${day}|${line}`)!;
      return line !== '' && c.names.size === 1 && !c.temps;
    });
    const need = alone.reduce((t, line) => t + crew.get(`${day}|${line}`)!.std, 0);
    if (need >= DAY) {
      const std = (line: string): number => theirStd.get(`${who}|${line}`) ?? 0;
      const total = [...lines.keys()].reduce((t, line) => t + std(line), 0);
      for (const line of lines.keys()) give(line, total > 0 ? (DAY * std(line)) / total : DAY / lines.size);
      continue;
    }
    for (const line of alone) give(line, crew.get(`${day}|${line}`)!.std);
    const others = [...lines].filter(([line]) => !alone.includes(line));
    const pool = others.length ? others : [...lines];
    const orders = pool.reduce((t, [, k]) => t + k, 0);
    for (const [line, k] of pool) give(line, ((DAY - need) * k) / orders);
  }
  return out;
}

export function completionSummary(
  done: readonly CompletedOrderDay[],
  shareOf?: (person: string, d: CompletedOrderDay) => number,
): CompletionSummary {
  const last = new Map<string, CompletedOrderDay>();
  for (const d of done) {
    const held = last.get(d.job);
    if (!held || d.day > held.day) last.set(d.job, d);
  }
  // On time is an order's: the day it was finished in full (JobCompleted)
  // against its Due Date. An order still being finished is not judged yet,
  // however many of its parts came off before or after the date.
  const finishedOn = new Map<string, CompletedOrderDay>();
  for (const d of done) {
    if (!d.finished) continue;
    const held = finishedOn.get(d.job);
    if (!held || d.day < held.day) finishedOn.set(d.job, d);
  }
  const judged = [...finishedOn.values()].filter((d) => d.due !== null);
  // With `shareOf`, each person counts on a completion for the part of a
  // person-day it holds (personLineHours), so the orders of a line add up to
  // the line, and the lines to the floor.
  const personDays = shareOf
    ? done.reduce((t, d) => t + d.people.reduce((u, p) => u + shareOf(p, d), 0), 0)
    : new Set(done.flatMap((d) => d.people.map((p) => `${p.toLowerCase()}|${d.day}`))).size;
  const stdHours = round(done.reduce((s, d) => s + d.stdHours, 0));
  // Only the hours somebody is named against count, a temp included.
  const namedHours = done.reduce((s, d) => s + (d.people.length || d.temps.length ? d.stdHours : 0), 0);
  const tempHours = done.reduce((s, d) => s + d.temps.reduce((t, w) => t + w.hours, 0), 0);
  const hours = personDays * PRODUCTIVE_HOURS_PER_PERSON + tempHours;
  const perPersonDay = hours > 0 ? namedHours / (hours / PRODUCTIVE_HOURS_PER_PERSON) : null;
  return {
    orders: last.size,
    qty: done.reduce((s, d) => s + d.qty, 0),
    stdHours,
    people: new Set(done.flatMap((d) => d.people.map((p) => p.toLowerCase()))).size,
    names: distinctNames(done.flatMap((d) => d.people)),
    personDays,
    tempNames: distinctNames(done.flatMap((d) => d.temps.map((t) => t.name))),
    tempHours: round(tempHours),
    hours: round(hours),
    perPersonDay: perPersonDay === null ? null : round(perPersonDay),
    efficiency: perPersonDay === null ? null : Math.round((perPersonDay / PRODUCTIVE_HOURS_PER_PERSON) * 100),
    datedOrders: judged.length,
    onTimeOrders: judged.filter((d) => d.day <= d.due!).length,
    lateOrders: judged
      .filter((d) => d.day > d.due!)
      .map((d) => ({ job: d.job, day: d.day, due: d.due! }))
      .sort((a, b) => a.day.localeCompare(b.day) || a.job.localeCompare(b.job)),
  };
}

/** Each person's finished work, most standard hours first. */
export function completionsByPerson(done: readonly CompletedOrderDay[]): PersonCompletions[] {
  const by = new Map<string, { name: string; orders: Set<string>; hours: number; days: Set<string> }>();
  for (const d of done) {
    if (d.people.length === 0) continue;
    // Temps who helped take their share too, as one head each.
    const share = d.stdHours / (d.people.length + d.temps.length);
    for (const name of d.people) {
      const key = name.toLowerCase();
      const held = by.get(key) ?? { name, orders: new Set<string>(), hours: 0, days: new Set<string>() };
      held.orders.add(d.job);
      held.hours += share;
      held.days.add(d.day);
      by.set(key, held);
    }
  }
  return [...by.values()]
    .map((p) => {
      const perDay = p.hours / p.days.size;
      return {
        name: p.name,
        orders: p.orders.size,
        stdHours: round(p.hours),
        days: p.days.size,
        perDay: round(perDay),
        efficiency: Math.round((perDay / PRODUCTIVE_HOURS_PER_PERSON) * 100),
      };
    })
    .sort((a, b) => b.stdHours - a.stdHours || a.name.localeCompare(b.name));
}

/**
 * The window split by line, and each line by order. Lines come back in the
 * order given — the board's own left-to-right sequence — with anything the
 * caller does not recognise after them.
 */
export function completionsByLine(
  done: readonly CompletedOrderDay[],
  lineOrder: readonly string[] = [],
): LineCompletions[] {
  const byLine = new Map<string, CompletedOrderDay[]>();
  for (const d of done) {
    const key = d.line || NO_LINE;
    byLine.set(key, [...(byLine.get(key) ?? []), d]);
  }
  const rank = new Map(lineOrder.map((name, i) => [lineLabel(name).toUpperCase(), i]));
  const place = (line: string): number => rank.get(line.toUpperCase()) ?? lineOrder.length;
  // Each person's day on each line (personLineHours), shared equally by the
  // orders they finished on that line that day.
  const hours = personLineHours(done);
  const count = new Map<string, number>();
  const at = (p: string, d: CompletedOrderDay): string => `${p.toLowerCase()}|${d.day}|${d.line || ''}`;
  for (const d of done) for (const p of d.people) count.set(at(p, d), (count.get(at(p, d)) ?? 0) + 1);
  const shareOf = (p: string, d: CompletedOrderDay): number =>
    (hours.get(at(p, d)) ?? PRODUCTIVE_HOURS_PER_PERSON) / PRODUCTIVE_HOURS_PER_PERSON / (count.get(at(p, d)) ?? 1);
  return [...byLine.entries()]
    .sort(([a], [b]) => place(a) - place(b) || a.localeCompare(b))
    .map(([line, days]) => {
      const byJob = new Map<string, CompletedOrderDay[]>();
      for (const d of days) byJob.set(d.job, [...(byJob.get(d.job) ?? []), d]);
      return {
        line,
        summary: completionSummary(days, shareOf),
        orders: [...byJob.entries()]
          .map(([job, jobDays]) => ({
            job,
            partNum: jobDays.find((d) => d.partNum)?.partNum ?? '',
            description: jobDays.find((d) => d.description)?.description ?? '',
            days: new Set(jobDays.map((d) => d.day)).size,
            lastDay: jobDays.reduce((a, d) => (d.day > a ? d.day : a), ''),
            due: jobDays.find((d) => d.due)?.due ?? null,
            finished: jobDays.some((d) => d.finished),
            summary: completionSummary(jobDays, shareOf),
          }))
          .sort((a, b) => a.job.localeCompare(b.job)),
      };
    });
}

/** The Monday of a `YYYY-MM-DD` day's week. */
export function mondayOf(day: string): string {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * The last month, in weeks: the week `yesterday` is in and the four before it
 * (their Mondays), and the range of days to read for them.
 */
export function trendWeeks(yesterday: string, count = 5): { weeks: string[]; from: string; to: string } {
  const last = new Date(`${mondayOf(yesterday)}T12:00:00`);
  const weeks: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(last);
    d.setDate(last.getDate() - i * 7);
    weeks.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  }
  return { weeks, from: weeks[0], to: yesterday };
}

/** One week's efficiency for a group of completions; null with nobody named. */
const weekEfficiency = (days: readonly CompletedOrderDay[]): number | null => completionSummary(days).efficiency;

/**
 * Each line's efficiency, week by week — the trend beside the people table.
 * Weeks, not days: a completion credits the day an order was finished, so a
 * daily line swings from nothing to 300% on one big order and says little.
 */
export function weeklyLineEfficiency(
  done: readonly CompletedOrderDay[],
  weeks: readonly string[],
  lineOrder: readonly string[] = [],
): Array<{ name: string; values: (number | null)[] }> {
  return completionsByLine(done, lineOrder).map((line) => ({
    name: line.line,
    values: weeks.map((w) => weekEfficiency(done.filter((d) => d.line === line.line && mondayOf(d.day) === w))),
  }));
}

/** One person's efficiency, week by week; null for a week they finished nothing. */
export function weeklyPersonEfficiency(
  done: readonly CompletedOrderDay[],
  weeks: readonly string[],
  name: string,
): (number | null)[] {
  const key = name.toLowerCase();
  return weeks.map((w) => {
    const week = done.filter((d) => mondayOf(d.day) === w);
    return completionsByPerson(week).find((p) => p.name.toLowerCase() === key)?.efficiency ?? null;
  });
}

/** The whole floor's efficiency, week by week. */
export function weeklyEfficiency(done: readonly CompletedOrderDay[], weeks: readonly string[]): (number | null)[] {
  return weeks.map((w) => weekEfficiency(done.filter((d) => mondayOf(d.day) === w)));
}

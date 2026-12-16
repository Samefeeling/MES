/**
 * "Who finished it?" — Epicor's finished orders of the last working day, and
 * any of the week before that nobody has put names to yet (marked missed, so
 * none slips through), grouped by line in the board's own order, each offered with that line's
 * group on the board that day less anyone on leave, for the supervisor to
 * review and confirm — a line at a time, or all at once.
 *
 * It opens by itself once a session, the first time a signed-in supervisor
 * has orders in the window nobody has confirmed, and from the header chip at
 * any time. Typing or scanning an order number and pressing Enter confirms
 * that order with the names shown — the quick path for the common case where
 * the board already had the right crew on it.
 */

import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import type { AssemblyGanttView } from '@/engine/assembly/board';
import { RANGE_MAX_DAYS, clampRangeFrom, shortDay } from '@/engine/assembly/completedJobs';
import { signInAt, useSupervisorStore } from '@/store/supervisorStore';
import { hasNames, unconfirmedCount, useCompletionStore, type CompletionItem, type Person } from '@/store/completionStore';
import { Button } from '@/ui';
import { usePlanStore } from '@/store/planStore';
import { confirmCompletion, groupByLine, isMissed, loadCompletions } from './completions';
import { loadRecentTemps, saveRecentTemp, tempChoices } from './recentTemps';
import { toDayKey } from '@/lib/time';
import { PRODUCTIVE_HOURS_PER_PERSON } from '@/domain/assembly';

const windowText = (w: { from: string; to: string } | null): string =>
  !w ? '' : w.from === w.to ? shortDay(w.from) : `${shortDay(w.from)} – ${shortDay(w.to)}`;

const norm = (s: string): string => s.trim().toUpperCase();

/** Keep the dialog's data current with the board's own reads. */
export function useCompletions(board: AssemblyGanttView | null, readStamp: number | null): void {
  const unlocked = useSupervisorStore((s) => s.unlocked);
  const status = useCompletionStore((s) => s.status);
  const items = useCompletionStore((s) => s.items);
  const window = useCompletionStore((s) => s.window);
  const autoOpenedFor = useCompletionStore((s) => s.autoOpenedFor);
  const boardRef = useRef(board);
  boardRef.current = board;
  // Read again when the board fills in: the first board is drawn before the
  // saved plan is in, with no crew and, on the demo, no orders yet.
  const orders = board?.rowsByJob.size ?? -1;
  // …and again when who is where changes: the roster arriving after the
  // orders, a supervisor moving somebody to another line, leave being marked.
  // Names nobody has touched are then offered afresh.
  const workerLines = usePlanStore((st) => st.workerLines);
  const people = board?.workers.length ?? 0;
  const leave = JSON.stringify(board?.workerOnLeave ?? {});
  // …and again when the line layout changes — a line renamed, opened, moved,
  // upholstery switched to or from by process — so every order is grouped and
  // named under the board's lines as they are now (see `boardLayout`).
  // …and when the supervisor picks other days to look at.
  const range = useCompletionStore((s) => JSON.stringify(s.range));
  const layout = usePlanStore((st) =>
    JSON.stringify([st.lineNames, st.uplByProcess, st.virtualLines.map((v) => [v.key, v.name]), st.lineOrder]),
  );

  useEffect(() => {
    if (orders >= 0 && readStamp !== null && boardRef.current) void loadCompletions(boardRef.current, new Date(), readStamp);
  }, [orders, readStamp, workerLines, people, leave, layout, range]);

  useEffect(() => {
    if (status !== 'ready' || !unlocked || !window) return;
    const key = `${window.from}|${window.to}`;
    if (autoOpenedFor === key || unconfirmedCount(items) === 0) return;
    useCompletionStore.setState({ open: true, autoOpenedFor: key });
  }, [status, unlocked, window, items, autoOpenedFor]);
}

/** The header chip: how many are waiting, and the way back into the dialog. */
export function CompletedOrdersChip() {
  const status = useCompletionStore((s) => s.status);
  const items = useCompletionStore((s) => s.items);
  const setOpen = useCompletionStore((s) => s.setOpen);
  if (status === 'idle' || status === 'off') return null;
  const waiting = unconfirmedCount(items);
  return (
    <button
      type="button"
      className={`completed-chip${waiting ? ' waiting' : ''}${status === 'failed' ? ' failed' : ''}`}
      onClick={() => setOpen(true)}
      title="Orders Epicor shows finished on the last working day — and any of the past week nobody confirmed — and who finished them"
    >
      ✓ Completed{status === 'failed' ? ' · not read' : waiting ? ` · ${waiting} to confirm` : items.length ? ` · ${items.length}` : ''}
    </button>
  );
}

/** What a dragged name carries. */
const PERSON_TYPE = 'application/x-assembly-person';

const dragPerson = (person: Person) => (e: DragEvent<HTMLElement>) => {
  e.dataTransfer.setData(PERSON_TYPE, JSON.stringify(person));
  e.dataTransfer.setData('text/plain', person.name);
  e.dataTransfer.effectAllowed = 'copy';
};

/** The person dropped, if a name was. */
function droppedPerson(e: DragEvent<HTMLElement>): Person | null {
  try {
    const raw = e.dataTransfer.getData(PERSON_TYPE);
    const p = raw ? (JSON.parse(raw) as Person) : null;
    return p && typeof p.name === 'string' ? { id: String(p.id ?? ''), name: p.name } : null;
  } catch {
    return null;
  }
}

/** Handlers that let a name be dropped on an element; none while it is locked. */
function dropTarget(locked: boolean, onPerson: (p: Person) => void, setOver: (over: boolean) => void) {
  if (locked) return {};
  return {
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (!e.dataTransfer.types.includes(PERSON_TYPE)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop: (e: DragEvent<HTMLElement>) => {
      setOver(false);
      const p = droppedPerson(e);
      if (!p) return;
      e.preventDefault();
      onPerson(p);
    },
  };
}

function useRoster(board: AssemblyGanttView): Person[] {
  return useMemo(
    () =>
      board.workers
        .map((w) => ({ id: String(w.id), name: w.name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [board.workers],
  );
}

/**
 * A line's heading group: the people the board groups on the line that day,
 * less who was on leave. Each name can be dragged onto an order; Fill line
 * puts the whole group on every order of the line not yet confirmed.
 */
function LineGroupBar({ line, board, locked }: { line: string; board: AssemblyGanttView; locked: boolean }) {
  const group = useCompletionStore((s) => s.lineGroups[line]);
  const setLineGroup = useCompletionStore((s) => s.setLineGroup);
  const roster = useRoster(board);
  const [over, setOver] = useState(false);
  if (!group) return null;
  const chosen = new Set(group.people.map((p) => p.id || p.name));
  const add = (p: Person) => {
    if (!group.people.some((q) => (q.id && q.id === p.id) || q.name === p.name)) setLineGroup(line, [...group.people, p]);
  };
  return (
    <div
      className={`completed-group${over ? ' over' : ''}`}
      {...dropTarget(locked, add, setOver)}
      title="The line's group on the board that day, less anyone on leave. Drag a name onto an order, or Fill line."
    >
      <span className="completed-group-label">Group {shortDay(group.day)}:</span>
      {group.people.length === 0 && <span className="completed-none">nobody grouped on this line</span>}
      {group.people.map((p) => (
        <span key={p.id || p.name} className="completed-person drag" draggable={!locked} onDragStart={dragPerson(p)}>
          {p.name}
          {!locked && (
            <button type="button" aria-label={`Take ${p.name} out of the group`} onClick={() => setLineGroup(line, group.people.filter((q) => q !== p))}>
              ×
            </button>
          )}
        </span>
      ))}
      {!locked && (
        <select
          aria-label={`Add to ${line}'s group`}
          value=""
          onChange={(e) => {
            const p = roster.find((r) => r.id === e.target.value);
            if (p) add(p);
          }}
        >
          <option value="">+ Add</option>
          {roster
            .filter((r) => !chosen.has(r.id) && !chosen.has(r.name))
            .map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
        </select>
      )}
      {group.onLeave.length > 0 && (
        <span className="completed-leave">
          On leave:{' '}
          {group.onLeave.map((p) => (
            <span key={p.id || p.name} className="completed-person away" draggable={!locked} onDragStart={dragPerson(p)} title="On leave that day — drag if they did work it">
              {p.name}
            </span>
          ))}
        </span>
      )}
    </div>
  );
}

function PeoplePicker({ item, board, locked }: { item: CompletionItem; board: AssemblyGanttView; locked: boolean }) {
  const setPeople = useCompletionStore((s) => s.setPeople);
  const addPerson = useCompletionStore((s) => s.addPerson);
  const [over, setOver] = useState(false);
  const chosen = new Set(item.people.map((p) => p.id || p.name));
  const roster = useRoster(board);
  const key = item.completion.key;
  return (
    <div className={`completed-people${over ? ' over' : ''}`} {...dropTarget(locked, (p) => addPerson(key, p), setOver)}>
      {item.people.map((p) => (
        <span key={p.id || p.name} className="completed-person drag" draggable={!locked} onDragStart={dragPerson(p)}>
          {p.name}
          {!locked && (
            <button
              type="button"
              aria-label={`Remove ${p.name}`}
              onClick={() => setPeople(key, item.people.filter((q) => q !== p))}
            >
              ×
            </button>
          )}
        </span>
      ))}
      {!locked && (
        <select
          aria-label={`Add who finished ${item.completion.jobNum}`}
          value=""
          onChange={(e) => {
            const p = roster.find((r) => r.id === e.target.value);
            if (p) setPeople(key, [...item.people, p]);
          }}
        >
          <option value="">+ Add</option>
          {roster
            .filter((r) => !chosen.has(r.id) && !chosen.has(r.name))
            .map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
        </select>
      )}
      {item.people.length === 0 && locked && <span className="completed-none">—</span>}
      {!item.confirmed && !item.edited && item.offeredFrom !== 'line' && item.offeredFrom !== 'saved' && (
        <div className="completed-hint">
          {item.offeredFrom === 'order' && 'The board’s crew on this order (nobody grouped on this line). '}
          {item.offeredFrom === 'planning' && 'From ASSY_Planning (nobody grouped on this line). '}
          {item.offeredFrom === 'none' && 'Nobody grouped on this line — add who finished it. '}

        </div>
      )}
    </div>
  );
}

/**
 * Temporary help on the order — agency, or somebody lent from another
 * department, not on ASSY_Operator — typed by name with the hours they spent
 * on this order that day. KPIs · Assembly adds their hours to the line's.
 */
function TempPicker({ item, locked }: { item: CompletionItem; locked: boolean }) {
  const setTemps = useCompletionStore((s) => s.setTemps);
  const items = useCompletionStore((s) => s.items);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [hours, setHours] = useState(String(PRODUCTIVE_HOURS_PER_PERSON));
  const [hoursTyped, setHoursTyped] = useState(false);
  const [recent, setRecent] = useState(loadRecentTemps);
  const key = item.completion.key;
  const h = Number(hours);
  const valid = name.trim() !== '' && Number.isFinite(h) && h > 0 && h <= 24;
  /*
   * A temp's day is one day across every order they are on — KPIs · Assembly
   * counts it once (shareTempDays). The hours box starts at what is left of
   * their 8 h once they are on other orders that day, instead of another
   * full day, and says what the other orders already hold.
   */
  const usedElsewhere = (who: string): number =>
    items
      .filter((i) => i.completion.key !== key && i.completion.day === item.completion.day)
      .flatMap((i) => i.temps)
      .filter((t) => t.name.trim().toLowerCase() === who.trim().toLowerCase())
      .reduce((a, t) => a + t.hours, 0);
  const used = name.trim() ? usedElsewhere(name) : 0;
  const leftFor = (who: string): number => Math.max(0.25, Math.round((PRODUCTIVE_HOURS_PER_PERSON - (who.trim() ? usedElsewhere(who) : 0)) * 4) / 4);
  const onName = (value: string) => {
    setName(value);
    if (hoursTyped) return;
    setHours(String(leftFor(value)));
  };
  const put = (who: string, hrs: number) => {
    const clean = who.trim();
    const others = item.temps.filter((t) => t.name.toLowerCase() !== clean.toLowerCase());
    setTemps(key, [...others, { name: clean, hours: Math.round(hrs * 100) / 100 }]);
    setRecent(saveRecentTemp(clean));
    setName('');
    setHours(String(PRODUCTIVE_HOURS_PER_PERSON));
    setHoursTyped(false);
    setAdding(false);
  };
  const add = () => {
    if (valid) put(name, h);
  };
  /*
   * Temps added before — on this dialog's orders of the same day first, then
   * its other days', then the ones this browser remembers — offered as one press each: the name, and what is
   * left of their 8 h day. Typing narrows them to the names starting so.
   */
  const typed = name.trim().toLowerCase();
  const tempsOn = (same: boolean) =>
    items.filter((i) => (i.completion.day === item.completion.day) === same).flatMap((i) => i.temps.map((t) => t.name));
  const choices = tempChoices([tempsOn(true), tempsOn(false), recent], item.temps.map((t) => t.name))
    .filter((c) => !typed || c.toLowerCase().startsWith(typed))
    .slice(0, 8);
  if (locked && item.temps.length === 0) return null;
  return (
    <div className="completed-temps">
      {item.temps.map((t) => (
        <span key={t.name} className="completed-person temp" title={`Temporary help: ${t.hours} h on this order`}>
          {t.name} · {t.hours} h
          {!locked && (
            <button type="button" aria-label={`Remove ${t.name}`} onClick={() => setTemps(key, item.temps.filter((q) => q !== t))}>
              ×
            </button>
          )}
        </span>
      ))}
      {!locked &&
        (adding ? (
          <span className="completed-temp-form">
            <input
              autoFocus
              type="text"
              placeholder="Temp name"
              aria-label="Temporary helper's name"
              value={name}
              maxLength={40}
              onChange={(e) => onName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.stopPropagation();
                  add();
                } else if (e.key === 'Escape') {
                  e.stopPropagation();
                  setAdding(false);
                }
              }}
            />
            <input
              type="number"
              min="0.25"
              max="24"
              step="0.25"
              aria-label="Hours on this order"
              title="Hours they spent on this order that day"
              value={hours}
              onChange={(e) => {
                setHours(e.target.value);
                setHoursTyped(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.stopPropagation();
                  add();
                }
              }}
            />
            <span className="completed-temp-h">h</span>
            <button type="button" className="completed-temp-ok" disabled={!valid} onClick={add}>
              Add
            </button>
            <button type="button" className="completed-temp-cancel" aria-label="Cancel" onClick={() => setAdding(false)}>
              ×
            </button>
            {choices.length > 0 && (
              <span className="completed-temp-recent" aria-label="Temps added before">
                {choices.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className="completed-temp-pick"
                    title={`Add ${c} with ${leftFor(c)} h on this order`}
                    onClick={() => put(c, leftFor(c))}
                  >
                    {c} · {leftFor(c)} h
                  </button>
                ))}
              </span>
            )}
            {used > 0 && (
              <span className="completed-temp-used">
                {name.trim()} has {Math.round(used * 100) / 100} h on other orders this day — a day is counted once, at most {PRODUCTIVE_HOURS_PER_PERSON} h unless one entry says more.
              </span>
            )}
          </span>
        ) : (
          <button
            type="button"
            className="completed-temp-add"
            onClick={() => {
              // Another order's picker may have remembered a name since this one was drawn.
              setRecent(loadRecentTemps());
              setAdding(true);
            }}
            title="Somebody not on the roster helped on this order — agency, or lent from another department. Their hours count on KPIs · Assembly."
          >
            + Temp
          </button>
        ))}
    </div>
  );
}

/** Confirm every order with names in a list, unless it is already confirmed. */
const confirmEach = (items: readonly CompletionItem[]): void => {
  for (const item of items) {
    if (!item.confirmed && hasNames(item)) void confirmCompletion(item.completion.key);
  }
};

export function CompletedOrdersDialog({ board }: { board: AssemblyGanttView | null }) {
  const open = useCompletionStore((s) => s.open);
  const setOpen = useCompletionStore((s) => s.setOpen);
  const s = useCompletionStore();
  const unlocked = useSupervisorStore((st) => st.unlocked);
  const gated = useSupervisorStore((st) => st.required) && !unlocked;
  const gate = signInAt(useSupervisorStore((st) => st.hosted));
  const [query, setQuery] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [openOnly, setOpenOnly] = useState(false);
  const setRange = useCompletionStore((st) => st.setRange);
  const search = useRef<HTMLInputElement>(null);
  const lineOrder = usePlanStore((st) => st.lineOrder);
  const fillLine = useCompletionStore((st) => st.fillLine);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setNote(null);
    search.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, setOpen]);

  if (!open || !board) return null;

  const q = norm(query);
  const shown = s.items.filter((i) => (!q || norm(i.completion.jobNum).includes(q)) && (!openOnly || !i.confirmed));
  const today = toDayKey(new Date());
  const days = s.range ?? (s.window ? { from: s.missedFrom ?? s.window.from, to: s.window.to } : null);
  /** Pick other days: kept in order and to at most RANGE_MAX_DAYS. */
  const pick = (from: string, to: string) => {
    if (!from || !to) return;
    const [a, b] = from <= to ? [from, to] : [to, from];
    setRange({ from: clampRangeFrom(a, b), to: b });
  };
  const waiting = unconfirmedCount(s.items);
  const missedCount = s.items.filter((i) => isMissed(i, s.window) && !i.confirmed).length;

  const quickConfirm = () => {
    const exact = s.items.filter((i) => norm(i.completion.jobNum) === q);
    const hit = exact.length ? exact : shown;
    if (!q || hit.length === 0) {
      setNote(q ? `${query.trim()} is not among the finished orders.` : null);
      return;
    }
    if (hit.length > 1) {
      setNote(`${hit.length} orders match — type the whole number.`);
      return;
    }
    const item = hit[0];
    if (gated) return setNote(`Sign in as ${gate} to confirm.`);
    if (item.confirmed) return setNote(`${item.completion.jobNum} is already confirmed.`);
    if (!hasNames(item)) return setNote(`Add who finished ${item.completion.jobNum}, then confirm it.`);
    setNote(`${item.completion.jobNum} confirmed: ${[...item.people.map((p) => p.name), ...item.temps.map((t) => `${t.name} (temp)`)].join(', ')}.`);
    setQuery('');
    void confirmCompletion(item.completion.key);
  };

  const confirmAll = () => confirmEach(s.items);
  const groups = groupByLine(board, shown, lineOrder);

  return (
    <div className="ot-backdrop" role="dialog" aria-modal="true" aria-labelledby="completed-title" onClick={() => setOpen(false)}>
      <div className="completed-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="completed-head">
          <h2 id="completed-title">
            Completed orders <span className="completed-window">{windowText(s.range ?? s.window)}</span>
            {!s.range && missedCount > 0 && (
              <span className="completed-missed-count" title={`Finished since ${s.missedFrom ? shortDay(s.missedFrom) : 'last week'} with nobody confirmed — listed until they are`}>
                + {missedCount} missed since {s.missedFrom ? shortDay(s.missedFrom) : 'last week'}
              </span>
            )}
          </h2>
          <button type="button" className="completed-close" aria-label="Close" onClick={() => setOpen(false)}>
            ×
          </button>
        </div>
        <p className="ot-note">
          Finished in Epicor (CompletedJobs.csv), PMD and TBP excepted (TBP is not measured), grouped by line. Each order offers its line’s group on
          the board that day, less anyone on leave. Drag a name onto an order, or Fill line; + Temp adds temporary help with their hours on the order. Then confirm a line at a time. The names go to {s.local ? 'this demo only' : 'ASSY_CompletedJobs'}, which KPIs · Assembly reads.
        </p>
        {days && (
          <div className="completed-range">
            <label>
              From
              <input type="date" value={days.from} max={today} onChange={(e) => pick(e.target.value, days.to)} />
            </label>
            <label>
              To
              <input type="date" value={days.to} max={today} onChange={(e) => pick(days.from, e.target.value)} />
            </label>
            {s.range ? (
              <Button onClick={() => setRange(null)} title="Back to the orders asked about this morning">
                This morning
              </Button>
            ) : (
              <span className="completed-range-note">Pick days to look at every order finished in them (up to {RANGE_MAX_DAYS} days).</span>
            )}
            <label className="completed-open-only">
              <input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} />
              Not confirmed only
            </label>
          </div>
        )}
        {gated && <p className="ot-gate">Sign in as {gate} to confirm.</p>}
        {s.error && <p className="completed-error" role="alert">{s.error}</p>}
        {s.warnings.length > 0 && <p className="ot-note">{s.warnings.join(' · ')}</p>}

        <div className="completed-search">
          <input
            ref={search}
            type="search"
            placeholder="Order number — Enter confirms it"
            aria-label="Order number"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setNote(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                quickConfirm();
              }
            }}
          />
          {note && <span className="completed-note" role="status">{note}</span>}
        </div>

        <div className="completed-table-wrap">
          <table className="completed-table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Finished</th>
                <th>Part</th>
                <th>Line</th>
                <th className="num">Qty</th>
                <th className="num" title="Standard hours of the quantity, as Epicor values it">Std h</th>
                <th>Finished by</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {s.status === 'loading' && s.items.length === 0 && (
                <tr><td colSpan={8} className="completed-empty">Reading CompletedJobs.csv…</td></tr>
              )}
              {s.status !== 'loading' && shown.length === 0 && (
                <tr><td colSpan={8} className="completed-empty">{q ? 'No finished order with that number.' : openOnly && s.items.length ? 'Every order here is confirmed.' : 'Epicor shows no Assembly order finished in these days.'}</td></tr>
              )}
              {groups.map((group) => {
                const ready = group.items.filter((i) => !i.confirmed && hasNames(i));
                const open = group.items.filter((i) => !i.confirmed).length;
                return [
                  <tr key={`line:${group.line}`} className="completed-line">
                    <th colSpan={7}>
                      {group.line}
                      <span className="completed-line-count">
                        {group.items.length} {group.items.length === 1 ? 'order' : 'orders'}
                        {open ? ` · ${open} to confirm` : ' · all confirmed'}
                      </span>
                      <LineGroupBar line={group.line} board={board} locked={gated || open === 0} />
                    </th>
                    <th className="completed-act">
                      {open > 0 && !gated && (
                        <Button
                          disabled={!s.lineGroups[group.line]?.people.length}
                          onClick={() => fillLine(group.line)}
                          title={`Put ${group.line}'s group on every order of the line not yet confirmed`}
                        >
                          Fill line
                        </Button>
                      )}
                      {ready.length > 0 && (
                        <Button disabled={gated} onClick={() => confirmEach(ready)} title={`Confirm ${group.line}'s orders with the names shown`}>
                          Confirm line ({ready.length})
                        </Button>
                      )}
                    </th>
                  </tr>,
                  ...group.items.map((item) => {
                const c = item.completion;
                return (
                  <tr key={c.key} className={[item.confirmed ? 'done' : '', isMissed(item, s.window) ? 'missed' : ''].filter(Boolean).join(' ')}>
                    <td className="completed-job">{c.jobNum}</td>
                    <td>
                      {shortDay(c.day)} {c.lastAt.slice(11, 16)}
                      {isMissed(item, s.window) && !item.confirmed && (
                        <span className="completed-missed" title="Finished before this window and nobody has confirmed who finished it">missed</span>
                      )}
                    </td>
                    <td className="completed-part" title={c.description}>
                      <b>{c.partNum}</b> {c.description}
                    </td>
                    <td>{item.line}</td>
                    <td className="num">{c.qty.toLocaleString('en-AU')}</td>
                    <td className="num">{c.hours.toFixed(2)}</td>
                    <td>
                      <PeoplePicker item={item} board={board} locked={item.confirmed || gated} />
                      <TempPicker item={item} locked={item.confirmed || gated} />
                    </td>
                    <td className="completed-act">
                      {item.confirmed ? (
                        <span className="completed-ok" title={item.confirmedBy ? `Confirmed by ${item.confirmedBy}` : 'Confirmed'}>
                          ✓ {item.confirmedBy || 'Confirmed'}
                          {!gated && (
                            <button
                              type="button"
                              className="completed-change"
                              onClick={() =>
                                useCompletionStore.setState((st) => ({
                                  items: st.items.map((i) => (i.completion.key === c.key ? { ...i, confirmed: false } : i)),
                                }))
                              }
                            >
                              Change
                            </button>
                          )}
                        </span>
                      ) : (
                        <Button
                          variant="primary"
                          disabled={gated || item.saving || !hasNames(item)}
                          onClick={() => void confirmCompletion(c.key)}
                        >
                          {item.saving ? 'Saving…' : 'Confirm'}
                        </Button>
                      )}
                      {item.error && <div className="completed-error">{item.error}</div>}
                    </td>
                  </tr>
                );
                  }),
                ];
              })}
            </tbody>
          </table>
        </div>

        <div className="ot-actions">
          <Button
            variant="primary"
            disabled={gated || !s.items.some((i) => !i.confirmed && hasNames(i))}
            onClick={confirmAll}
          >
            Confirm all with names ({s.items.filter((i) => !i.confirmed && hasNames(i)).length})
          </Button>
          <Button onClick={() => setOpen(false)}>{waiting ? 'Later' : 'Close'}</Button>
        </div>
      </div>
    </div>
  );
}

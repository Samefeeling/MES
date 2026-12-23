/**
 * One order's bar on the day grid. Draggable left/right to move its start day;
 * coloured by how the Expect Date compares with the Due Date.
 *
 * The bar spans start to Expect Date and is drawn as one block per stretch of
 * open days (`barBlocks`): a public holiday or an RDO shows through between
 * two blocks. Weekend gaps appear only while weekend columns are enabled; with
 * them hidden, Friday and Monday meet on the compact working-day axis.
 *
 * ## Short orders
 *
 * A couple of hours of work is a few pixels wide, and a label crammed into
 * those pixels came out as a single clipped character — which named nothing
 * and read as a graphical glitch. So the label lives *outside* a bar too
 * narrow to hold it, in the empty grid to its right, and a bar under half a
 * day says how long it is in hours as well: the block itself is down to its
 * minimum width by then and no longer means anything to the eye.
 */

import type { CSSProperties } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import type { OrderRow } from '@/engine/assembly/board';
import { openDaysBetween, workingSpans } from '@/engine/assembly/dates';
import { barBlocks } from './barBlocks';
import { completedFraction, remainingHours } from '@/engine/assembly/duration';
import { formatDay, formatTime } from '@/lib/time';
import { signInAt, useSupervisorStore } from '@/store/supervisorStore';
import { barTag, missingBarReason, timelineDayOffset, unstaffedStretches, unstaffedWindow } from './boardView';
import type { DayAxis } from './dayAxis';
import type { MarkedMove } from './groupMove';
import { jobNumOf } from '@/domain/routing';
import { CHANGE_NAME, CHANGE_SHORT, changeShortLabel } from '@/engine/assembly/pressPlan';

export const DRAG_TYPE_BAR = 'order-bar';

/** Narrowest a block may be drawn and still be seen. */
const MIN_PIECE_PX = 10;


export function OrderBar({
  row,
  horizonStart,
  axis,
  gridWidth,
  showWeekends,
  readOnly = false,
  selected,
  dependencyRelated,
  marked = false,
  overdue = false,
  moveWith,
  floorISO = null,
  onSelect,
  onMark,
  onDependencyHover,
}: {
  row: OrderRow;
  horizonStart: Date;
  /** Where each day sits along the grid, and how wide it is. */
  axis: DayAxis;
  /** Full width of the day grid, so a tag near the end flips to the left. */
  gridWidth: number;
  showWeekends: boolean;
  /** PMD rows mirror the moulding plan — shown, never scheduled here. */
  readOnly?: boolean;
  selected: boolean;
  dependencyRelated: boolean;
  /** Ticked with Ctrl held, to be moved with the rest of the marked set. */
  marked?: boolean;
  /** Past its Due Date and not finished. */
  overdue?: boolean;
  /**
   * Every marked order and the day its bar is drawn on, so a drag can move the
   * whole set by the same number of columns. Only the bar being dragged reads
   * it, but it has to travel in the drag payload, which is set up here.
   */
  moveWith?: MarkedMove[];
  /**
   * The earliest day this order may begin, whatever the drag asks for — today,
   * material still on a PO, a component not finished yet. The drop reads it so
   * a drag the schedule was always going to refuse writes nothing at all.
   */
  floorISO?: string | null;
  onSelect: (jobId: string, at?: { x: number; y: number }) => void;
  onMark: (jobId: string) => void;
  onDependencyHover: (jobId: string | null) => void;
}) {
  const id = String(row.job.id);
  /*
   * Moving an order is a change to the shared plan — it pins a start day, it
   * can move the order to another line, and the pinned day goes out to the
   * production list as this order's start. Putting a name on an order has been
   * behind the supervisor gate since the beginning; moving the order itself
   * was not, which had it backwards. See `store/supervisorStore` for what this
   * gate is and is not.
   */
  const unlocked = useSupervisorStore((s) => s.unlocked);
  const gate = signInAt(useSupervisorStore((s) => s.hosted));
  /* Which day the bar is drawn on, worked out before the hook rather than
     after the early return below it: a drag reads pixels off the axis from
     *here*, and with columns of different widths there is no single number of
     pixels that a day is worth. */
  const fromDay = row.start
    ? timelineDayOffset(row.start, horizonStart, showWeekends)
    : 0;
  const dragLocked =
    readOnly || !unlocked || Boolean(row.actualStart) || row.completedToday;
  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useDraggable({
      id: `bar:${id}`,
      disabled: dragLocked,
      // The drop handler moves the bar from where it is drawn, which is not
      // necessarily where the planner last pinned it: the line's capacity, a
      // predecessor or a weekend may have pushed it out. Sending the rendered
      // start makes the drag land exactly where the pointer let go.
      data: {
        type: DRAG_TYPE_BAR,
        jobId: id,
        startISO: row.start ? row.start.toISOString() : null,
        // The columns are live — zoomed together, dragged one at a time — so
        // the pixels-to-days conversion travels with the drag rather than
        // assuming any one column width.
        axis,
        fromDay,
        showWeekends,
        floorISO,
        // Only meaningful when this bar is one of the marked ones; the drop
        // handler checks that before moving anything but this order.
        moveWith,
      },
    });

  if (!row.start || row.days === null) {
    // Which of the four reasons to name, and the rest of them on hover — see
    // `missingBarReason`.
    const missing = missingBarReason(row);
    /*
     * Drawn against the Due Date rather than at the left edge: the box ends
     * on the Due Date and reaches back to the last day the work can start
     * (see `unstaffedWindow`), so an order with nobody on it still shows the
     * planner the days it has to be fitted into. Past the grid's edge it is
     * held to the edge; an order already too late sits where it can start.
     */
    const window = readOnly ? null : unstaffedWindow(row);
    const at = (date: Date) =>
      Math.min(Math.max(axis.x(timelineDayOffset(date, horizonStart, showWeekends)), 0), gridWidth);
    /*
     * One box per stretch of days the factory is open, as a bar is one block
     * per stretch: a Due Date on the first day back from a shutdown used to
     * lay a single box across every holiday and RDO before it, which read as
     * work planned on them. Stretches that meet on the grid — either side of
     * a weekend the axis is not drawing — are one box.
     */
    const stretches = window ? unstaffedStretches(window, row.overtime) : [];
    const boxes = stretches
      .map((stretch) => ({ left: at(stretch.from), right: at(stretch.to) }))
      .reduce<{ left: number; right: number }[]>((out, box) => {
        const previous = out.at(-1);
        if (previous && box.left - previous.right <= 1) previous.right = Math.max(previous.right, box.right);
        else out.push({ ...box });
        return out;
      }, []);
    // Off the edge of the grid a stretch has no width; the last is kept so
    // the order still has a box, held to the edge.
    const drawn = boxes.filter((box, i) => box.right - box.left > 0 || i === boxes.length - 1);
    const split = !window?.late && drawn.length > 1;
    // The reason is written once, in the widest box.
    const labelled = drawn.reduce(
      (widest, box, i) => (box.right - box.left > drawn[widest].right - drawn[widest].left ? i : widest),
      0,
    );
    const placedAt = (box: { left: number; right: number }): CSSProperties =>
      window?.late
        ? { left: box.left + 4 }
        : { right: gridWidth - box.right, width: Math.max(box.right - box.left, 0) };
    const when = window
      ? window.late
        ? `\nCannot make its Due Date ${formatDay(row.job.dueDate!)} — the earliest it can start is ${formatDay(stretches[0].from)}`
        : `\nTo make its Due Date ${formatDay(window.to)}, start by ${formatDay(window.from)}`
      : '';
    const box = (style: CSSProperties | undefined, label: boolean, key?: number) => (
      <button
        key={key}
        type="button"
        className={`bar-missing${missing.material ? ' short-material' : ''}${window ? ' placed' : ''}${split ? ' part' : ''}${window?.late ? ' late' : ''}${marked ? ' marked' : ''}${overdue ? ' overdue' : ''}${row.overtime ? ' overtime' : ''}`}
        style={style}
        title={missing.title + when + (row.overtime ? '\nWeekend overtime approved — it runs straight through the weekend' : '')}
        onClick={(event) => {
          event.stopPropagation();
          // Ctrl marks it, as on a bar — for the right-click menu; nothing
          // here is drawn to be dragged.
          if (event.ctrlKey || event.metaKey) {
            onMark(id);
            return;
          }
          onSelect(id, { x: event.clientX, y: event.clientY });
        }}
        onMouseEnter={() => onDependencyHover(id)}
        onMouseLeave={() => onDependencyHover(null)}
      >
        {label ? missing.label : '\u00a0'}
      </button>
    );
    if (!window) return box(undefined, true);
    if (!split) return box(placedAt(drawn[labelled]), true);
    return <>{drawn.map((piece, i) => box(placedAt(piece), i === labelled, i))}</>;
  }

  // A press row's day is 24 hours; an assembly row's is the white shift.
  const fullDay = Boolean(row.job.press);
  const axisOffset = (date: Date) =>
    timelineDayOffset(date, horizonStart, showWeekends, fullDay);
  const offsetDays = axisOffset(row.start);
  const left = axis.x(offsetDays);
  const end = row.expectDate ?? row.planThrough ?? row.start;
  // When weekends are hidden, their zero-width dates are removed from the
  // coordinate system rather than leaving blank columns behind.
  const span = Math.max(0, axisOffset(end) - offsetDays);
  // Measured on the axis rather than multiplied by a column width: the days a
  // bar covers need not be the same width as each other.
  const width = Math.max(
    axis.x(offsetDays + span) - left,
    MIN_PIECE_PX * 2,
  );

  // Two kinds of order run straight through: one the supervisor has approved
  // for the weekend, and a moulding row — the presses keep their own calendar,
  // and this lane mirrors their plan rather than restating it in our hours.
  const continuous = row.overtime || readOnly;
  const spans = !readOnly
    ? barBlocks(row.crewDays, continuous, (at) => axis.x(axisOffset(at)))
    : workingSpans(row.start, end, continuous).map((span) => ({ ...span, run: 0 }));
  const worked = spans.reduce((s, p) => s + p.worked, 0);
  const completion = completedFraction(row.job);
  // Days of work already booked, in the same units as `WorkingSpan.worked`.
  const doneDays = completion * worked;

  const pieces = (
    spans.length > 0
      ? spans.map((piece) => ({
          key: piece.from.getTime(),
          run: piece.run,
          from: piece.from,
          to: piece.to,
          left: axis.x(axisOffset(piece.from)) - left,
          width: Math.max(
            axis.x(axisOffset(piece.to)) - axis.x(axisOffset(piece.from)),
            0,
          ),
          // How much of this stretch is already finished.
          done:
            piece.worked > 0
              ? Math.min(
                  1,
                  Math.max(0, (doneDays - piece.workedBefore) / piece.worked),
                )
              : 0,
        }))
      : // A closed order has no span left to draw, but still needs a handle.
        [{ key: 0, run: 0, from: row.start, to: end, left: 0, width, done: 1 }]
  )
    .filter((piece) => piece.width > 0)
    .map((piece) => ({
      ...piece,
      width: Math.max(piece.width, MIN_PIECE_PX),
    }));

  /*
   * The days in the middle of the run that the order is not worked, drawn as
   * part of the bar rather than as the absence of one.
   *
   * Two holes can open between two blocks and they mean opposite things. A
   * weekend is the factory being shut: the closed-day stripe shows through and
   * that is the whole explanation. An *open* day is this order's crew being on
   * another one — and drawn the same way it read as two orders, so the planner
   * dragged the bar back together, which pins it and books that person on both
   * at once. So the pause keeps the bar joined, says how long it is, and the
   * title says which order took the days.
   */
  const links = pieces.slice(1).flatMap((piece, i) => {
    const previous = pieces[i];
    // Two blocks of one run are parted by closed days and nothing else: the
    // closed-day stripe shows through, and there is no pause to draw.
    if (piece.run === previous.run) return [];
    const idle = openDaysBetween(previous.to, piece.from, continuous);
    const left = previous.left + previous.width;
    const linkWidth = piece.left - left;
    // Any visible gap is joined, not only one that swallows whole days. On the
    // clock a hole can be an afternoon — the crew are on another order until
    // quarter to three — and half a column of white between two blocks reads
    // as two orders exactly as a whole column did.
    return linkWidth > 1
      ? [{ key: `link-${previous.key}`, left, width: linkWidth, idle: idle.length }]
      : [];
  });
  const idleDays = links.reduce((sum, link) => sum + link.idle, 0);
  /** A hole that costs less than a whole day — an hour, or an afternoon. */
  const partDayGap = links.some((link) => link.idle === 0);
  const pausedFor = [
    ...new Set((row.pauses ?? []).flatMap((pause) => pause.heldBy)),
  ];
  /*
   * The other half of the same story. Dragging a bar over its own pause closes
   * the hole, and it is easy to read that as the board having found room —
   * what it actually did was pin the order, and a pinned order consults no
   * diary. So the bar says whose day it is now spending twice.
   */
  const nameOf = (workerId: string) =>
    row.workers.find((worker) => String(worker.id) === workerId)?.name ??
    workerId;
  const clashes = row.doubleBooked ?? [];
  const clashedWith = [...new Set(clashes.map((clash) => clash.withJob))];
  const clashedNames = [...new Set(clashes.map((clash) => nameOf(clash.workerId)))];

  /*
   * Every stretch of this bar can come out zero-width, and the whole bar used
   * to vanish when it did — `return null`, no block and no row content.
   *
   * It happens whenever all of an order's work falls on days the axis is not
   * drawing: the compact working-week axis gives Saturday and Sunday no width,
   * and a press job runs on a Sunday often enough, because the moulding lane
   * keeps moulding's own calendar rather than our shifts. An order approved for
   * weekend overtime and nothing else goes the same way.
   *
   * A missing bar is worse than a small one. It leaves a row with nothing in
   * it, and — because a dependency arrow is drawn between two bars — it takes
   * the line to whatever was waiting on that order with it, so the successor
   * reads as though nothing were holding it up. So the order keeps a marker on
   * the seam the hidden days collapse to, and the tooltip says why it is one.
   */
  const offAxis = pieces.length === 0;
  const drawn = offAxis
    ? [{ key: 0, left: 0, width, done: completion }]
    : pieces;

  /*
   * The left edge is not the planner's to choose.
   *
   * A component this order is made from has not been finished yet, so the bar
   * is standing against that date and a drag towards it comes straight back —
   * correctly, and, until now, in silence: you could pull the same bar left a
   * dozen times, watch it return each time, and never be told that the thing
   * holding it was the cover being sewn on the next line down. The order knows
   * which one it is waiting for; the bar now says so, and carries a stop
   * against the edge that will not move.
   */
  const heldBy = row.waitingOn ? jobNumOf(String(row.waitingOn.onJobId)) : null;
  // A press order is drawn in its product's colour, the way the moulding
  // floor knows it.
  const product = row.job.press?.hex ?? null;
  const noColour = Boolean(row.job.press) && !product;

  // A couple of hours of work is a few pixels of bar; where the label cannot
  // fit inside it, the tag goes in the empty grid beside the block.
  const tag = barTag({
    // The label the floor reads — the order number, without the `#seq` row
    // key a routed order carries. The bar keeps the full id for its drag and
    // its data attributes; only what it prints is trimmed, the same as the
    // order number in the row.
    jobId: jobNumOf(id),
    hours: remainingHours(row.job),
    spanDays: span,
    width,
    left,
    gridWidth,
    overtime: row.overtime,
  });

  /*
   * The changeover that follows a press order, on the end of its bar.
   *
   * It used to be a row of its own between the two orders, which put a row on
   * the left for every die and colour swap and buried the orders among them.
   * A changeover is the end of one order and the start of the next, so it is
   * written there — what changes, in the PMD sheet's colours (die change red,
   * insert orange, colour amber) — with an arrow from the end of the bar down
   * to the order it changes over to (DependencyArrows). Its length is not
   * drawn: the gap before the next order shows it.
   */
  const after = row.changeAfter ?? null;
  const changeText = after ? `${CHANGE_SHORT[after.change.kind]} ${changeShortLabel(after.change)}` : '';
  const changeTitle = after
    ? `${CHANGE_NAME[after.change.kind]} · ${after.change.hours} h · ${changeShortLabel(after.change)}` +
      ` — then ${jobNumOf(after.change.toJob)}`
    : '';
  /* An order label already out in the grid takes the change along with it;
     one inside the bar leaves the change its own label out there. Flipped to
     the left, the two part. */
  const changeInTag = Boolean(after) && tag.outside && !tag.flip;

  return (
    <div
      ref={setNodeRef}
      data-job-id={id}
      className={`bar ${row.status.color} ${selected ? 'selected' : ''} ${
        isDragging ? 'dragging' : ''
      } ${dependencyRelated ? 'dependency-related' : ''} ${
        readOnly ? 'readonly' : ''
      } ${row.overtime ? 'overtime' : ''} ${
        drawn.length > 1 ? 'split' : ''
      } ${idleDays > 0 || partDayGap ? 'paused' : ''} ${
        offAxis ? 'off-axis' : ''
      } ${!unlocked ? 'locked' : ''} ${clashes.length > 0 ? 'clash' : ''} ${
        heldBy ? 'held' : ''
      } ${tag.stub ? 'stub' : ''} ${
        tag.outside ? 'tagged' : ''
      } ${tag.flip ? 'tag-left' : ''} ${marked ? 'marked' : ''} ${
        row.actualStart ? 'started' : ''
      } ${overdue ? 'overdue' : ''} ${product ? 'product' : ''} ${noColour ? 'no-colour' : ''}`}
      style={{
        left,
        width,
        transform: CSS.Translate.toString(transform),
        ...(product
          ? ({ '--product': product, '--product-ink': inkOn(product) } as CSSProperties)
          : {}),
      }}
      onClick={(e) => {
        e.stopPropagation();
        // Ctrl (or Cmd on a Mac) ticks the bar into the set being moved
        // together, and deliberately does not open the detail: marking a run
        // of orders and reading one of them are different jobs.
        if (e.ctrlKey || e.metaKey) {
          onMark(id);
          return;
        }
        onSelect(id, { x: e.clientX, y: e.clientY });
      }}
      onMouseEnter={() => onDependencyHover(id)}
      onMouseLeave={() => onDependencyHover(null)}
      title={
        `${jobNumOf(String(row.job.id))} · ${row.days.toFixed(1)} d worked with ${row.workers.length}` +
        (row.job.press?.color ? ` · ${row.job.press.color}` : '') +
        (row.job.press?.hexFrom
          ? ` · drawn as ${row.job.press.hexFrom}: no ColorHex for ${row.job.partNum} in PMD_ProductDieColor`
          : '') +
        (noColour ? ` · no ColorHex for ${row.job.partNum} in PMD_ProductDieColor` : '') +
        (after ? `\n${changeTitle}` : '') +
        (readOnly ? '' : ` · position ${row.slot + 1} of ${row.line.parallelOrders}`) +
        (idleDays > 0
          ? ` · put down for ${idleDays} working day${idleDays === 1 ? '' : 's'}` +
            (pausedFor.length > 0
              ? ` — its crew are on ${pausedFor.join(', ')}`
              : ' — nobody on it is free those days')
          : partDayGap
            ? ' · put down for part of a day' +
              (pausedFor.length > 0
                ? ` — its crew are on ${pausedFor.join(', ')}`
                : ' — its crew are on something else')
            : drawn.length > 1
              ? ' · pauses over the weekend'
              : '') +
        (offAxis
          ? ' · runs entirely on days this axis is hiding — show Weekends to see it'
          : '') +
        (row.overtime ? ' · weekend overtime approved' : '') +
        (row.materialReadyAt && !row.actualStart
          ? ` · short material on order, available ${formatDay(row.materialReadyAt)} — it does not start before then`
          : '') +
        (heldBy
          ? ` · cannot start before ${heldBy} is finished, so it will not drag any earlier`
          : '') +
        (clashes.length > 0
          ? ` · ${clashedNames.join(', ')} ${
              clashedNames.length === 1 ? 'is' : 'are'
            } on ${clashedWith.join(', ')} the same day — only one of the two ` +
            'can have them'
          : '') +
        (row.actualStart
          ? ` · started on the floor ${formatDay(new Date(row.actualStart.startedAt))} ` +
            formatTime(new Date(row.actualStart.startedAt)) +
            (row.actualStart.overrideReason
              ? ` (override: ${row.actualStart.overrideReason})`
              : '')
          : '') +
        ` · ${Math.round(completion * 100)}% complete` +
        ` · ${row.status.reason}` +
        (!unlocked && !readOnly
          ? ` · sign in as ${gate} to move it`
          : '')
      }
      {...(dragLocked ? {} : listeners)}
      {...(dragLocked ? {} : attributes)}
    >
      {links.map((link) => (
        <div
          key={link.key}
          className="bar-link"
          style={{ left: link.left, width: link.width }}
          aria-hidden="true"
        />
      ))}
      {drawn.map((piece) => (
        <div
          key={piece.key}
          className="bar-piece"
          style={{ left: piece.left, width: piece.width }}
        >
          {piece.done > 0 && (
            <div
              className="bar-progress"
              style={{ width: `${piece.done * 100}%` }}
            />
          )}
        </div>
      ))}
      {after && (
        /* Where the arrow to the next order leaves from: the end of the bar. */
        <i
          className={`bar-change-at ${after.change.kind}`}
          data-change-to={after.change.toJob}
          style={{ left: width }}
          aria-hidden="true"
        />
      )}
      {/* One tag, so that outside the bar the three parts stay together. */}
      <span
        className="bar-tag"
        data-job-label={id}
      >
        <span className="bar-label">{tag.text}</span>
        {row.overtime && (
          <span className="bar-ot" title="Weekend overtime approved">
            OT
          </span>
        )}
        {changeInTag && (
          <span className={`bar-change-text ${after!.change.kind}`} title={changeTitle}>
            {changeText}
          </span>
        )}
      </span>
      {after && !changeInTag && (
        <span
          className={`bar-change-tag ${after.change.kind}`}
          style={{ left: width + 6 }}
          title={changeTitle}
        >
          <span className={`bar-change-text ${after.change.kind}`}>{changeText}</span>
        </span>
      )}
    </div>
  );
}

/** Black or white, whichever reads on `hex` (WCAG relative luminance). */
function inkOn(hex: string): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return '#111827';
  const lin = (h: string) => {
    const c = parseInt(h, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const l = 0.2126 * lin(m[1]) + 0.7152 * lin(m[2]) + 0.0722 * lin(m[3]);
  // Contrast with white is 1.05 / (l + 0.05); with black (l + 0.05) / 0.05.
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.05 ? '#ffffff' : '#111827';
}

# KPI plan and efficiency

The KPI page reads signed production records for output. Its plan depends on
the period:

- **The plan of record — PMD_ShiftPlan.** Every press in every shift has its
  plan written an hour before the shift and kept up with Planning.csv while
  it runs (see below), with its die changes
  given their four hours as on the Assembly board. Last 24h and wider periods
  alike judge a press-shift by that row, whether the press ran or not: a
  press planned for a shift and left idle (no crew, no material) shows 0
  against its plan instead of dropping out of the denominator — and so does
  one that booked work nobody has signed off yet.
- **Without a kept plan** (shifts before PMD_ShiftPlan held every press):
  Last 24h plans from Planning.csv as it stands, and a wider period adds up
  what each sign-off saved (PMD_Production.ScheduleAttain and SchedulePlan).
  Planning.csv is overwritten on every export, so it is not a historical plan
  source — which is why the plan is kept.

**The plan never leaves the denominator.** Whatever happened on the floor —
press idle, operator never booked, supervisor never signed — the pieces the
plan asked for stay in Σ plan, and only signed Good is credited against them.
Example, Monday 12 Oct 2026: MES had rows for 902 planned pieces, but the plan
was 1,231 — 1300T's night (128, booked and not signed) and 320T's night (200,
nothing booked) were missing. Credited 615: 50%, not the 68% the page showed
before.

Every figure is a sum of Machine + Shift + Job plan lines
(`AttainmentTuple` in `src/core/kpi-attainment.ts`), so machine, shift,
order, category and floor totals cannot be judged by different rules.

## Schedule Adherence — the definition

    Schedule Adherence = Σ standard hours earned ÷ Σ standard hours planned

- **Planned standard hours** of a plan line = the pieces the plan of record
  asked of the order in the shift × the part's standard hours per piece
  (JobOper_ProdStandard).
- **Earned standard hours** = min(signed Good, planned pieces) × the same
  standard. Over-producing one order earns nothing extra, and output on an
  order the shift's plan did not have earns nothing.
- **One formula at every level** (`attainmentOfTuples` over lines priced by
  `withStandardHours`): a press in a shift, a press over a day, a shift
  across the floor (the Day / Afternoon / Night rows at the foot of the
  table), a part category, and the whole period (the TOTAL row and the
  tile).

Why standard hours: pieces of different parts cannot be added — 11,000 caps
and 120 chair shells are not 11,120 of anything, and by pieces the caps are
the floor's figure. The floor used to be the plain average of the presses'
percentages to get round that, which gave a press planned for one hour the
same say as one planned for twenty-four. Standard hours add up, and weigh
each press by what was asked of it. Example: 125T planned 11,000 caps (8 h)
and made none; 1600T made 108 of 120 shells (8 h). By pieces 1%; averaged
50%; by standard hours 7.2 ÷ 16 = 45%.

The standard of a line (`hoursPerPiece` in `ui/kpi.ts`): the CycleTime on
the order's signed rows, else Planning.csv's, else what its kept plan implies
(hours ÷ pieces). A line with no known rate has no hours: the figure shows
"—" rather than a guess. A press-shift known only by what its sign-off saved
(no order lines) is priced at the order that made most of it, never above
the shift's eight hours.

Always counted: a planned press that did not run (0 earned); a shift booked
and not signed off (plan counts, nothing earned until signed). Not judged: a
press-shift with nothing planned. The plan is reduced only by the standard
changeover allowance and Break/Relief the shift booked, and only when the plan left
no room for them (`keptPlanShare`).

The sections below say where each line's planned pieces come from; they are
unchanged. PMD_Production.ScheduleAttain / SchedulePlan, saved at sign-off,
stay in pieces (credited = ScheduleAttain × SchedulePlan).


### The standby press

Planning loads one press more than a shift has people for, so that a crew
whose press or material fails has somewhere to go. That press is
contingency, not commitment: four operators cannot run five presses, and a
shift held to all five is capped at 80 % however well it runs.

`withStandbyPress` (core/kpi-attainment.ts), per shift across the floor:

- **When.** More presses carry a plan than the shift had people to run
  them. Those people are the lead operator of each signed sheet, each
  person once (`pressCrewsByShift`, core/crew.ts), with three rules:
  - somebody who only covered a break led no sheet and is not counted;
  - a **supervisor** of the shift — whoever signed its supervisor Quality
    Checks (the second in charge, when the supervisor is away) and a named
    Supervisor who signed a check of the shift; the names on the sheets
    where no supervisor check was signed (`shiftSupervisors`). Not the
    People list: a second in charge is on it as a supervisor and runs a
    press on other shifts — is counted
    only when a sheet in their name has run time on it. A supervisor
    relieves breaks and sets presses up: a die change on the standby is not
    a press being run. An operator is counted for any sheet they lead, so a
    press with a crew that is down all shift is still held to its plan;
  - somebody whose only press had **no plan** (hot stamp on new parts, say)
    is not free for a press that had one, and is not counted.

  Each press still awaiting sign-off counts as crewed. A shift with nobody
  on record yet is left alone.
- **Presses that run unattended** are outside the head-count on both
  sides: such a press needs nobody, a sheet on it gives nobody a press to
  their name, and it is never the standby — its plan always counts.
  - 125T and 150T, always: the die setter sets them up and they run by
    themselves, whoever's name is on the sheet (`UNATTENDED_PRESSES`).
  - 320T and 550T (`SOMETIMES_UNATTENDED_PRESSES`), on a shift where
    everything they ran carries only a supervisor's name: on each sheet
    with run time, the Operator named is a supervisor, or everybody who
    signed its operator Quality Checks is. With an operator on any of it,
    the press had a crew that shift. A sheet with no run time decides
    nothing — the press did not run by itself, it did not run — so a 320T
    with only a supervisor's die change on it can still be the standby.

  The four codes are fixed in core/crew.ts.
- **Which.** Nobody marks the standby, so it is the press that earned the
  fewest standard hours: normally the one never started; where a crew moved
  over mid-shift, the one it left or the one it went to, whichever made
  less. A press awaiting sign-off, or one that ran on a plan nobody can
  price, is never picked.
- **One a shift, never more.** Planning loads one. A shift two people short
  loses the second press's plan in full.
- **What it does.** The standby's plan leaves the comparison ("standby" tag,
  no figure of its own). What it made still counts, up to what the shift's
  other presses fell short by — so a crew that moved over keeps its output,
  and the shift reaches 100 % and never passes it. Every level adds up the
  same lines: press, shift row, category, TOTAL.

Example — five presses planned at 7 standard hours, four operators. P1
earns 2 h and stops; its operator earns 5 h on the standby; the other three
earn 7 h each. Held to five presses: 28 ÷ 35 = 80 %. With the standby rule:
(21 + 5 + 2) ÷ 28 = 100 %. Had nobody moved: 21 ÷ 28 = 75 %.

Limits: an absent operator and a standby left idle look the same in the
data — one press is let off either way. People present with no sheet (no
press to run, no material) are not on record and cannot be counted. A supervisor who ran
a press for half an hour counts as a whole person for the shift. Chosen
with Production, 13 Nov 2026: by head-count, one press a shift, both
presses' output counted to 100 %; a supervisor counts only with production
of their own.

Worked case, a Day shift of five: Gabriel on 1600T, Tony on Batt2, Miley on
550T, John on the hot stamp (no plan), and Tin — the supervisor — relieving
breaks, with a 2.5 h die change on Batt1 in his name and nothing made.
Four presses planned (1600T, Batt1, Batt2, 550T), three people to run them
(not Tin, not John): Batt1 is the standby.

## Schedule Adherence (Last 24h)

For each finished shift and each order Planning.csv has on the press in it:

- **Crewed shifts.** The "no of shift" column lists the shifts the press is
  crewed for — M (Morning = Day), A (Afternoon), N (Night); "MAN" is all
  three. A shift outside the list is not planned, however far the order's
  Start–Due window stretches across it. A blank or unreadable value means no
  restriction. The list is for weekdays.
- **Weekend overtime.** A Saturday or Sunday (07:00 to 07:00 the next
  morning; Friday's night is a weekday shift, Sunday's is weekend) is worked
  a whole day at a time, all three shifts, or not at all. Which days were is
  read off the order itself (`weekendDaysWorked`): the work is
  Calculated_RemainingQty ÷ JobOper_ProdStandard hours; take away the weekday
  shifts of its Start→Due window that "no of shift" crews, and what is left
  had to be done on the weekend — about nothing, no day; about 24 h, one day
  (the earlier); about 48 h, both. Up to 2 h short is the planner's own
  allowance for an insert or colour change and is never read as overtime. A weekend day not worked is not planned.
  An order with no rate keeps its "no of shift" on weekends too.
- **Plan** = the order's share of the shift's planned runtime ×
  JobOper_ProdStandard (`plannedRuntimeForShift`), never more than is left of
  the order quantity after the earlier shifts of its window were asked for
  theirs. Epicor's window includes setup time, so hours × rate alone would
  ask for more pieces than the order holds.
- **Whole pieces** (`wholePieces`): rounded down, except that within a
  hundredth of a piece of a whole one is that piece. Epicor keeps the cycle as
  hours per piece to 4–8 decimals, so 18/h comes back as 17.99999856/h and
  four hours of it as 71.99999 — 72, not 71. ShiftTarget uses the same rule.
- **Credited** = min(Good, plan) per order, so over-producing one order
  cannot hide missing another.
- Adherence = Σ credited ÷ Σ plan, each in standard hours (see above).

Lines outside the comparison:

- Output of an order Planning.csv holds for another press or shift is
  *unscheduled*: neither credited nor asked for; the tooltip reports it.
- Output of an order Planning.csv no longer holds (Epicor drops finished
  jobs) uses the ShiftTarget saved when it ran.
- Work booked and not signed off is *awaiting sign-off*: its plan counts
  and nothing is credited until it is signed — the KPI page credits signed
  output only. Every (press, shift, order) with production on its sheet
  (a machine status, a counter, a reject) and no signed record is listed
  (`core/unsigned`), planned or not, and whatever else of the shift was
  signed — provided somebody chose an Operator or a Supervisor on it (a
  sheet nobody put a name to drops off), and, from 8 h after its shift
  ended, provided it records a Machine Status (counters alone then drop off,
  as the sweep of PMD_LiveStatus takes such rows off the list too), and
  provided it is not the same order as one signed on that press in that
  shift: "508308" typed for a signed "SFM508308" is that order signed
  (`sameOrderNumber`, core/planning — the numbers may differ only by a
  letter prefix one of them lacks). The supervisor's Add order form now
  takes such a bare number as the Planning.csv order it names instead of
  creating a second manual order. The press row, the shift row and TOTAL are tagged **UNSIGNED**
  (**2 UNSIGNED** for two), and the tag's tooltip names the shift and order
  of each. (It used to be left out of both sides, which let a shift nobody
  signed take its plan out of the comparison; then it was tagged only when
  every order of a shift was unsigned and planned, so an order left
  unsigned beside a signed one, or on a press nobody planned, went
  unmarked.)
- Where the KPI page finds unsigned work: PMD_LiveStatus, which each iPad
  keeps filled from its own cache. Real work (a machine status on any slot)
  is mirrored and kept for 62 days, or until it is signed off; the iPad
  keeps its own copy until that copy is on the list (and a day after the
  shift). It used to stop mirroring 8 h after the shift and every read
  deleted the list's rows a day after it, so a sheet filled in the next
  morning, one whose pushes failed while the shift ran, or any sign-off
  forgotten for over a day stayed on the iPad or vanished, and the press
  read "not run". A status-empty sheet (a mis-tap) is still swept after 8 h.
- A planned order with no rate, or a run order with no saved ShiftTarget,
  has no known quantity: the total shows /— and no percentage; hover for
  coverage.

Example (850T, 22 Sept 2026, planned 18:14 → 08:33 at 33/h, not run):
Afternoon asks 30 + 60 + 34 = 124, Night 66 + 100 + 60 = 226 — 0 / 350, 0%.

A press-shift with a kept plan in PMD_ShiftPlan (see below) is planned from
that row, order by order, rather than from Planning.csv as it stands now.

Why: Epicor redraws the past on every export. An order under way is put to
start at the export's "now", so the 27 Oct 07:00 export moved 1600T's
SFM507844 out of all three shifts of 26 Oct, and judged by that file the
1600T's whole day read as unplanned. The kept plan is the plan as it stood
while the shift ran.

## Wider periods — the plans saved at sign-off

Two optional Number columns on PMD_Production, written at every sign-off onto
each order row it signs:

- **ScheduleAttain** — the machine-shift's Schedule Adherence %, exactly as
  Last 24h works it out (`scheduleSnapshotForShift`), to two decimals. Blank
  when nothing was planned on the press in the shift. The column may be a
  plain number (87.5) or one shown as a percentage (0.875); the app reads
  which from the column's settings.
- **SchedulePlan** — the pieces that plan asked for. 0 = nothing planned.

Both are the whole machine-shift's figures, not the order's: a shift with
three orders carries the same two numbers on all three rows (Power BI: take
one row per machine-shift, never sum them).

A percentage alone cannot be added up — 95% of a 20-piece plan and 60% of a
5,000-piece plan are 60% together, not 77.5% — hence the plan beside it:

  Adherence = Σ (ScheduleAttain × SchedulePlan) ÷ Σ SchedulePlan

which is the Last 24h formula over more shifts.

Rules:

- The shift is judged whole, up to its end, even when signed before it ends.
- Only signed output is credited, as on the KPI page: the orders already
  signed plus the ones signing now. Orders signed at different times each
  carry the figure as it stood then; the KPI page reads the last-signed one.
- Not written when the shift could not be read at sign-off, or when a planned
  order has no rate (its quantity, and so the plan, is unknown).
- A re-sign-off after Epicor has dropped every order of the shift from
  Planning.csv keeps the plan saved the first time.
- Shifts signed before the columns existed use their ShiftTarget, capped per
  order — the rule Last 24h uses for an order Epicor has dropped.
- Before SchedulePlan exists on the tenant, shifts save only their %. The
  page then averages the machine-shifts (each counts once) and says so in
  the tooltip, all or nothing across the page.
- Order rows show output only: a shift's plan cannot be shared out between
  its orders after the fact. A shift's plan counts in the category of the
  order that made most of it.

## The plan of record — PMD_ShiftPlan

Every press in every shift gets one row (`shiftPlanChanges`):

- **When.** An hour before the shift starts, by the first device that
  writes (an iPad, or a supervisor signed in; `ui/shift-plan-keeper.ts`,
  checked every five minutes) — or as soon as one is open, for a shift
  under way with no row. Every sign-off of the shift keeps the presses still
  missing a row, for a shift nobody had a device open in — by then
  Planning.csv may already have moved on, which is why it is not left to
  sign-off.
- **What.** The press's plan for the whole shift (`shiftPlanFor`): each order
  planned there, in the shifts its "no of shift" is crewed for, asked for its
  share of the shift × JobOper_ProdStandard, up to its quantity, with the
  hours it was to run. Die changes first, as on the Assembly board
  (`pressRunsAfterDieChanges`): an order on a different die from the one
  before it on the press (PMD_ProductDieColor; an unknown die counts as
  different) waits four hours for the change, and a press's first order in
  the file starts with one unless it is under way, starts at the export's
  "now", or the press was last running its die (its records from the shift
  before). The hot-stamp press has no dies. A press with nothing planned is
  kept too, at 0 — output there is outside the plan. A press with a planned
  order that has no rate keeps nothing (its quantity is unknown) and falls
  back to Planning.csv.
- **From where the press stands when the shift starts**
  (`pressPlanFromShiftStart`). Planning.csv is written once and the floor
  moves on, so the keep also reads which order each press was last RUNNING
  before the shift (`lastJobsBefore`) and what is left of every order open by
  then — order quantity less the good of the shifts before, signed or not,
  capped by Epicor's remaining quantity (`leftAtShiftStart`):
  - the order **on the press** runs from the shift's start for left ×
    standard hours per piece: on past its Due when it is behind, and still
    the press's work when its window is already over;
  - an order **behind it** keeps its place and its gap: it starts when the
    one before ends, never before its own Start (finishing early pulls
    nothing forward);
  - an order the press is **not on** is only ever shortened to what is left
    of it — one that never started is not carried into later shifts;
  - nothing left: asked for nothing. Remaining quantity not known (no order
    quantity, records not read): Planning.csv's window as it stands.

  Example, hot-stamp press, 12 Nov 2026: SFM508005 planned 07:30–19:30 at
  24/h, SFM508226 from 19:30. The Day lost five hours and made 56 of the 265
  left. By the file the Afternoon was asked for 108 + 105 and, having run
  SFM508005 all shift (209 made), read 51% with SFM508226 at 0. Planned from
  where the press stood — 209 left, 8.7 h — the Afternoon is asked for
  SFM508005 only and reads 100%; the Day carries its own shortfall.
- **Kept up with Planning.csv — what is left of the shift only**
  (`shiftPlanRevisions`). From the hour before the shift to its end, every
  new export (the file's TimeLastModified, `planningVersion`) is checked
  against the rows: where the file now asks for something else from *now*
  to the end of the shift — an order added to or taken off the press, or an
  order's pieces moved by more than 2% (`REPLAN_TOLERANCE`, at least one
  piece; `remainderChanged`) — the row is rewritten in place
  (`replannedShiftPlan`): from the shift's start to now as it was kept, and
  from now on what the file asks. Before the shift starts all of it is
  replanned; once it is over, none.

  The part of the shift gone is never replanned because every export
  redraws it: Epicor puts the order under way to start at the export, and
  the orders behind it follow. Taken whole, the 11:00 file after a
  four-hour breakdown asks the Day for 11:00–15:00 only, and the shift reads
  100%. Kept up this way, the breakdown stays charged and an urgent order
  put in at 11:00 is asked for from 11:00. An export that only moves the
  order under way changes nothing and writes nothing.

  Every device that writes watches the export; the first to see a new one
  replans and notes it in the list's one `PlanningChecked` row (no
  MachineCode, no ShiftId, so never read as a plan), and the others find it
  done. Two devices keeping at once can each write a row for a press; the
  next keep deletes the later one, and readers take the first.
- **Two months kept.** Once a day the keeper deletes the rows of shifts
  dated before the 1st of last month (`pruneShiftPlans`) — on 17 Nov,
  everything before 1 Oct. A period reaching further back judges those
  shifts by what their sign-off saved (PMD_Production.ScheduleAttain and
  SchedulePlan), as for shifts before the list existed.

Judging a shift by its row (`keptPlanTuples`): per order, credited =
min(signed Good, plan); output on an order the row does not have is
unscheduled. The plan is shared down only when the shift booked more
changeover allowance and Break/Relief than the plan left room for (the rule
Planning.csv's plan is judged by). Sign-off saves that same figure to
PMD_Production.ScheduleAttain / SchedulePlan (`keptPlanSnapshot`).

A wider period counts a kept shift the same way (`keptShiftTuples`), a press
with nothing signed at its plan with nothing credited. Without a row, a
signed shift uses what its sign-off saved and an idle one what Planning.csv
still holds (`idleShiftTuples`) — a fallback that loses plans the further
back the shift is.

Known limits: a shift with no device open and nobody signing keeps no plan.
A plan is kept 30 minutes into the shift from Planning.csv as it then stands:
if the day's plan reaches PMD_Planning later than that, the shift is kept
from the plan before it (a press with nothing in the old plan is kept at 0,
and its output shows as outside the plan).
Order rows of a wider period still show output only.

## Efficiency

Efficiency is sum(Good * hours-per-piece) / sum(R hours). Prefer the saved
CycleTime; otherwise use a matching machine/job planning standard, including
the existing HS-to-Hstamp alias. Keep source precision until the final ratio.
A running job with no finite standard makes the aggregate unavailable, rather
than adding its runtime to a denominator with no matching standard hours.
The hours columns still show all recorded runtime. Co-running jobs retain their
own output and runtime. Machine identity is part of every quantity tuple, so
the same job on two presses is never collapsed into one set of counters.

**Hot-stamp default standard.** Planning.csv often carries no
JobOper_ProdStandard for hot-stamp orders. The plant's rule: a hot-stamp
order with no standard is worth **2 minutes a piece** (`core/standards.ts`,
`HOT_STAMP_DEFAULT_MINUTES_PER_PIECE`). It is applied in two places:

- Planning.csv rows on Machine "HS" (or HStamp / Hot Stamp) with a blank or
  zero standard get 2/60 h per piece when parsed. Shift Target, the CycleTime
  stamped at sign-off and Efficiency then all use the same figure.
- Production records on the HSTAMP press with no stamped CycleTime and no
  planning standard (for example a finished order no longer in Planning.csv)
  are rated at 2 min a piece. Past shifts are therefore corrected without
  rewriting any SharePoint row.

A real standard always wins over the default. The Efficiency tooltip shows
how many standard hours came from the default. Moulding presses get no
default: their cycles are seconds and vary by part and cavities, so a
moulding run with no standard still makes Efficiency "—".

Legacy VSPLAN sign-off snapshots retain their existing write behaviour for
compatibility (an older formula). The KPI page does not read VSPLAN; it reads
ScheduleAttain / SchedulePlan. No historical SharePoint rows are rewritten.

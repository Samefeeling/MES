# Board interaction rules

## What the board opens with

**Every order it has.** There is no window to choose and nothing to switch
back from: the "All orders" and "5 working days" buttons are gone, because a
board that opens already hiding two thirds of its rows — with nothing on
screen saying so — reads as a board that has lost them.

**Six of the eight lines.** TBP (**To Be Processed**) and PMD open folded away:
neither is planned here — PMD mirrors moulding's own schedule and TBP is
scheduled elsewhere —
so they used to lead a board whose subject is the assembly floor. Each folded
line leaves a **+ TBP** / **+ PMD** chip in the header, which is where it
comes back from, and every line carries a **×** on its own row to fold it —
sized to the Qty column and standing under that heading, so the board has one
straight edge of them rather than a mark that lands wherever each line's name
and totals happen to end. What is folded is kept on that screen across reloads
(browser storage, `assembly.hiddenLines.v1`): a line folded with its × stays
folded the next time the board opens there, and **Show all** clears it. It is
per screen, not in the plan — folding a line on one supervisor's board does not
take it off the floor display. A screen with nothing kept opens with TBP and PMD
folded.

**Whatever column widths the reader last dragged.** All seven frozen columns
— Order, Qty, Hours, the three dates and Team — are dragged by
their right-hand edge, or moved with ← / → once the grip has focus. Which
column needs the room is not something a default can know.

**Two tiers of chrome, and MES owns the upper one.** The application's own top
bar is above this frame on every screen — it names the department, lights the
page you are on, and holds the Supervisor button. Everything the board puts
under it is a single block: the controls row and the column/timeline heading
share one ground and close with one rule, so it reads as one thing rather than
as a second and a third title bar. The orders are the only white on the page.

**Dark top bar → pale block (`#BAE6FD`) → white orders**, and the weight falls
off in that order. The block used to be a second dark blue, which put two heavy
bars across the top of a page whose whole subject is underneath them; reading
down, the work is now the brightest thing on the screen. The heading takes the
three load bands a few steps darker than the board's own pastels — green scores
1.5:1 against this ground, which is not a colour, it is a suggestion.

The board also stopped titling itself: the top bar already says Assembly, and a
page repeating its own name one band lower is the extra band this removes.

**The timeline opens fully zoomed in.** A column is a shift and a drag lands on
five minutes of it, so how wide the column is *is* how finely the board can be
worked by hand — at the narrowest zoom a five-minute landing is half a pixel.
Seeing further ahead is one press away and is something a reader asks for
deliberately; being able to place the work in front of them is not.

## What the one row of chrome holds

Left to right it reads as a question and its answer.

**Show** — what the board is being asked to draw. Weekends, any folded line, any
hidden column and **Show all** are folded behind one **Show ▾** button, which
carries a count of the columns and lines hidden and opens them as a panel under
it; pressing outside it, or Esc, folds it again. Then **+ Line**, and **New support order**, which is the one control
on the row that adds to the board instead of narrowing it. It used to have the
far corner, which is the position a board's most frequent action takes; this one
is pressed once or twice a week. Below 1500px the whole Show group takes a line
of its own, so **New support order** can never come to rest beside **Refresh** —
one creates a support order and the other re-reads the export, and a support
order raised by somebody reaching for Refresh is a row in the plan nobody meant
to make.

**Show all**, beside them, and only while something is being held back: every
line unfolded, every column back, both filters off. Each of those can already be
undone where it was made, which is the right size of undo for the one column
somebody hid a minute ago — it is not how anybody gets back from a board that
opened with two lines folded, then had a day picked on it, then Due ≤ 2d.
Saturday and Sunday are not in it: the compact working week is the axis the
board draws, not something a reader hid, and sweeping it in would leave two
empty columns behind every "show me everything" and put the chip on screen for
the life of every board.

**Timeline** — how wide a day column is.

**Then four figures**, right-aligned: hours on the board, what is due within two
working days, how much of today's roster is allocated, and how many orders are
waiting to be looked at. **Due within 2 days** is also a narrowing, and it is
the only pressable thing among them; it used to go amber when it was on, which
is a filter wearing a schedule's colour on a board whose whole point is spotting
the amber bars. **Crew allocated** came up from the Team column heading, where a
figure about the whole board sat inside one column's title. Its panel names the
two lists the ratio is silent about — who is free, and who is not in — and, for
the absentees, the begun orders nobody else is on.

**Review orders** is the fourth. Two counts used to sit side by side up here —
*Crew N orders*, the orders with nobody on them, and *Review orders*, the ones
somebody had set aside — which are the same question asked twice: which orders
is this board not carrying yet. One chip, one count, and the button that crews
them is inside it, next to the list it acts on.

The time the export was read is at the far end, beside the button that re-reads
it, with the source itself on its hover — which export this is has not changed
since the board was built and cannot change while anybody is looking at it, so
as a chip in the header it was a word answering a question nobody had. That and
the read time are what is left of a band the board used to open with, above the
row that actually does something — and inside MES that band sat one step under a
top bar already carrying the name.

## The heading under it

Seven column titles on the left and one cell per day on the right, and they have
to be the same height, because they are the same row.

The titles are **one word each**: Order, Qty, Hours, Start, Due and Expect.
"Required Hours" and "Start Date" wrapped to two lines in columns narrow enough
to hold what they label, and "Date" appeared three times in a row of columns
that are all dates.

The seventh has no title. Over the crew chips are **two rolls, Free and On
Leave**, because the word "Team" only repeated what the chips under it already
said. Free is who is on site with nothing allocated — the people to reach for
while deciding who goes on the order in front of you. On Leave is who is not
in: marked off on the board, on annual leave, or off shift on the roster. Its
label is lettered like Free's and the names under it are **red**, and that is
the whole of the marking. It used to carry a red-bordered box, pale lettering
and a strike through the name at once — one fact marked three times, in
colours none of which had the contrast for a pale blue heading. A name is
underlined when orders they had begun have nobody else on them, with the count
beside it: the hand-over queue, named, and pressing it selects the first one.

**A name is dragged between the two rolls.** Marking somebody off meant
finding their chip on a line, opening it and ticking a box — three steps for
the thing a supervisor does first, at ten past seven, with the phone still in
their hand. The names are already on the board and the two answers are already
lettered above them, so dragging Billy into On Leave says it in one gesture,
and dragging them back into Free says they turned up after all. A chip on a line
drops into either roll too, and a name in a roll still drops onto a line, which
is how somebody is moved to another bench. The drop writes exactly what the
tick box writes, dated to today, and moves nobody off an order. Both rolls are
lit while a person is in the air and only then; both are locked with the rest
of the board, as writes to a plan the whole floor is reading.

Both rolls are names rather than counts, because a count tells you there is a
problem and a name tells you whose; each is **one line** and then scrolls, with
the whole list in its hover. The heading is two lines of text tall, and these
are the two: at two lines each it was tall enough to list a whole idle shift,
which cost every other shift a band of empty blue across the top of the board.
The controls band above it is the same 40px — two rows of one block, and a
block whose halves are different heights reads as two bands.

Each day cell is the **load standing on the left** — a bar filled to the day's
percentage, with the figure inside the top of its own track — and the **date
over its order count** taking the rest. Those four things used to stack, which
made this heading four lines deep while the titles beside it were one, and the
whole block was then as tall as three rows of orders. The count is a figure
rather than "10 orders": the column it sits under is the only thing it could be
counting.

## Folding and arranging the lines

**The triangle in the Order column folds a line's orders away.** It used to be
what clicking the line's *name* did, with the triangle along as decoration. It
is drawn with the same ▶/▼ the board's own control uses, two points smaller:
it was set in U+25B8, the *small* triangle, which letters at about four tenths
of its type size — eleven points of it drew four, on the control every line
carries.

**The triangle in the Order heading folds every line at once**, and opens them
all again. Each line keeps its own; this is the one to reach for on the way to
"which line is this job on", where eight presses is seven too many.

**The line's name is now the grip that arranges the lines.** Drag one onto
another and it takes that line's place: dropped on a line below it comes to rest
under it, dropped on one above it pushes that line down. Alt + ↑ / ↓ does the
same without a pointer. One press cannot mean both "collapse this" and "pick
this up", which is why the triangle became the control it was already drawn as.

`LINES` is the order the plant lists its benches in, which is not the order any
particular floor runs them — cutting feeds gluing on one shift and the other way
round on the next, and reading the board against the bench order is most of what
makes it quick to read. So the sequence is in the **shared plan**, not in one
browser, for the same reason a line opened this morning is: a board two
supervisors read in two different orders is two boards. It is behind the
supervisor gate like every other change to that plan.

A plan saved before there was an arrangement holds none, which reads as the
built-in order rather than as an empty board; a bench opened after one was made
joins at the end until somebody moves it; and a bench that closes takes its key
with it.

## Finding an order

**The box under "Order" finds an order by its number.** Type it, or press ▾
and pick it off the list of every order on the board; part of a number lists
the orders holding it, the number first and the description after. Enter takes
the order typed in full, or the one the list has lit; a number that names
nothing, or several with the list shut, says so instead of guessing.

Finding it **opens the board to it**: the row — both rows, for an order at two
benches — turns highlighter yellow with a bar down its left edge and an outline
on its bar, and the board scrolls it into the middle of the screen with the bar
clear of the frozen columns. It stays picked out until × in the box or Escape
lets go of it; Escape takes everything else on the board first, because the
pick covers nothing.

Whatever was keeping the row off the screen is undone, and **the box says
which**, because each was somebody's choice: a folded line or lane is opened, a
hidden line is shown again (and stays shown), a day or Due-soon filter is
cleared, and an order Released Only keeps off the board switches the board to
All. An order on no line is picked out in the Unassigned strip instead — and
brought back into it if it had been ignored.

## Filing an order onto another line

**Drag the order number in the Order column.** It changes the order's line and
nothing else: it keeps falling in behind its crew and its predecessor, exactly
as it did on the line it left.

Dragging the *bar* sideways onto another line does this too, and will go on
doing it — but a bar carries a day as well as a line, so that gesture also pins
whatever start day the pointer happened to be over. On a board scrolled six
weeks out the bar is not on screen at all while its number is. The number is the
handle for *this belongs on another line*; the bar stays the handle for *this
starts on another day*.

Same gesture as an unplaced card from the strip, and behind the same gate.
Factory General support orders carry no grip: the plan files them to that line
and refuses to move them.

## Date filtering

Two narrowings, and an order has to satisfy both:

**The order-count button under each timeline date.** Select it to show orders
with work on that day, select it again — or press the day chip that appears in
the header — to return to every order. The header chip is the filter's only
trace, and it is drawn only while a day is picked, so a filter cannot be left
on unnoticed.

**Due ≤ 2d**, in the header, with a count on it. What has to go out before the
board is next looked at: orders due within two *working* days — asked on a
Friday it reaches Monday — **and everything already past its Due Date**. An
order that was due last Tuesday is not less urgent than one due tomorrow, and
a "due soon" list that quietly drops the late ones is the list you would least
want to work from.

A narrowed board also keeps whatever the shown orders are waiting for, up the
whole chain. The press job for a shell usually ran before this week, so no
date window would pick it, and the arrow between the two is drawn only where
both bars are on screen.

Counts use positive scheduled crew hours or recorded production output, once
per order. Idle gaps, unstaffed orders and unapproved weekends do not count.
PMD context orders use their source bars because their crews are managed
outside assembly. Counts include collapsed lines and use the same rows as
the filter. Historical results only include orders still loaded on the board;
this is not a complete production-history report.

## Row order

Initial display sorts each line by ascending start time. Editing starts,
changing crews and background recalculation preserve existing row order.
New orders append to their line; removed orders disappear. Filtering does
not discard the full row-order snapshot, so clearing a filter restores it.
An order moved outside the active date filter no longer matches that filter.

Clicking a sortable date heading explicitly reorders rows. Manual Refresh
waits for the source load and then sorts by ascending start time again.
Automatic refresh preserves the current row order. Display order is separate
from the scheduler's resource and dependency sequence.

## Who may move an order

**The supervisor gate covers every change to the plan, moving orders
included.** Dragging a bar pins a start day, dropping it on another line moves
it there, dropping it on the strip takes it off the schedule, and the pinned
day goes out to the production list as this order's start — all of it read by
every other screen on the floor. Putting a *name* on an order has been behind
the gate since the beginning; moving the order itself was not, which had it
backwards. Signed out, a bar and an unplaced card still open for reading and
still say what is holding them; they no longer offer to be picked up, and
**Release** on a pinned start is disabled with the same reason.

**There is one Supervisor button and it is in the MES top bar.** Inside MES the
board draws no lock of its own: a second control for one session would let
somebody sign in here, walk to PMD, and find the top bar still saying signed
out. `mesBridge` marks the board *hosted* on connect, which both removes the
board's lock and shuts the gate until the host says who is signed in — an open
board in that gap is a board anybody can rearrange. Every "you need to be
signed in" line on the board is built from `signInAt(hosted)` for the same
reason: they used to send the reader to "the header", which is the one place
the control is not. The board keeps its own lock only when it is opened on its
own — the mock demo and the dev server, which have no top bar above them.

What the gate is has not changed, and is worth restating: `VITE_SUPERVISOR_PASSWORD`
is one shared password compiled into the JavaScript bundle, so anyone who opens
the browser's dev tools can read it. It stops the board being changed by
whoever is standing at the terminal. It is not authorization, and it does not
say *which* supervisor made a change — SharePoint's own Modified By does that,
because the board writes as the signed-in user. Real authorization means
restricting write permission on `ASSY_Plans` and `ASSY_Production` to a
SharePoint group, so the server refuses the write rather than our JavaScript.
See `store/supervisorStore`.

## Dragging a bar

A bar is grabbed by the block **or by its label**. A couple of hours of work is
a ten-pixel block with its label out in the grid beside it, and the label is
part of the bar for the pointer as well as for the eye.

**A drag pins the order to a moment, and lands on five minutes of the shift
clock.** A day column *is* the shift, so two thirds of a column is two thirds of
a shift: half an hour along the row moves the order half an hour.

This used to round to the nearest whole column, and that made a drag something
you could not take back. A bar drawn at a quarter to three — because that is
when its crew came off the last order — went to 07:00 the moment anybody touched
it, since a pin could only name a day and every pinned order began at the open
of its shift. Dragging it home then only ever offered 07:00 on the day it came
from, never the quarter to three it left. The floor's report was "I moved it once
and can never move it back", and it was exactly right.

Ties break the way the pointer is going, so out and back is the same moment
rather than five minutes further on each trip. Running off either end of a
column carries into the next one **the reader can see** — with the compact
working week that is Monday, not Saturday — and a landing inside a break
resolves forward to the moment the crew come back.

A pin stored before any of this is a midnight, which reads as 07:00 that
morning: exactly what it used to mean.

A drag asks the same question a marked run asks: the earliest moment it may
begin, which is the latest of today, the time its material lands, and the finish
of every component it waits on. A drag past that floor comes to rest on the
floor. A drag that cannot move the order at all writes nothing — pinning is not
free, because a pinned order stops falling in behind its crew and its
predecessor, and paying that for a drag that changed nothing is how a board ends
up pinned order by order.

A marked run moves whole columns, and every bar in it keeps its own time of day.
Half of what gives a run its shape is where in the shift each order sits;
flattening all of them to the open of their day is not moving the run, it is
redrawing it.

A bar standing against a component that is not finished yet carries a dashed
amber stop on its left edge, and says which order is holding it on hover.

The order detail shows the pinned start — to the minute — with a **Release**
button, which hands the order back to the schedule: it then starts as early as
its crew, its line and the orders it waits on allow.

## PMD presses

**PMD is the moulding plan, one sub-line per press.** The press plan comes from
the PMD dashboard's own `Planning.csv` — the export with the `Machine` and
`No of shift` columns — read from `VITE_PMD_PLANNING_CSV_PATH`, or from
`VITE_PLANNING_CSV_PATH` when that is the PMD file (both builds share one
`.env.local`). A press order in both exports is taken from Planning.csv; one
only Planning.csv has is added, so PMD is the whole press plan, not only the
press work assembly waits for. Without the file PMD falls back to what it was:
the press orders Planning1.csv carries that an assembly order waits on, on one
line.

Every press with an order is a line under PMD, indented like a bench, folding
and hiding with PMD; a press with nothing on it is not drawn. Its orders run in
Epicor's start order, drawn from JobHead_StartDate + StartHour to
JobHead_ReqDueDate on a **24-hour day** — the presses run round the clock, so
on a press row a day column is midnight to midnight and an order starting at
19:00 is drawn four fifths of the way across it (the assembly lines keep the
07:00–15:30 shift), and its header and every order's **Team** cell carry the
press's **No of shift** (`MAN · 3 shifts`, `MA · 2 shifts`).

**Folded, PMD and each press carry their load day by day**, as an assembly
line does — but read against the hours the press can run, not a crew: **8 h a
shift**, for the shifts its orders are manned for (the most any of them says;
three when none says). PMD's row adds up its presses: every press's hours
against every press's time, a press idle on an open day included. An order's
remaining hours are laid over the days its run spans, by the clock time it runs
on each; a changeover is load too, shown apart on hover. Nothing is drawn
behind today (what ran is the PMD dashboard's record), an order whose run
should already have finished is put on today, and a press gets no time on a
weekend, public holiday or RDO unless its plan runs it then. Pressing a day
lists its orders and changeovers, by press. A press is planned to run every
hour of its shifts, so a day is **green up to 100%** of that time — three
shifts filling 24 hours is the plan, not a warning — and **red past it**; the
assembly lines keep their 80% / 90% bands. Nobody levels or crews a press
here — Epicor plans it.

**PMD's hours are not the board's.** The day headings, **Hours on board** and
the crews' capacity read only the lines this board schedules; PMD and its
presses add nothing to them. PMD's own header counts its orders' hours —
production only, not changeovers.

**Between two orders the changeover is written on the order before it** — not
a row of its own, and not a block of its own: after that order's bar, what
changes, in the PMD dashboard's colours (die change red, insert orange, colour
amber — `DC Die 174 → Die 296`, `CC Dark grey → Black`, `IC 460h → Size 4`),
and an arrow from the end of the bar down to the order it changes over to:
straight down when the next order starts there, down and across into its
start when the change (or the plan) leaves a gap. The change's length is that
gap, and on the bar's hover with the next order.

**The hot-stamp press (`HS`) has no changeovers.** It has no dies, and its
setups are one job of fitting and warming the tool whatever changes, so none
of the table below applies: nothing is written between its orders, and
nothing moves for a change.

| Between | Changeover | Time |
| --- | --- | --- |
| a different die | Die Change, `Die 123 → Die 456` | 4 h |
| the same die, a different size | Insert Change | 30 min |
| the same die, the same size | Colour Change | 30 min |
| the same part again | none | — |

The die and colour of each part come from `PMD_ProductDieColor` (DieNumber,
Die, ActualColor). Where the die of either part is not on it, the change is
taken as a die change — the expensive answer, rather than a plan four hours
optimistic. On one die the size decides, read off the part description:
every height and size it names (`460h`, `Size 3`). A colour change leaves the
rest of the description alone, so a different size is an insert change and the
same size — or no size named on either — a colour change. Two orders
Epicor overlaps on one die are a co-run and get no change. Where Epicor left
less room than the change needs, the next order — and everything behind it on
that press — moves back by the difference, and says so on hover; an assembly
order waiting for it waits that much longer. The times are the floor's
standards, the same the PMD KPIs judge a changeover against.

## Ship By on an order

A job built for a sales order (`018532-5-1`: order 18532, line 5, release 1)
carries its order's **Ship By** beside the number — `SHIP 21/10` — read from
the waybill export:

- **Ship By** is the planned dispatch day. **Need By** is when the customer
  is to have it (and `ExpDeliveryDt` the same day unless the order is running
  late) — typically 7 days after Ship By in NSW, 14 interstate, 4 weeks
  overseas. The job's own **Due** is the manufacturing due date, a week
  before Ship By.
- The tag is quiet when the job comes off the line before Ship By, **amber**
  the same day or with no Expect Date, **red** after — the order misses its
  truck unless the job comes forward.
- **LAST** beside it: every other goods line of the order (allocated stock,
  other jobs, stock and POs — see *Input: stock and open purchase orders* in
  `dispatch-planning.md`) is ready before this job. The whole order is
  waiting on this one line.
- The hover says all of it: the order and line, Ship By, Need By, the zone,
  when the job finishes, and how many of the other lines are ready by Ship
  By.

A routed order shows it on each bench it is at; a press run on a PMD
sub-line shows it too. Nothing on the board moves for it — it is there to be
read.

The waybill is the `Waybill` SharePoint list's open rows, read each time the
board reads its own exports, so every screen has it (see *Where the waybill
comes from* in `dispatch-planning.md`). No waybill, no tags.

## Closed days

**The factory is shut at the weekend and on the days in the SharePoint list
`FactoryCalendar`** — its public holidays and its RDOs. A closed weekday is read exactly like a weekend:
the schedule steps over it (work that would have run on it runs on the next
open day, and a crew's days skip it), it carries no capacity on the banner or
on any folded line, nothing waiting for a crew is spread onto it, an empty
one cannot be picked for level loading and level loading never moves an order
onto one — except a weekend picked with the Weekends switch on, below. A bar
dropped on one asks for overtime, naming the holiday or RDO;
**Move to** takes the next day the factory is open.

**Nothing is drawn on a closed day.** A bar is one block per stretch of days
the factory is open: an order worked on the Wednesday before a shutdown and
finished on the Monday after it is a block on each, with the holidays and RDOs
showing through between them — not one block laid across them, which read as
work planned on days the factory is shut (`features/assembly/barBlocks`). The
box of an order with no bar ("short material", "no crew") is drawn the same
way: it still ends on the Due Date and reaches back to the last day the work
can start, but only over the open days of that stretch, so an order due first
thing after a shutdown has its box on the last day before it
(`unstaffedStretches`). A weekend is no different while weekend columns are
shown; with them hidden, Friday and Monday meet and the block is one. A dashed
line between two blocks is a pause — time the crew spent on another order —
and is the only thing that may cross a closed day. An order with weekend
overtime approved runs straight through.

**The list is the whole calendar.** Once it has been read, a holiday is shut
on the day the list says and on no other: the board does not add holidays of
its own beside it. The one rule on top of the list is the factory's Anzac Day
rule — an Anzac Day row on a Saturday or Sunday shuts the Monday after as well
(the next open weekday when that Monday is already shut), shown in grey italics
as not in the list, and not added when the list already has an Anzac Monday.

Only while there is no list to read — the mock board, or a list that cannot be
reached — does the board fall back on the NSW public holidays it works out from
the Public Holidays Act 2010 (days in lieu included, plus the Monday after a
weekend Anzac Day), so an outage does not open the factory on Christmas Day.

A `Date` cell is read as the day SharePoint shows, wherever the browser is:
SharePoint sends a date-only value as the UTC instant of the site's midnight
(`2026-12-24T13:00:00Z` is 25 December in Sydney), which the board takes to the
nearest UTC midnight rather than reading in the browser's time zone — read in
China or on UTC that instant is still the 24th, and every day in the list came
out one early. A day added from the board is written as 11:00 UTC on it, which
is the same day in every time zone from UTC−11 to UTC+11.

**The list**: a `Date` column and a `Name` column, which holds "RDO" or the holiday's name — a row
whose name says RDO (or "rostered") is an RDO, any other is a holiday. Rows can
be kept by hand in SharePoint or under **Crew capacity → Closed days**
(supervisor only), where a day added or removed is written to the list at once
rather than held for **Save**: the days used to ride in the saved plan, and a
reload before Save — which every new build forces — lost them. Every screen
reads the list on each load and refresh, and a failed read keeps the days it
already had rather than reopening the factory. Without SharePoint (the mock
board) the rows are kept in the browser. The board is worked out again round
them the moment one is added or removed. In the
heading a closed weekday reads **PH** or **RDO** in place of its percentage and
names itself on hover; the Weekends switch hides weekends only, so a closed
weekday stays on the timeline, greyed.

## Level loading

**Ctrl + click load blocks to pick them; right-click to level them.** A load
block is a folded line's cell for a day or for a folded week, or a day or week
in the heading (which picks every line's block for it). Picked blocks are ringed
and ticked; Esc lets them go. A week is picked as its days, so what is picked
survives a zoom. Right-click on a block that is not among the picked ones
levels that block alone. A day or week with nothing planned on it is still a
block — blank until pointed at, tinted once picked — because an empty day the
crew works is room to level into.

**↺ Reset plan**, beside Level the week, lets go of every order's planning and
plans the board afresh from the export: where orders were moved (each goes back
to its own line, or the pool), the days bars were dragged to, the crews allocated
to orders (one the source already crews starts with that crew again), and weekend
and double-booking approvals. It keeps how the floor is set up — the people on
each lane, the lines and their names, upholstery by process, crew pools and
rules, manual orders — and every shift record: leave, starts, bookings. It asks
first, is a supervisor's, and like any planning is on that board until **Save**
publishes it.

**⇤ Level the week**, in the toolbar, is that pick made in one press: every
line's block on the next five working days, today included — a rolling week,
passing over weekends, public holidays and RDOs. It opens the same panel at the
button, so the room on those days is filled with the next orders that can start
there and anything over gives its surplus to a day with room. Nothing is written
until **Level**.

The right-click opens a panel and writes nothing. It lists what would move —
each order with the day it starts on now and the day it would start on — and
what it would leave, each with the reason, and reads the overload on the picked
days before and after off a real re-plan of the board rather than off its own
sums. **Level** writes the starts (supervisor only, like a drag); **Undo**, in
the same panel, puts the pins back as they were. Any one order can be handed
back to the schedule from its detail with **Release**.

**Capacity is the crews', as the banner reads it.** A day is over when the crew
group serving the line is asked for more than it can work — people × 7.5 h — after
the hours of every other line that group serves. Orders are not moved to fill a
day past 100% (90% and 80% are offered: 80% keeps every day green).

**What it moves.** Orders nobody is on yet. Their start is a plan and nothing
else, so pinning one is all it takes: an order with a pinned start and no crew is
drawn from its start for as many whole days as its work takes at the crew Crew
orders would give it, instead of tucked up against its Due Date. An overloaded
picked day gives up, one order at a time, whichever can leave it for the least
disturbance — a day with room beating a day that only spreads the overload, then
the fewest days moved, then the later Due Date, then the day before rather than
the day after (finishing early costs a shelf, finishing late costs a customer).

**A picked day with room is a day to level into.** An order leaving a day that
is over goes to a picked day with room before a nearer day nobody picked. Then
whatever room the picked days still have is filled, earliest day first, with the
orders that could start there and would come next: one standing on a day that is
over before any other, then the nearest, then the nearest Due Date. An order is
only brought forward if it lands without tipping any day over and brings more of
its hours onto the picked days than it had there, so orders already on picked
days are not shuffled between them. The panel shows the room left on the picked
days before and after, and filling can be turned off there to only relieve what
is over. Picking an empty day on its own therefore brings the next work forward
onto it.

**A weekend is a day to level into once the Weekends switch is on.** The
switch is turned on to plan overtime, so with it on every weekend day carries a
load block of its own — hatched when empty, so it reads as a place work can go
— and can be Ctrl-picked like any other. A picked weekend day is read at the
crews' ordinary day (people × 7.5 h), and an order levelled onto it is listed
with **weekend overtime** and written with weekend overtime approved, so it
runs straight through the weekend as one block (`OT`); **Undo** takes the
approval back with the start. An order is only put where its run follows the
calendar day by day — Friday and a picked Saturday, or a picked Saturday and
Sunday, but never a picked Saturday and the Monday over a Sunday nobody picked
— because an overtime order is drawn straight through. An order due on the
Monday may run on the Saturday picked. Weekends nobody picked stay shut, and
public holidays and RDOs cannot be picked. With weekend work on it, a weekend's
heading reads the hours it carries rather than a share of a roster it has not
got.

**What it never moves.** An order with a crew (its days come out of the crew's
diary, and a pin would quietly re-sequence whoever is on it), one already begun,
a support order, a routed operation (its bench follows the route) and one with
weekend overtime approved. Their hours still count against the day. It says so
for each of them in the list of orders it left.

**What holds an order.** Nothing starts before today, before the day its material
lands, or before every component it is made from is finished; and nothing is put
later than the last day it can start and still make its Due Date — which is
counted back through whatever waits for it. An order short of material with no
dated PO is held where it is: there is no honest day to give it. A day nothing
can relieve stays over, and the panel names why.

**Linked orders move with it.** Putting an order later pushes whatever waits for
its output to start after it, and so on down the chain; pulling it earlier
brings the orders it waits on earlier with it. Each such move is listed against
the order that caused it ("follows 018140", "brought ahead of 018142"). A chain
is never left with an order starting before its supplier is done, and never
pushed past the Due Date of what is downstream. Where several open batches of
one part are alternatives, only the one that would serve first is a link.

## Crew orders

The button fills orders that have remaining work and no crew. It preserves
manual allocations and the supervisor's current line placement of workers.

1. Use the current production-line roster. Do not silently transfer workers
   from another line based on an old Skills value.
2. Within that roster, prefer matching line skills and work-kind trades.
   Current line placement remains authoritative if no skill match is listed.
3. Among equally skilled candidates, prefer availability, then fewer existing
   bookings, then original roster order for deterministic results.
4. Prefer one person for up to 7.5 remaining standard labour hours, two for
   more than 7.5 through 50 hours, and three for more than 50 hours.
5. Table assembly prefers three people at any positive workload.

Team sizes are preferences: use fewer people when the current roster is
smaller. Exclude people off shift or on leave today. Busy workers can queue
behind their existing work; recompute the schedule between waves and remove
suggestions that would still overlap. Workers are never duplicated within a
crew. A line with no available roster remains unstaffed.

Skills are categorical because the current operator data does not contain a
numeric skill level. These preferences do not claim to optimize efficiency or
certification.

## Somebody not at work

Three things can say a person is away, and the board reads them as one answer
(`engine/assembly/attendance`): **planned leave** and the **OnShift** flag,
both from `ASSY_Operator`, and **Not in today**, which a supervisor ticks on the
person's own popup in the line strip. The roster's two are read-only here — the
board can record this morning's phone call, but it cannot cancel somebody's
annual leave — and `OnShift` is only ever about today, because the list is read
fresh each morning and carries no history. The board's own mark is dated, so a
Tuesday hospital appointment can be put in on the Monday.

A day somebody is away is **a day they give their orders nothing** — exactly
what a full diary already means to the day planner, so it is not modelled a
second way. Three hands become two and the bar lengthens; the last hand goes
and the bar shows the gap. It applies to a pinned bar too, where the diary
deliberately does not: a dragged start is a decision about *when* an order runs,
not a claim that its crew are at work. And it outranks a double-booking
approval — agreeing that somebody may split their day between two orders says
nothing about a day they are at home.

**Nobody is taken off an order for being away.** A half-built order belongs to
whoever was building it; a day off is not a hand-over, and who picks it up is
the supervisor's call. What changes is that the row says so: the chip is
hatched and carries a ✕, the schedule stops counting hours that will not be
worked, and the order appears in the On Leave roll's hand-over count if nobody
else is on it.

Absence is a **shift record**, not planning: it is written the moment it is
marked, it survives a refresh, and it never puts the board into the unsaved
state — see `persistence/planParts`. Marking somebody off is supervisor-only,
like the crew changes it affects.

A live attendance feed remains a separate integration. When it arrives it
should supply dated per-person records rather than one flag — half a day is the
common case, and a fraction of a shift is already the unit the day planner
takes.


## Operational groups

The board runs the eight lines in `docs/OPERATIONAL-LINES.md`. Factory General
holds support work and is excluded from automatic crewing. Supervisor roster
moves release current off-line allocations but retain recorded crew snapshots.

A line's own row is deliberately not lettered like an order: it carries a
tinted band and a dark-blue name in capitals, the one colour on the board no
order row can take. Scrolling a long board, the band is what tells you which
line you are inside.

### Lines the supervisor opens

**+ Line** in the header, supervisor only. The plant is built as eight lines;
what it is *running* this week is a different question — a second table bench
for a rush, a bay set up for one big order, a crew split off to clear a
backlog. Those had nowhere to go, so the work sat on a line it was not
happening on and the people on it read as booked somewhere else.

An added line schedules exactly like a built-in one: it is a drop target, it
takes crew, it carries its own load, and it appears in the Move-to-line picker
on every operator. It runs every order type — nothing has said yet what
belongs there, which is why somebody opened it.

It lives in the **shared plan**, not in one browser: a bench opened this
morning is a fact about the week. **Close line** on its own row removes it and
tips whatever is on it back into the unplaced pool — closing a bench is not a
decision about where its work belongs — and the next refresh files each order
onto the line the export gives it.

## What stays in the Unassigned strip

Only two kinds of order:

- one a supervisor **took off a line and dropped there**. It stays through
  every refresh until somebody drags it onto a line again — or presses
  **Put N back on their lines** in the strip's heading; and
- one with **nothing to go on** — no line from ERP, the routing table or the
  BOM, and no order type.

Each card says which it is: **Off ‹line› by hand**, or **No line known**.

Everything else goes onto a line by itself. An order whose type is all there
is (an unfirm `SUNF…` order, usually) goes to the line that type runs on —
C/S to UPL-CUT, UPH to UPL-Gluing (UPL-SSS for Smart Softies), F/A to
Assembly, or to **Table** when a word of its description starts with "Table"
(production's rule; "Adjustable" is not one) — and an order that sat in the
strip only because no line was known when it arrived is filed onto its line
as soon as one is. Where ERP names only the `UPL` department and the order
says it is C/S, it goes to UPL-CUT rather than to Upholstery. A line ERP
names itself (ASSY, TABLE, TBP …) is never overruled by a description. Crew
orders still leaves `SUNF…` orders without a crew, as its rules say.

"By hand" means taken off a line. A card picked up in the strip and let go
in it again has not been taken off anything; until 16 Nov 2026 that was
recorded as by hand all the same, and the order then stayed off its line
through every refresh. Flags written before then cannot be told from that
mistake, so a plan saved by an older build has them dropped once, on the way
in (`PLAN_LAYOUT_VERSION` in `planStore`): every order with a line goes back
onto it, and the supervisor's decisions hold from there. A card let go over
anything that is not a line or the strip is no longer filed anywhere.

## Upholstery by process

The board is built as the product families: **UPL-SSS** (Smart Soft Seating)
and **UPL-Gluing** (Upholstery) each have a Foaming, a Sewing and a Stapling
bench, and their own people. Production runs the floor as the processes —
Cut, Foaming, Sewing, Stapling — with one bench for each, working both
families with the people of both.

**By process** in the board header (supervisor only) switches between the
two. Switched on:

- the Smart Soft Seating lane and its three benches leave the board, and its
  orders are worked at Upholstery's three, which then stand for the process.
  The lane over them is named for both ("Upholstery + Smart Soft Seating");
- each order keeps its own route — a softie is still foamed, or sewn then
  stapled; an upholstery order still foamed and sewn side by side, then
  stapled — and its operations keep their ids, so everything booked against
  them stays booked;
- somebody allocated to, or listed in the roster for, a Smart Soft Seating
  bench is at the shared bench of the same step, and a hand named for
  softies takes upholstery there. A cutter still does not;
- UPL-CUT, Assembly, Table and the rest are untouched.

Nothing is rewritten for it: allocations, roster cells and line names keep
what they hold and are read through `activeLineKey` (`domain/assembly`), so
pressing the button again puts every order and every person back where they
were. What is not kept is an order somebody had dragged from one of these
benches to another: changing over files every order of the two lanes by its
route. Somebody moved to a bench while by process is on Upholstery's bench
afterwards, because that is the bench the board was showing.

It is planning like the rest of the layout: on this board until **Save**
publishes it, and then every board reads it.

## Why an order has no Expect Date

Because some of its hours have nobody free to do them. The board says how
many: the Expect Date cell carries it on hover, and the order's detail panel
shows an **"N h not covered"** badge naming anyone whose diary left no room.

A person's other bookings cost this order only the days they are actually on
something else. One booking used to close their availability for good, so a
single day elsewhere next week cost the order every day after it — five days
of work covered two, and the Expect Date went blank while the crew were
plainly not full.

**The working day is 07:00 to 15:30, less three breaks**, and the board plans
to the clock rather than to a fraction of a calendar day:

| | |
| --- | --- |
| 07:00 – 09:00 | two hours |
| 09:00 – 09:15 | morning tea |
| 09:15 – 12:00 | two and three quarters |
| 12:00 – 12:30 | lunch |
| 12:30 – 15:15 | two and three quarters |
| 15:15 – 15:30 | afternoon tea, and putting the bench away |

That is **450 minutes on the job**, which is the 7.5 hours every duration on
this board is divided by — a test holds the two together, because a break moved
without the arithmetic following would have the board planning to a different
day than it draws. Work is laid into those stretches in order and the breaks
are stepped over: two hours of work ends at **09:00**, two and a quarter ends
at **09:30**. A bar can finish at 15:15 and never at 15:30.

The same fraction means two different times depending on which end is asking.
Two hours of work is *reached* at 09:00 and *resumes* at 09:15, so the order
following it starts at 09:15 — nobody picks a job up during morning tea. Ends
ask one question of the clock and starts ask the other; mid-stretch they are
the same moment, which is what a hand-over is.

Day columns are the shift, 07:00 at the left edge and 15:30 at the right, so a
bar sits where the work sits. They used to be midnight to midnight, which drew
an order that starts at seven a third of the way into its own column and left
every morning on the board empty.

**A person's shift is 7.5 hours of continuous capacity, and orders queue into
it back to back.** Somebody coming off an order at eleven picks the next one up
at eleven; if that fills the day, the one after it starts tomorrow morning. Five
orders totalling nineteen hours are one person's 7.5, 7.5 and 4 — and two
people's 7.5 each today and 2 each tomorrow.

The one thing charged whole is a **full** day: a person whose shift is entirely
spoken for is not in this order at all that day. A day with two hours on it has
five and a half left, and the next order takes them. That used to be true only
of an order's *opening* day, so a run that lost two hours of a Monday skipped
the Monday altogether, finished a day later than it needed to, and drew a hole
over hours nobody was using.

Nobody is ever charged more than one shift in a day, however many orders queue
into it.

## Why a bar has a gap in it

Because its crew are on something else for those days, and that is a real day
on the floor rather than a fault in the drawing. Two blocks with a hole between
them can mean opposite things:

**A weekend** — the factory is shut, the closed-day stripe shows through, and
that is the whole explanation. With the compact working-week axis the two
blocks meet and there is nothing to see at all.

**An open day** — this order's crew are on another order **for the whole of
it**. The blocks are **joined by a dashed rule** and the bar says how many days
and which order took them; the detail panel carries a **put down N days** badge
saying the same. Two separate blocks read as two orders, and the answer that
invited was to drag the bar back together until it looked whole.

A day the other order only *part*-used is no longer one of these: this order
takes the rest of it and the bar runs straight through. Most of the gaps the
floor was dragging bars over were that, not a full day.

**Part of a day** — the newest kind, and only expressible now that the board
keeps clock times. The crew are on another order until quarter to three, so
this one has the last half hour of the day; the hole is narrower than a column
and means the same thing. It is joined by the same dashed rule and the bar says
**put down for part of a day**, naming what took it.

**Dragging a bar over its own pause does not find room.** It pins the order,
and a pinned order consults no diary at all — which is right for a placement
somebody made on purpose, and is exactly why the hole closes. The person is
then on both orders on the same day, so both bars are **hatched in amber** and
each names the other and the person they are sharing. The ways out are to take
somebody off the other order, add crew to this one, or accept the pause. Only a
pinned or a started order can be hatched; the board's own schedule never
double-books anybody.

## Drag alignment and stable viewport

Dragging a bar shows a dashed vertical guide with its requested start in
Australian date format and 24-hour time. The guide and drop use the same
landing function, including breaks, predecessor floors, the five-minute
minimum movement, and the existing marked-group rules. It is a visual aid;
it does not silently change another order's crew or end time.

The empty unplaced-order target is an overlay near the timeline header.
Only its visibility changes while dragging an order; it takes no footer space
and does not shrink the viewport or move the last row. Workers
and line headers do not activate this order-only target. Automatic edge
scrolling is disabled during bar drags so a move near the bottom cannot run
away. Scroll
the board to the desired area before dragging; worker and line drags retain
their existing automatic scrolling.

The line label is Assembly Seats. Stored ASSY keys and legacy ASM values
continue to resolve to the same line. Refresh sits beside Save rather than
above a line giving the time of the last read; day load bars have no outline.

Save is the only way planning leaves a browser. It publishes this board as the
one current plan; a refresh, on the button or on the timer, takes the saved
plan back and drops whatever planning had not been saved, and so does leaving
the page. The button reads `Save` while a draft is held and `Saved` when the
board is the current plan, and a banner says so while it is a draft. Shift
records are not gated behind it — production start and the shift's own
bookings are written as they are made.

Line headers omit crew-capacity and missing-crew text. Operator chips begin
at the Hours column using the live Order and Qty widths. Order rows have a
32 px minimum height (80% of the previous 40 px); wrapped teams may grow to
keep every assigned operator readable.

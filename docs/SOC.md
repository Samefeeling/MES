# SOC — machine settings per die, press and part

The SOC module shows the die setter the setting of a die on a press, lets
them adjust it and records every change with the conditions it was made
in. The goal is one standard SOC per part number.

The HMI architecture (machine templates, permanent parameter IDs, routing,
photo snapshots, review queue, audits) is specified in
[SOC-HMI.md](SOC-HMI.md). Where this page and that one differ, SOC-HMI.md is
the current rule.

## Where it is

- **Operator sheet**: the teal **SOC** button after the Die # in the job
  header (48 px away from Die #, so it is not tapped by mistake; the header
  is a `<div>`, not a `<label>`, which handed a tap anywhere on Product
  Description to Die#). Shown only
  when the job has a die number and a press.
- **Route**: `#/soc/<press>/<die>?part=<PartNum>&job=<JobNumber>`.
- **Readings list and import**: `#/soc/review` (supervisor). Readings are
  taken in automatically (see *Photo reading*), so this page is only a record
  of past batches and the export import.

## The page

One header: **← back**, then on one line **Die nnn**, the press (solid tag)
and the colour (outlined tag: the `ActualColor` of `PMD_ProductDieColor` for
the part; the full product name is in its tooltip), the tabs
**Setting / History / Photos**, and **Edit** on the right. Nothing else: the
standard's status and revision are in the die title's tooltip, not on the page.

- **Setting**: special instructions, then the press screens (the HMI replica)
  with the device pages beside them as dashed tabs. Empty die: "No setting …
  yet" and **Take photos**.
- **History**: a search over every record (any press, 650T included), the
  changes made in the MES, the old Die-page notes and this press's records.
  Opening a record shows it on its own press's screens with **Start from this
  record** / **Use on <press>…** (the old "Copy from").
- **Photos**: the screen checklist and upload; a count on the tab and a line on
  top while batches are being read.
- **Edit**: every value cell, every special instruction (tap to change or
  remove; **+ Add**) and the devices can be changed; the dark bar at the bottom
  counts the changes and has **Cancel** / **Save…**. Only instructions changed:
  a short dialog asks who, saves them and notes it in History. A supervisor
  with nothing changed sees **Approve…** (the save dialog's approval); the
  save dialog also keeps "Approve now".
- **Devices**: double-tap a device tab (hot runner, air mould, valve gates,
  nozzle heaters, robot cell) to switch it between in use and not used for
  this die on this press. From the plain view this starts Edit. While editing,
  devices not in use show struck through so they can be switched back on.
- **Background reading**: no timer of its own. The page is checked on the
  app's one background beat (`LIVE_TICK_MS` in `src/core/cadence.ts`, 5
  minutes, the same tick that pushes `PMD_LiveStatus`), right after the
  plant-wide reading intake, and when the iPad wakes it; never while editing,
  hidden or with a dialog open. Each check costs one `$top=1` query per SOC
  list (`socStamp`: the newest `Modified` of the die's rows plus the export's
  build); a reading taken in anywhere changes it. Only when that changes is
  the die read again, and the
  page repaints with "SOC updated" only when something changed. The export is
  re-read when its `manifest.json` changes (checked at most every 5 minutes),
  so a reading shows within about 10 minutes without a button.

## Rules

- A setting belongs to a **die on a press**. Values are never copied from
  another press automatically.
- **650T is scrapped.** Its products moved to 550T, 850T or Batt1. 650T has
  no standard and appears in no press list; its digitised records are found
  only by the search in **History**.
- **Saving needs no supervisor.** Anyone picks who set the press and saves;
  a supervisor only approves a standard (optional).
- **Using another press's record** (650T included) needs a ticked
  confirmation and a reason (no supervisor). It saves a Provisional standard on this
  press, event type `CrossPress`, with a banner "from <press>" until a new
  revision replaces it.
- **Which setting is shown** (first that exists):
  1. the part's standard `Die|Press|PartNum` (Approved before Provisional)
  2. the die standard `Die|Press|BASE`
  3. a Legacy row of PMD_SOC (the old 46 rows without the new key)
  4. the newest digitised record on this press
  5. nothing — with **Take photos** and a count of records on other presses.
- **Newest photos, completed from trusted settings** (user 2026-12-11). The
  setting shown is the one above; a box its photos did not show is filled
  only from (`src/core/soc-calibrate.ts`, `calibrationSources`): settings
  saved in the MES and HMI-photo records of the die on this press, newest
  first; then a paper-sheet value only when two or more sheets of the die on
  this press agree on it. Otherwise the box stays empty until the next
  photos. The fill goes box by box: every reading is first turned into its
  parameter ID, and only a box whose ID the photos did not fill is completed
  (another spelling, column or alias of a photo value never covers it);
  device values only go to device pages. Such a cell has an amber corner;
  tapping it names the source ("photos 2026-11-01", "3 paper sheets agree").
  Product fields and derived totals are never filled. Saving stores the
  completed setting (`carryOver` in `src/core/soc-layout.ts`).
- **Usual range** = 5th–95th percentile of this press's records (at least 3
  readings). A value outside it needs a reason; saved without a supervisor
  it is marked "needs approval".
- **Status**: Provisional → Approved (supervisor) → Superseded. Every save is
  a new revision; any earlier revision can be restored from History
  (supervisor), which is itself a new revision (`Revert`).
- **Photos become the standard.** A worker's photos, once read, are taken in
  on the 5-minute beat (event `AIRead`): new values fill empty boxes, changed
  values replace the old ones, and every change is logged (old → new). A
  change that replaced a value and has no reason yet is listed on the SOC page
  ("n changes from photos without a reason · Say why"); anyone can give the
  reason (event `Reason`, `SourceRecord` = the photo event). The records stay
  as history. An **Approved** standard changed by photos shows the new values
  at once but becomes Provisional with NeedsApproval; the approved revision
  stays in History and can be restored ([SOC-HMI.md](SOC-HMI.md) §5).
- **Concurrency**: the standard is saved with its ETag. If another iPad saved
  first, the save is refused ("someone else saved this SOC") and nothing is
  overwritten.

## Press screens

- **One template per press.** Each press is drawn from photos of its own
  screens (title bar, its page buttons, its colours). Every standard and
  record of that press uses the same screens, whether it came from a SOC-T
  photo or a paper sheet. 150T and 125T have no screen photos, so the setting
  sheet is their template.
- **Devices** follow the press screens, each on its own page: hot runner (DME,
  always 6 modules; zones 7+ only when the standard has them), Airmould (one
  module: delay, then stage 1–4 time / pressure; a second module only when the
  standard has one), valve gate controller (the full gate table, DEL / OPEN per
  gate, at least 4 gates or the die's gate count, so any gate can be filled in),
  nozzle heaters (three Eurotherm set points, not the dryer), robot cell.
  **On every press by default** (12/2026): hot runner, air mould, valve gates
  and nozzle heaters, empty until set; the robot cell on Batt1, Batt2, 1300T
  and 1600T (`ROBOT_PRESSES`). A die that does not use one switches it off
  (double-tap the tab in Edit). A press whose own screens have a hot-runner
  page (Batt2) gets no DME page by default. A nozzle heater read with its
  box ID (`AUX.HEAT.NOZZLEnn`) goes to its heater (before 12/2026 it fell to
  the review queue). In Edit, a hot-runner page with values offers **These are
  nozzle heaters — move to Nozzle heaters** (zone n → heater n) and the
  nozzle-heater page the reverse, for a device read as the wrong one (850T).
- **Each screen value shows once**, in the one box whose parameter ID it
  carries or maps to (see "One reading, one box, by ID"). The `more` topics in
  the layouts file are no longer used for placement.
- **Notes are not settings**: header notes, packing, tool cooling, material,
  auxiliaries (`record_notes` in the layouts file) show with the special
  instructions; header dates and counters are dropped. There is no "Other"
  page and no "More on this screen" list: a value with no box of its own goes
  to the review queue (**Review N values …** under the HMI), where it stays
  visible and traceable until it is resolved. Each value there can be
  **moved** into the box it belongs to (a list of the press's boxes by their
  screen names, the likely ones first — the box takes the value, the old name
  is cleared) or **removed** (not a setting of this press, or read in
  error); a *conflict* (two values for one box) opens the box to choose its
  value. Each is a change of the standard like any Edit: the page goes into
  Edit and **Save…** keeps it, with the supervisor's approval there
  (`src/core/soc/review-resolve.ts`).
- **Special instructions** are grouped Quality / Setup / Material / Process
  (packing counts as Quality), MUST first and the only red. Quality and
  material instructions from other presses show too; other setup notes stay
  folded under "from other presses".
- **Robot cell**: 1600T and Batt2 = KUKA, Batt1 = ABB (`robot.brand`); 1300T
  too, by default from 12/2026 (`ROBOT_PRESSES` in `src/core/soc-layout.ts`;
  `robot.from` in the layouts file still applies to other presses).
- **Titles** don't repeat press, part or job: the header is "SOC · Die n" and
  the product; the screen bar names the machine.
- Reading marks (uncertain, filled from history) stay in the tooltip; the
  screens show values only.

- **Press order** everywhere: 1600T, 1300T, Batt1, Batt2, 850T, 550T, 320T,
  150T, 125T (`SOC_PRESS_ORDER`). 650T is retired and only found by search.
- **Record chips** show what the die uses — DME / Gas / Robot / VG
  (`recordDevices`) — not whether the record came from a SOC-T or a sheet.
- **Equipment added or removed by hand**: double-tap a device tab (see The
  page). The choice is saved in `EquipJson.on` and goes to History as
  `equip:<device>` (Yes / No), like any value. A removed device's page
  disappears; an added one is drawn even with nothing recorded.

**Why the layouts are a JSON file and not TypeScript**: the layouts are data,
not code. The SOC skill (Python) builds them from the press photos and uses
the same file for the offline lookup page; it writes them to
`PMDSOC/Export/layouts.json`, and the MES reads that file at run time
(`getSocLayouts`). A corrected screen layout therefore reaches the iPads
without a new MES build or deploy. `src/dal/soc-layouts.json` is only the copy
used when that file cannot be read and by the tests. The types and all the
rules live in `src/core/soc-layout.ts`.

## SharePoint lists (created on first use)

| List | One row = | Key |
|---|---|---|
| `PMD_SOC` | current standard | Title `Die\|Press\|BASE` or `Die\|Press\|PartNum`; values in the value columns and `ValuesJson`, screen-only values in `MSJson`, equipment in `EquipJson` |
| `PMD_SOCEvent` | one save / approval / note / import | Title = event id `SOC-YYYYMMDD-HHMMSS-dev`; event type in `EventType` |
| `PMD_SOCHistory` | one value change | the list's existing columns: `Title` (SOC title), `ToolNum`, `Machine`, `Variant` (BASE/PART), `ColumnName`, `OldValue`/`NewValue` (+ `OldNumber`/`NewNumber` when numeric), `Unit`, `Revision`, `JobNumber`, `ChangedBy`, `ChangedAt`, `Reason`; added: `EventId` (indexed), `PartNum` |
| `PMD_SOCRecord` | one digitised sheet or SOC-T photo set | `RecordId`; 650T rows have `Retired` = yes |
| `PMD_SOCRead` | one photo batch from an iPad | `BatchId`; Status Waiting → Read → Accepted / Rejected |
| `PMD_SpecialInstructions` | one instruction | Title = die, press and a number joined by a bar (press `*` = every press), Die, Press, PartNum (optional), Priority MUST/CHECK/INFO, Category, Active (removed = false). Written from Edit (`saveSocInstruction`), Source `MES` |

Column definitions live only in `src/dal/sharepoint/schema.ts`
(`SOC_COLUMNS`). Missing columns are added on first use; a device that is
not writable never creates a list.

**Each save writes, in this order**: event (`State` = Saving) → history rows
→ standard (ETag) → event `Done` (or `Failed`). `ChangesJson` on the event
can rebuild the history if a save stopped half-way; `SnapshotJson` is the
whole standard after the save (used by Restore).

**What an event records**: type, die, press, part, job, product, revision
from/to, shift, crew, set by, supervisor, SharePoint user, time, reason,
air temperature, humidity and dew point (Open-Meteo, Minto), tower and
chiller water temperature (empty until the cooling tower is fitted with
sensors), material, lot, masterbatch %, regrind %, dryer temperature and
time, first-off pass/fail, cycle, part weight, scrap, defects, changeover
minutes, photos folder.

## PMDSOC folder

Server path: `/sites/ReseroOperationsAU/Shared Documents/General/Planning/Data/PMDSOC`
(the folder next to the Planning CSV; override with `VITE_SOC_FOLDER_PATH`).
On the office PC it syncs to
`%USERPROFILE%\Resero Global\Resero Operations AU - Data\PMDSOC`.

```
PMDSOC/
  Export/      PMD_SOC.json, PMD_SOCRecord.json, PMD_SpecialInstructions.json,
               layouts.json, manifest.json   (written by the SOC digitising)
  Photos/<die>/<press>/<yyyy-mm-dd> <job> <setter>/
               01.jpg …, job.json (written last), read.json (from the reader)
  Archive/     original scans and SOC-T photos (SourceLink targets)
```

## Photo history (History tab)

**SOC photos** at the top of History lists every photo batch kept in
`PMDSOC/Photos` as a link, newest first — **By machine** (this press, every
die), **By item** (this die, every press; also folders with no
`PMD_SOCRead` row, e.g. from the lookup page) or **By job** (the job the
page was opened for). A link opens its photos full screen: swipe, ‹ ›, or
the arrow keys for the next, the strip below to jump, **Open ↗** for the
photo on its own (zoom), **Folder ↗** for the batch folder in SharePoint,
✕ / Escape to close. The viewer is placed inside the app's own full-screen
layer (the SPFx shell's, z-index 2147483000): put on the page body it opened
unseen beneath it (12/2026). The list is read when shown
and kept two minutes (↻ reads it again). `src/core/soc/photo-history.ts`.
Each item number is followed by the part's colour
(`PMD_ProductDieColor.ActualColor`), e.g. `POPL01035 (Black)`.

## Batches of this die (Photos tab)

Each batch says what it is waiting for:

- **Waiting** — no `read.json` in its folder yet: the photo reader on the
  office PC (`soc_intake.py`, every 30 min) has not read it. After 3 h it
  says so in amber: the reader stopped at a check or is not running.
  Editing and saving the setting by hand does **not** close a batch.
  **Close…** does (status `Rejected`, "Closed by …"): a reading that
  arrives later is then not used. Use it when the setting was entered by
  hand. A reading that is there is taken in within minutes.
- **Taken in** — the reading changed the setting (background intake).
- **Review N unsure ›** — the reading had values the reader was not sure of
  (with `reviewUnsureInMes` on the PC: not on a checked calibration, page
  not identified, another unit, a conflict between two photos). An unsure
  value never replaces a set value by itself, and a conflict brings no
  value, so the dialog lists each with what the setting has now and what
  the photos showed: **Use** puts it into Edit (Save… keeps it), then
  **Mark reviewed** (ReviewedBy = the person).

A batch read late never undoes a hand edit saved after its photos were
taken (`newerPhotoKeys`, `src/ui/soc-intake.ts`).
`src/core/soc/unsure-review.ts`.

## Changed in the latest SOC (Setting tab)

Boxes the latest SOC changed against the one before are outlined blue (tap:
the earlier value), each page tab carries how many changed there, and a
line under the screens says when and by what (photos, edit, copy, restore).
A box filled for the first time is not a change. Not shown in Edit (the
edit's own changes are marked there). `src/core/soc/last-change.ts`.

## Photo reading — now local, later automatic

Photos reach PMDSOC two ways:

- **Operator sheet 📷 Take photo** (during the shift): each photo uploads at
  once — no Sign off needed — to
  `PMDSOC/Photos/<die>/<press>/<yyyy-mm-dd> <Shift> <job>/`, with `job.json`
  (`"source": "operator"`) and a `PMD_SOCRead` row. The photos are 2200 px.
  They queue on the iPad while WiFi is down. A photo added after a reading
  puts the batch back to Waiting. These may be defect photos too; the reader
  reads only the setting screens. (Before 2026-12 these photos were
  attachments of the PMD_Production row; old ones still show in the strip.)
- **SOC page → Photos tab**: the screen checklist of the press, uploaded as
  one batch to `<yyyy-mm-dd> <job> <setter>/` (`"source": "soc"`).

1. The die setter takes the screens on the checklist (Photos tab). Photos
   are compressed to 2200 px on the long side, uploaded, then `job.json` is
   written and a `PMD_SOCRead` row is set to Waiting.
2. **Now**: on the office PC, Claude in Claude Code reads batches with
   `job.json` whose photos no `read.json` covers yet (operator batches only
   after their shift has ended) and writes `read.json` beside the photos.
   The reading is done with the `soc-sheet-digitizer-v2` skill
   (`.claude/skills/soc-sheet-digitizer-v2/`, replaces the v1
   `soc-sheet-digitizer`): every value is written with its box ID from the
   MES dictionary (read.json v2, or v1 `label @ID` via `export-v1`). A batch
   with no setting screen gets `soc_v2.py nosettings` (`noSettings`). The v1
   `intake.py` import / readback (moving files to and from SharePoint) is not
   in this repository; its reading step is retired.
3. **No review, plant-wide.** On the app's background beat (every 5 minutes,
   and when an iPad wakes) every device that may write (iPads, supervisor)
   lists the batches still Waiting (one `PMD_SOCRead` query) and looks for
   `read.json` only for those; a SOC page that opens does the same for its die
   at once. Nobody has to open the die. Several iPads run the same beat, so a
   batch is first **claimed** on its `PMD_SOCRead` row (`ReviewedBy`
   `auto:<device id>`, written with If-Match on the row's ETag): only the
   device that wins writes the setting; the others skip the batch. A claim
   older than 15 minutes (a device that went to sleep mid-way) may be taken
   over; a device that failed tries the batch again after 30 minutes
   (`src/ui/soc-intake.ts`). Oldest batch first. The values read become a new revision of the part's standard
   (the die's base standard when the batch has no part; a new one when there
   is none yet), screens not photographed keep the earlier values, and the
   batch's setter, shift and job are recorded on an **AIRead** event in
   History. A value the reader was unsure of only fills an empty field; it
   never replaces a value already there. The batch is marked Accepted with
   *Reviewed by* `auto`. A batch with no setting screen is marked Accepted
   without a change. Wrong values are corrected with **Edit** like any other.
   The aim at this stage is to collect settings, not to approve them.
4. **Later (after IT approval)**: a scheduled task on the office PC calls the
   Claude API directly and writes the same `read.json`. Nothing in the MES
   changes.

### Typed in on the lookup page (test bench)

`SOC_HMI_Lookup.html` (offline lookup) has **＋ Add record** / **＋ New die**:
the die setter types values straight onto the press screens (and the device
pages), adds or removes equipment, and takes photos with the tablet camera
(compressed to 2200 px). Save keeps the record in the browser and writes it to
`PMDSOC/Photos/<die>/<press>/<date> <job> <setter>/` (`M01.jpg`…,
`manual.json`, then `job.json` with `"source": "manual"`); a browser that
cannot write folders downloads one `.soc.json` file instead (drop it in
`_new_photos`). On the office PC `intake.py import` turns `manual.json` into a
record (`soct_manual`) and a `read.json` (`source: manual`, to review). These
reach the MES as records through the export and import below; the lookup page
writes no SharePoint list rows itself.

- **New die** takes the die from PMD_DieMaster (`Die Master.xlsx`, the list
  export the build reads) with its description; a die not in the list is
  refused. If the die ran on another press, its newest record is copied
  (device settings only for screen values — another press's screen values do
  not fit) with "check every value on this press"; **Copy from** picks any
  record of the die, or empty screens.
- **Prefill**: Set by = the last name used on this PC (list: PMD_Operator
  export, else the setters on the records); Job no. / Product = the job running
  on the press now in `Planning.csv` (the MES job list); Note = ActualColor from
  PMD_ProductDieColor. Without a PMD_ProductDieColor export the job cannot be
  matched to the die, so the running job is offered as a guess ("check it").
  Exports go next to Die Master.xlsx: `SOC_pages/PMD_ProductDieColor.xlsx|csv`,
  `PMD_Operator.xlsx|csv`.
- **✎ Edit** corrects the record shown, without a Supervisor (many people
  correct the digitised data at first). Only the changed values are saved
  (`manual.json` with `corrects` + `delta`); `intake.py import` logs them in
  `_vision/corrections.json`, the build applies them over readings and
  auto-resolutions, and the record keeps a `corrected` log. Undo removes a
  correction from the PC before it is imported.

In the MES SOC page the same: Set by / job / product come from the operator
order, the save note is prefilled with `Colour: <ActualColor>`, and **Copy
from…** lists the die's records on this press, then the other presses in
shop-floor order (`otherRecords` in the bundle); a record of another press
still needs the cross-press confirmation.

## Screens: values, units, devices

- **Value, unit and state apart.** The reader writes a screen value as
  `600.0 [mm] (off)`. The MES splits it into value `600.0`, unit `mm` and
  state `off` (when reading a batch, and for values already saved that way),
  so the unit is shown once. A field the press greys out (`off`, `profile
  off`) is shown greyed; `truncated` (text cut off on the screen) is in the
  cell's tooltip.
- **Units in the heads, as on the press.** A cell shows no unit when its
  column head (`Pres. bar`), row label (`Vel %`) or bracket (`speed [%]`)
  already names one; units show in a cell only where no head carries them.
- **Core profiles under any name.** A core-pull profile value is found
  whatever the reader called it: `Core 1 - In Pres 2`, `Core1-In stage 2
  Pres`, `Core 1 - In > To Time(s) 2` all land in *Core 1 - In*, stage 2. A
  label with no stage number is a *Core settings* value; `#2` marks a
  repeated label, not a stage. Edits are saved under the name as read.
- **Hot-runner alarm tolerances** (`Channel n Tol +/-`) are fixed on the
  controller, not set per die: they are not shown.
- **Hot runner or nozzle heaters.** A hot runner has 4 heated zones or more
  (usually 6+). One to three zones are nozzle heaters: they show on the
  NOZZLE HEATERS page (same `HR_Zone*` columns), judged on every record of
  the die on any press. Exception: a set point above 0 read off a DME module
  (label naming DME / DSS / DSA / SSA; not a slashed box, not a Eurotherm)
  means the hot runner is in use, however few modules are lit (e.g. only
  zone 12 on the 1600T rack). `Zone 12 setpoint` lands on zone 12.
- **Eurotherm = nozzle heaters.** A Eurotherm set point (not the dryer's,
  not a monitor value) is a nozzle heater, never a hot-runner value. The
  NOZZLE HEATERS page has one row per heater: the `NozzleExt` column, a
  1-3 zone sheet row and the Eurotherm set point of the same heater are one
  row when they agree; a different reading gets its own row.
- **Equipment "In use" = the pages drawn.** A device is in use exactly when
  its page is drawn; a double-tap sets it by hand, and a device set in use by
  hand always gets its page.
- **One value, shown once.** When a standard column and a screen label hold
  the same value, the cell shows it and the label is not listed again; an
  edit of the cell updates both. A different value stays listed under "More
  on this screen" so the conflict is visible.
- **Block widths** follow the layout's `span` (twelfths of the screen width),
  as on the press.
- **The MES's screens win.** `src/dal/soc-layouts.json` is the template in
  use for every press it has (`withBundled`); an exported
  `PMDSOC/Export/layouts.json` only adds presses the MES does not know. (Until
  2026-12-10 the export won except for the pages listed in `calibrated`, so an
  older export put e.g. the Batt2 *Barrel temperature* (01) and *Process
  setup* (10) values back under Other.) `calibrated` now only records which
  pages were checked against HMI photos, and when: 2026-12-09 1300T *Core*;
  2026-12-10 1300T *Valve Gates* (the HMI's 12-sequence table), 320T *3Inje*
  (Charge 1–2). Copy the file to the SOC skill's `assets/hmi_layouts.json` so
  the lookup page agrees.
- **One reading, one box, by ID.** A reading that carries `@ID` goes to the
  box with that ID and nowhere else; an `@ID` unknown to the press goes to the
  review queue, never to a name match. Readings without an ID (old records)
  go through the legacy patterns: a reading two boxes could take is placed
  only when exactly one of them is not already claimed, otherwise it goes to
  the review queue as *ambiguous*. Equal values never prove two readings are
  one parameter. Two different values for one box are a **conflict**: the box
  shows the ID reading with a purple outline and lists both in its tooltip,
  and the conflict is in the review queue.
- **No catch-all lists.** Notes written on a sheet (unlabelled, beside,
  below, header, raw …) go with the special instructions; readings of
  another machine's paper form (`[… form]`) and readings no box takes go to
  the review queue.
- **Boxes only some dies have** (`"optional": true` blocks) are drawn only
  when one of them holds a value. No layout uses one at the moment.
- **Boxes come from HMI photos, not from paper sheets.** A box is added only
  when an HMI photo shows it. Values transcribed from the A4 paper templates
  (SourceType "Paper sheet", and the old SOC rows with a blank SourceType)
  that have no box on the HMI stay in the review queue until a photo of that screen
  is mapped. On 2026-12-10 the boxes added from paper sheets alone were taken
  out again (Batt1/1600T start slow, PH3 time, H8Z/H9Z, HE, stages 5–7, stage
  and charge pressures; 1300T plast stage 2, ejector 2nd stage, zones 6–8;
  320T charge 3; 550T/850T injection times per stage, closing fast→slow and
  clamp high-pressure, ejector forward pressure; Batt2 01 fac., 05 injection
  time, 07 switch/robot). Batt1's screens changed with a system update: its
  layout waits for new photos.
- **Batt2 06 METERING** (photo 11.12.26): one *max.press* box, under column 1.
  The paper sheets copy max.press into each stage (Charge1/2_PRES); those two
  columns are `derived` on Batt2, so the screen reading fills the box and a
  paper copy is not listed again.
- **Batt2 03 CLAMP UNIT** (photo 11.12.26, die 280). A box over several
  stages is written `<` in the cells it covers: closing pressure 1–2 and
  3–4, opening pressure 1–3 (left) and 4. The old paper sheets group the
  opening pressure 2+2; their middle value then goes to the review queue. The
  yellow arrows give the order: closing and ejector forward run left to
  right, opening and ejector retract right to left, so the right retract box
  is stage 1. `stage n` / `segment n` readings count by the arrow;
  `stroke n` and `row r col n` count by position (1 = left). EjecBwd is the
  left retract box, as the HMI-photo records (211 STD, 247, 280 460-NAVY)
  hold it; the paper BASE rows of 211 and 280 hold the right box there.
- **Mapping new photos.** `npm run audit:soc -- <PMD_SOC export.csv>` runs
  the production screen model over every standard of an export and lists,
  per press, the review queue (unmapped, ambiguous, conflict, unknown ID) and
  the disposition of every reading. `npm run audit:soc:hmi` injects every
  fixed box and stage box and checks press, page, block, row, column, value
  and that no device or review list took it. Keep exports out of the
  repository.
- **Every box is writable.** An empty box whose cell is only a pattern
  (`~regex`) gets the key `ms:<label>`, where `boxLabel` builds a label the
  pattern itself matches (prefixed with the page's section when the pattern
  is not anchored). A value typed there comes back in the same box.
- **Paper → screen calibration.** `npm run audit:soc -- PMD_SOCRecord.json
  [--out map.json] [--apply]` (record export from `PMDSOC/Export`) compares,
  per press and die, paper-sheet values with the HMI-photo boxes: a paper
  label counts for a box only when exactly one box of the same quantity
  (pressure, speed, position, time, temperature) holds that value. It also
  checks paper columns against their own box, and lists paper values in no
  box on 3 dies or more with the closest box by name. `--apply` adds strong
  matches (2 dies, or 1 die whose label names the box) as
  `~^(\[form\] )?label$` alternatives in `src/dal/soc-layouts.json`. Code:
  `scripts/soc-paper-calibrate.ts`.

## Columns the MES writes

Every SharePoint list has a read-only field shown as **Type** (the item
icon). The MES never writes it: the SOC event type is kept in `EventType`
(older rows: `Type` is still read), and a write only sets columns whose
internal name exists and is not read-only. A column that is read-only or was
created under another internal name is skipped, with a console warning naming
it.

## Reading the export directly

The SOC page, history search and instruction list read `PMDSOC/Export`
(`manifest.json` + `PMD_SOC.json`, `PMD_SOCRecord.json`,
`PMD_SpecialInstructions.json`) at run time, so data shows **without an
import**. The files are re-read only when `manifest.json` `built` changes
(checked at most every 5 minutes). Rows are merged with the SharePoint lists by
Title; the list row wins, so saved changes and approvals are never hidden by
the export.

The folder is `VITE_SOC_FOLDER_PATH`, else `PMDSOC` beside the folder of
`VITE_PLANNING_CSV_PATH`. If the export cannot be read, the empty SOC page says
so and names the path it tried.

There is no refresh button: the SOC page reads again by itself (see The page).
`refreshSocData()` (drop the cached export) stays in the data layer for tools.

## Importing the SOC data

Not needed for the SOC pages, which read the export by themselves. Records
come from the export first (an old copy in the list never hides a corrected
record). `#/soc/review` → **Import SOC data** only copies the export into the
SharePoint lists (list views, Power Automate): standards created if new and
replaced only if untouched; records and instructions created or updated.

## Analysis download

`#/soc/review` → **Download SOC analysis (Excel)** (supervisor). One workbook,
built in the page from every standard, record and event:

- **Standards**: each standard (BASE and part), each box: ID, label, value,
  unit and source (standard / photos <date> / n paper sheets agree).
- **Changes**: every change saved in the MES: time, die, press, part, job,
  event type, box, old, new, delta, delta %, reason (also one given later),
  who, supervisor, shift, air temperature, RH, dew point, tower and chiller
  water, material, lot, MB %, regrind %, first-off, actual cycle and weight,
  scrap, defects, revision, source record.
- **Readings**: every record (photos and paper) per box: die, press, date,
  kind, setter, product, material, box, value, unit.
- **Ranges**: per press and box: readings, photo readings, dies, min, P05,
  median, P95, max, suggested window (P05–P95 of the photo records when 3 or
  more, else of all records) and how many standards sit inside it.

Boxes are keyed by their fixed ID (`params` in `soc-layouts.json`), so the
same box lines up across records, standards and changes. The file is
deflated in the browser (`writeXlsxPacked`, about a tenth of the plain size).

## Power Automate (standard connectors)

**Flow 1 — a photo batch has been read**
1. Trigger: *SharePoint — When a file is created (properties only)*; site
   Resero Operations AU, library Documents, folder
   `/General/Planning/Data/PMDSOC/Photos` (include subfolders).
2. Condition: *File name with extension* is equal to `read.json`.
3. *Microsoft Teams — Post message in a chat or channel*, to the PMD
   supervisors' chat: "SOC photos read: {Folder path}. The MES takes it in
   within 5 minutes" with a link to the PMD Operator page (optional now that
   readings need no review).

**Flow 2 — a SOC change needs approval**
1. Trigger: *SharePoint — When an item is created*, list `PMD_SOCEvent`.
2. Condition: `NeedsApproval` is equal to `Yes` and `State` is equal to
   `Done`.
3. Teams message: "SOC change on die {Die} / {Press} needs approval —
   {SetBy}, {Reason}", with a link to `#/soc/{Press}/{Die}`.

(If the item is created with State = Saving and set to Done a moment later,
use *When an item is created or modified* and the same condition, plus a
`trigger condition` on `NeedsApproval` to avoid repeats.)

## External request

The SOC page asks `api.open-meteo.com` for the current air temperature and
humidity (no key, no personal data; cached 10 minutes, 6 s timeout). If it
is blocked, the fields stay empty and can be typed in.

## Tests (Node 18)

The SharePoint Framework toolchain runs on Node 18; the root vitest 4 needs
Node 20+, so `npm test` cannot start here. `npm run test:node18` runs the same
suite with the vitest 3 that `assembly/` already installs
(`vitest.node18.config.mjs`). On 2026-12-08: 1183 pass, 6 fail — none of them
SOC: `tests/assembly-attendance.test.ts` (Node 18 has no `deflate-raw` in
DecompressionStream) and two in `tests/maint.test.ts` (a 90-day window across
a daylight-saving change is 0.5 h off).

## Code map

| File | What |
|---|---|
| `src/core/soc.ts` | pure rules: lookup order, diff, windows, history rows, event ids, search, photo checklist |
| `src/core/soc-layout.ts` | renders a press's screens and devices (`layouts.json` cell syntax, DME modules, robot cell) |
| `src/core/soc/` | HMI architecture: parameter registry, ID routing, value resolution, HMI model, photo snapshot (read.json v2), screen model, audit, golden comparison — see [SOC-HMI.md](SOC-HMI.md) |
| `src/core/soc-calibrate.ts` | which earlier settings may fill a box (photos, agreeing paper), reasons for photo changes, the analysis tables |
| `src/core/xlsx-write.ts` | small `.xlsx` writer (stored or deflated zip), first row bold, frozen, filterable |
| `src/dal/soc-export.ts` | row ↔ domain mapping, import rules |
| `src/dal/sharepoint/soc.ts` | lists, ETag saves, folders, uploads, import |
| `src/dal/memory-soc.ts` | demo backend (seed: dies 212/254/280/65, aliases 3597/689/1422) |
| `src/dal/weather.ts` | Open-Meteo |
| `src/ui/soc.ts`, `src/ui/soc-review.ts` | SOC page, readings list |
| `src/ui/soc-intake.ts` | Photo readings taken in on the background beat (claim, AIRead) |
| `src/ui/operator/photos.ts` | operator sheet 📷 → PMDSOC (`addSocPhoto`) |
| `tests/soc*.test.ts` | core, layout, SharePoint (fake site) |

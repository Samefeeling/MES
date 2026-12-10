# SOC — machine settings per die, press and part

The SOC module shows the die setter the setting of a die on a press, lets
them adjust it and records every change with the conditions it was made
in. The goal is one standard SOC per part number.

## Where it is

- **Operator sheet**: the teal **SOC** button after the Die # in the job
  header (24 px away from Die #, so it is not tapped by mistake). Shown only
  when the job has a die number and a press.
- **Route**: `#/soc/<press>/<die>?part=<PartNum>&job=<JobNumber>`.
- **Supervisor review and import**: `#/soc/review` (link on the SOC page).

## Rules

- A setting belongs to a **die on a press**. Values are never copied from
  another press automatically.
- **650T is scrapped.** Its products moved to 550T, 850T or Batt1. 650T has
  no standard and appears in no press list; its digitised records are found
  only by **Search**.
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
  5. nothing — with a count of records on other presses and a search button.
- **Usual range** = 5th–95th percentile of this press's records (at least 3
  readings). A value outside it needs a reason; saved without a supervisor
  it is marked "needs approval".
- **Status**: Provisional → Approved (supervisor) → Superseded. Every save is
  a new revision; any earlier revision can be restored from History
  (supervisor), which is itself a new revision (`Revert`).
- **AI readings never change a standard by themselves.** A supervisor ticks
  the values, they open on the SOC page as a draft, and only that save
  (event type `AIRead`) changes the standard.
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
- **Each screen value shows once**, on the first page whose topic matches it
  (`more` in the layouts file; a leading "[… form]" tag is ignored). Standard
  columns with more segments than a screen draws go to that topic's page too.
- **Notes are not settings**: header notes, packing, tool cooling, material,
  auxiliaries (`record_notes` in the layouts file) show with the special
  instructions; header dates and counters are dropped. "Other" lists only
  what is left, so nothing is hidden.
- **Special instructions** are grouped Quality / Setup / Material / Process
  (packing counts as Quality), MUST first and the only red. Quality and
  material instructions from other presses show too; other setup notes stay
  folded under "from other presses".
- **Robot cell**: 1600T and Batt2 = KUKA, Batt1 = ABB (`robot.brand`); 1300T
  from 2027-01-01 (`robot.from` in the layouts file — change it if the robot
  arrives earlier).
- **Titles** don't repeat press, part or job: the header is "SOC · Die n" and
  the product; the screen bar names the machine.
- Reading marks (uncertain, filled from history) stay in the tooltip; the
  screens show values only.

- **Press order** everywhere: 1600T, 1300T, Batt1, Batt2, 850T, 550T, 320T,
  150T, 125T (`SOC_PRESS_ORDER`). 650T is retired and only found by search.
- **Record chips** show what the die uses — DME / Gas / Robot / VG
  (`recordDevices`) — not whether the record came from a SOC-T or a sheet.
- **Equipment added or removed by hand**: while editing, "Equipment for this
  die on <press>" has an In use / Not used button per device (hot runner, gas
  (Airmould), valve gates, nozzle heaters, robot cell). The choice is saved in
  `EquipJson.on` and goes to History as `equip:<device>` (Yes / No), like any
  value. A removed device's page disappears; an added one shows "Added by hand".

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
| `PMD_SpecialInstructions` | one instruction | Die, Press, PartNum (optional), Priority MUST/INFO |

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
2. **Now**: on the office PC, the `soc-sheet-digitizer` skill runs
   `intake.py` (import → read → readback). It picks batches with `job.json`
   whose photos no `read.json` covers yet (operator batches only after their
   shift has ended), reads them with Claude in Claude Code and writes
   `read.json` beside the photos. A batch with no setting screen gets
   `intake.py nosettings "<folder>"` (read.json with `noSettings`).
3. The supervisor opens the batch in `#/soc/review`, compares each value with
   the current standard (yellow = the reader was unsure, unticked), and opens
   the ticked values on the SOC page. Saving marks the batch Accepted.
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
  column head (`Pres. bar`) or row label (`Vel %`) already names one; units
  show in a cell only where no head carries them ("More on this screen").
- **Core profiles under any name.** A core-pull profile value is found
  whatever the reader called it: `Core 1 - In Pres 2`, `Core1-In stage 2
  Pres`, `Core 1 - In > To Time(s) 2` all land in *Core 1 - In*, stage 2. A
  label with no stage number is a *Core settings* value; `#2` marks a
  repeated label, not a stage. Edits are saved under the name as read.
- **Hot-runner alarm tolerances** (`Channel n Tol +/-`) are fixed on the
  controller, not set per die: they are not shown.
- **Hot runner or nozzle heaters.** A hot runner has 4 heated zones or more
  (usually 6+). One to three zones are nozzle heaters: they show on the
  NOZZLE HEATERS page (same `HR_Zone*` columns) and "Connect before
  start-up" names them *Nozzle heaters (n zones)*, judged on every record of
  the die on any press. Exception: a set point above 0 read off a DME module
  (label naming DME / DSS / DSA / SSA; not a slashed box, not a Eurotherm)
  means the hot runner is in use, however few modules are lit (e.g. only
  zone 12 on the 1600T rack). `Zone 12 setpoint` lands on zone 12.
- **Eurotherm = nozzle heaters.** A Eurotherm set point (not the dryer's,
  not a monitor value) is a nozzle heater, never a hot-runner value. The
  NOZZLE HEATERS page has one row per heater: the `NozzleExt` column, a
  1-3 zone sheet row and the Eurotherm set point of the same heater are one
  row when they agree; a different reading gets its own row.
- **Equipment "In use" = the pages drawn.** While adjusting, a device shows
  *In use* exactly when its page is drawn; tapping it sets it by hand, and a
  device set *In use* by hand always gets its page.
- **One value, shown once.** When a standard column and a screen label hold
  the same value, the cell shows it and the label is not listed again; an
  edit of the cell updates both. A different value stays listed under "More
  on this screen" so the conflict is visible.
- **Block widths** follow the layout's `span` (twelfths of the screen width),
  as on the press.
- **Calibrated pages.** `calibrated` in `src/dal/soc-layouts.json` lists press
  pages re-drawn from HMI photos in the MES (2026-12-09: 1300T *Core*). These
  pages are used even when `PMDSOC/Export/layouts.json` is older. Copy the file
  to the SOC skill's `assets/hmi_layouts.json` so the lookup page agrees.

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

**⟳ Refresh** (SOC page header) drops the cached export and reads the export
files and the lists again, so new SOC data shows at once instead of after the
5-minute check. It is disabled while a setting is being edited. Beside it: when
the data was loaded, the export's `built`, and the photo batches of this die on
this press still waiting to be read or read and waiting for review (a link to
`#/soc/review` for a supervisor).

## Importing the SOC data

The import is still needed to write the export into the lists (search across
presses, approvals, events). `#/soc/review` → **Import SOC data** (supervisor). Reads `PMDSOC/Export`,
creates the lists if needed and writes:

- standards: created if new; replaced only if still untouched
  (Provisional, revision ≤ 1, no MES event); otherwise kept.
- records and instructions: created, or updated when a column changed.

Running it twice changes nothing the second time. Keep the page open; ~1,000
rows take a few minutes (rows are written one by one).

## Power Automate (standard connectors)

**Flow 1 — a photo batch has been read**
1. Trigger: *SharePoint — When a file is created (properties only)*; site
   Resero Operations AU, library Documents, folder
   `/General/Planning/Data/PMDSOC/Photos` (include subfolders).
2. Condition: *File name with extension* is equal to `read.json`.
3. *Microsoft Teams — Post message in a chat or channel*, to the PMD
   supervisors' chat: "SOC photos read: {Folder path}. Review in the MES →
   SOC review" with a link to the PMD Operator page + `#/soc/review`.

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
| `src/dal/soc-export.ts` | row ↔ domain mapping, import rules |
| `src/dal/sharepoint/soc.ts` | lists, ETag saves, folders, uploads, import |
| `src/dal/memory-soc.ts` | demo backend (seed: dies 212/254/280/65, aliases 3597/689/1422) |
| `src/dal/weather.ts` | Open-Meteo |
| `src/ui/soc.ts`, `src/ui/soc-review.ts` | SOC page, supervisor review |
| `src/ui/operator/photos.ts` | operator sheet 📷 → PMDSOC (`addSocPhoto`) |
| `tests/soc*.test.ts` | core, layout, SharePoint (fake site) |

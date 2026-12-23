# Known Issues & Gotchas

> Traps that already cost time. Read before debugging the same thing twice.

## SharePoint hosting / auth

- **You cannot test from `localhost` against SharePoint.** Two stacked
  blockers:
  1. CORS — fixable with a browser CORS-unblock extension.
  2. **SP "Origin check" → 403 with empty body.** Even with CORS fixed and
     a logged-in session, SharePoint rejects REST calls whose `Origin`
     isn't the site itself. A CORS extension can't fix this (it's an
     app-layer SP decision). Signature: `403 Forbidden` + "Unexpected end
     of JSON input" on `r.json()`.
  - **Workaround for dev**: launch Edge/Chrome with
    `--disable-web-security --user-data-dir="C:\temp\edge-pmd-dev"`. Often
    **blocked by corporate policy** (no yellow "unsupported flag" banner =
    blocked). If blocked, use a portable browser or just deploy SPFx.
  - **Real fix**: SPFx hosting → same-origin → both problems vanish.

- **Modern SharePoint force-downloads `.html` from doc libraries.** So you
  can't just drop `index.html` in SiteAssets and open it. `.js` and `.css`
  from SiteAssets DO serve inline — which is why the SPFx web part renders
  the shell itself and only loads `assets/index.js` + `index.css` from
  `SiteAssets/pmd/` (see `/docs/DEPLOYMENT.md § B`).

## SharePoint field names

- Internal column names ≠ display names, and are **frozen at column
  creation**. Excel-imported lists put the primary key in `Title` and gave
  other columns auto-names (`field_1`) or `_x00NN_` encodings. All real
  names are mapped in `DEFAULT_FIELDS` (`src/dal/sharepoint.ts`) and
  documented in `data-model.md`.
- If a list reads back all-empty values but the GET succeeds → a column
  name in `DEFAULT_FIELDS` is wrong. Run `window.__pmdDal.diagnoseFields()`
  (dev) and patch, or pass a `fieldMap` override.
- DateTime columns (`SlotStart_x003a_`, `PMD_Rejects.Date`,
  `PMD_BreakDownlog.Date`) must be filtered with `eq datetime'...'`, not a
  plain date string. Already handled in the adapter via `shiftBounds`.

## App behaviour

- **Status = "offline"** + blank body means `route()` threw (usually the
  first DAL call failed). Check the F12 console/network for the real error;
  it's almost always SP auth/CORS/field-name, not the app code.
- **Daily auto-sync** (`main.ts`) is gated by a `localStorage` timestamp
  (6 h). It silently no-ops if `graphToken` isn't wired yet — don't expect
  a toast. The ⟳ Refresh button is the manual override.
- **`+`/`−` direction**: `+` zooms IN (toward single-shift detail), `−`
  zooms OUT (Today → 7d → 30d). This was reversed once; keep it this way.
- **SharePoint backend persists only on Sign off & Save.** Mid-shift slot
  edits live in the adapter's in-memory cache; a page reload before sign-off
  loses unsaved edits from the LAST 60 s, but everything before that has
  already been pushed to PMD_LiveStatus and is recovered on the next read
  (see editCache reconciliation below). Acceptable for v1.
- **editCache ↔ PMD_LiveStatus reconciliation** (fix for SFM507068 14:23
  incident, 2026-06-15): `listProduction` backfills editCache from
  PMD_LiveStatus per slot. PMD_LiveStatus is the 5-min mirror, lags the
  live keystrokes but reliably survives reloads / asset redeploys /
  fresh devices. Before the fix, a reload that ended up with a partial
  editCache (e.g. only slot 0 and slot 9 instead of 0..9) plus a
  subsequent Sign Off & Save would aggregate only the cache and burn a
  partial timeline into PMD_Production, silently dropping every slot
  and reject the cache had lost. The backfill merges per-slot — cache
  wins per slot since it's strictly fresher than the 5-min mirror — and
  skips tuples already signed off in PMD_Production (canonical).
  Sign-off then deletes the PMD_LiveStatus mirror (`deleteLiveRow`) so
  the next read finds no stale snapshot.
- **Stale PMD_LiveStatus cleanup** (added 2026-06-16): operators
  occasionally tap a machine on the wrong job / wrong shift / wrong
  date and walk away, leaving a partial row in PMD_LiveStatus that
  nobody ever signs off. Without cleanup these rows accumulated and
  the editCache reconciliation absorbed them as "in-progress live
  data", shadowing the canonical PMD_Production row when an operator
  scrolled back to review a past shift. `listProduction` now treats
  a PMD_LiveStatus row as junk when its shift ended more than 8 h ago
  AND no MachineStatus letter is set on any half-hour slot — the row
  is filtered out of the merge/display and fire-and-forget deleted
  from PMD_LiveStatus on the next read. editCache entries matching
  the same staleness rule are also purged so the next
  `pushLiveSnapshot` tick doesn't recreate the row. Future-dated
  rows (planned tap-ahead) are never touched. See
  `isStaleLiveHeader` in `src/dal/sharepoint.ts`.
- **Deleted PMD_LiveStatus rows reappearing** (fix 2026-06-16, same
  day follow-up): a supervisor deleted junk from PMD_LiveStatus by
  hand and the app re-wrote it all back — including old 03/06
  experimental data. Two causes: (1) `pushLiveSnapshot` re-broadcast
  EVERY editCache tuple every 60 s poll tick with no shift-age check,
  and the editCache lives in the DEVICE's localStorage, so deleting
  the server row never touched the cache that recreated it. (2) The
  editCache GC added earlier that day was nested under "saw a stale
  server row", so once the rows were deleted by hand it stopped
  firing. Fixes: `pushLiveSnapshot` now skips any tuple whose shift
  `shiftEndedLongAgo` (8 h past end) — this is the key defence and
  also catches OLD rows that carry real status (e.g. the 03/06
  experiment), which the junk filter deliberately leaves alone. The
  listProduction editCache GC is now UNCONDITIONAL (runs even with no
  stale server rows present). Net effect: after deploying, delete the
  old rows once more and they stay gone — the device cache no longer
  re-mirrors past shifts. See `shiftEndedLongAgo`.
- **Unlock-and-edit redesign — append/PATCH, never delete-then-rewrite**
  (fix 2026-06-16, SFM507068 second incident): after unlock + edit +
  re-sign-off, the PMD_Production row was coming back with empty
  PartNum / PartDescription / CountStart / CountEnd / Reject /
  MachineStatus. Three root causes: (1) unlockShift deleted the
  signed-off rows from PMD_Production / PMD_BreakDownlog / PMD_Rejects
  up front, so any later failure / abandonment lost the data outright;
  (2) lockShift looked up PartNum / PartDescription from the CURRENT
  PMD_Planning CSV — Epicor drops completed orders from planning, so
  the re-write put empty strings into both columns; (3) lockShift's
  "nothing edited → write a placeholder header" branch PATCHed an
  existing row with all-blank values via the MERGE path. Redesign:
  unlockShift now leaves SP rows untouched and just rehydrates the
  editCache + marks the tuple in `unlockedTuples` (persisted in
  localStorage). The listProduction self-heal skips purge for any
  tuple in this set even though PMD_Production still carries the
  locked row. lockShift sources partNumber / partDescription
  cache-first (the rehydrated slot 0 holds the originals) and falls
  back to planning only when the cache is empty (a brand-new order).
  An empty editCache for a tuple short-circuits lockShift with no
  write — the existing row stays as-is. `ProductionRecord` gained an
  optional `partDescription` field and `HeaderRow` reads
  `JobHead_PartDescription`. See `unlockShift` / `lockShift` /
  `unlockedTuples`.
- **Unlock display: Order Qty / Part# / Description / Reject preserved
  even after Epicor drops the order** (fix 2026-06-16, follow-up to the
  unlock redesign): the supervisor unlocked 1300T Day 507071 and the
  header bar came back with empty Order Qty / Part# / Description, and
  the per-slot Rejects were also missing. Two causes: (1) `selectedOrder()`
  only looked at `S!.planning`, and Epicor drops completed orders from
  the active CSV — so the synthetic order's partNumber / partDescription
  / jobRequired stayed blank. (2) `JobRequired` wasn't denormalised onto
  PMD_Production at all, so there was nothing to fall back to even when
  the rest of the row survived. Fixes: `selectedOrder()` now falls
  through to a synthetic built from `S!.prod` canonical (slot 0) when
  planning has dropped the job, surfacing the denormalised partNumber /
  partDescription / jobRequired. A new optional `JobRequired` column on
  PMD_Production is written on every sign-off (fail-soft if the column
  isn't added on the tenant yet — `stripRejectedFields` tolerates
  absence; the only consequence is Order Qty showing `—`). Reject total
  is also preserved via a new safety net in `lockShift`: when the
  per-slot rejects map aggregates to 0 but the canonical slot 0 carries
  a non-zero `rejectCount` (rehydrated from `PMD_Production.Reject` of
  an existing row whose `PMD_Rejects` / `RejectsBySlot` was wiped by an
  earlier failed unlock), the existing total wins. See `selectedOrder`
  in `src/ui/operator.ts` and the `jobRequiredOf` / `reject` resolution
  in `lockShift`.
- **Sign off fails with `POST 500 Invalid text value. A text field
  contains invalid data. Please check.`** (fix 2026-06-17): SharePoint
  returns this when a text column receives content it refuses, and
  the error names no column. Two distinct causes both surface as this
  message:
    1. **Single-line text column overflow** (most common, confirmed by
       the field 2026-06-17). The 255-char limit silently truncates
       Single line text, but the verbose REST API rejects the write
       outright. `QualityChecks` and `RejectsBySlot` carry JSON maps
       keyed by slot index and easily run 400–600 chars on a full
       shift — both MUST be provisioned as **Multiple lines of text**
       (plain, not rich/enhanced), see the DEPLOYMENT.md column table.
       Symptom: the column ends up persistently blank in
       PMD_Production while other columns on the same row save fine.
    2. **C0/C1 controls / U+2028 / U+2029 / BOM** in a value, typically
       dropped into a handover textarea by Excel/Word copy-paste.
  Fixes: (1) `sanitizeBodyStrings` scrubs the body just before every
  PMD_Production / PMD_LiveStatus write — strips C0 (except `\t \n \r`),
  C1, U+2028, U+2029 and the BOM, killing cause 2 before it reaches SP.
  (2) `postWithFieldRetry` handles the 500 by bisecting string fields
  (longest first, so QC/RejectsBySlot overflow surfaces immediately),
  logging the offender, and writing the row without it so the rest of
  the sign-off lands. The log message distinguishes the two causes:
  values > 255 chars are flagged as needing a column-type change in
  SharePoint; shorter values are flagged as having a bad character.
  See `sanitizeBodyStrings` + `findInvalidTextField` in
  `src/dal/sharepoint.ts`.

- **A re-opened order could only be corrected on the device that unlocked
  it** (fix 2026-11-10). `Reopened = Yes` opens the row on every device,
  but the rehydrate + `unlockedTuples` flag only ran where Unlock was
  pressed. Anywhere else the sheet showed "Re-opened for correction", an
  edit snapped back on the next read (purged as a stale copy of a signed
  tuple), and Sign Off found an empty cache, wrote nothing and still
  toasted "Signed off" — leaving the row Reopened, which the KPI page
  (`r.locked` only) then left out. Now: the first edit on another device
  adopts the tuple from the signed row the server last gave
  (`adoptReopenedTuple`); a sign-off with nothing changed sets
  `Reopened = No` itself and throws if that fails; and once an unlock the
  server confirmed reads `Reopened = No` again, every device drops its
  local flag and copy (`reopenSeen`) instead of shadowing the row another
  device signed. A tenant without the column keeps the device-local
  unlock. See `tests/reopened-cross-device.test.ts`.
- **PMD_ShiftPlan is not kept from a planning read that holds no plan**
  (2026-11-10). A header-only export or a renamed `Machine` / date column
  froze "nothing planned" onto every press of the shift. `keepShiftPlans`
  and `replanShiftPlans` now answer null and write nothing (the keeper
  retries in five minutes) unless Planning.csv has at least one ERP order
  with a press and a Start–Due window (`planningHoldsAPlan`). A file that is only
  *partly* wrong — half its rows — cannot be told from a short plan here;
  the export script's atomic write is the defence for that.
- **Throttling** (2026-11-10). SharePoint Online answers 429, or 503 with
  `Retry-After`, without running the request; one of those used to fail a
  whole sign-off. Every call now goes through `fetchThroughThrottle` (three
  more tries, waits as asked, 15 s at most). A 503 with no `Retry-After` is
  not retried — the request may have been run.
- **A value SharePoint refuses at sign-off is shown to the signer**
  (2026-11-10). The row still lands without it (see the `Invalid text
  value` entry above), but the sheet now reads `takeWriteWarnings()` after
  `lockShift` and holds a notice open naming the column — it used to be a
  console line only, so a shift's Quality Checks could be lost behind a
  "Signed off" toast.

- **Co-Run no longer asks for equal Order Quantities** (2026-11-10). The
  ⛓ Co-Run link, the status mirror and the Trace board's co-run cards used
  to need both orders at the same quantity. An uneven pair is real: both
  parts run together until the smaller order is made, then that cavity is
  blocked and the die carries on. The quantity test was only ever a stand-in
  for "not two colours of the same die", so that is now asked directly: two
  orders co-run when they are two different parts, same non-empty
  `DieNumber`, both `CoRun = Yes`, and `PMD_ProductDieColor` does not give
  the two parts different colours (a matching `ActualColor` name OR a
  matching hex is the same colour; a part with no colour recorded is not
  told apart). **If a link is missing, check the two parts' colour and
  DieNumber in the list** — they are compared as text.
- **Reject Pareto by Die#** (2026-12-17). "Other dies" (the dies past the
  first 14) is drawn last, after every ranked die, as a Pareto draws
  "Other". The floor-wide defect × MachineStatus badges under the chart are
  gone from the die view: hovering a die's bar lists its defects with their
  MachineStatus split, and clicking the bar (or the die's row in the list)
  opens that die's breakdown — each defect's MachineStatus bar and counts,
  under the page's machine / die filter.
- **Co-run orders start and sign off together** (2026-12-17). The floor
  forgot the second order of a co-running die: never started, so its parts
  were not recorded, or started and never signed off. Now:
  - **✅ Confirm** on one order also starts, for each other part of the die,
    its order planned nearest to it on this press and shift
    (`coRunJoinTargets`; nothing for a part that already has an order running
    or signed this shift). Same operator and supervisor, same machine status;
    the toast names it (`+ co-run SFM…`). Not done for an order already live
    on another press.
  - **Count Start / End** typed on the order planned first carry onto the
    others while they still hold its old number (`countFollows`); a number
    typed on any order fills a partner's blank. A number typed on the second
    order is its own and is never overwritten.
  - **Sign off** lists the co-run orders under the summary, ticked, with
    Count Start / End (defaulting to this order's, editable), each order's
    own Reject and the Good. It also lists a partner never started on this
    sheet: it takes this order's machine status. Untick one that did not
    run. Each is locked with its own `lockShift`; one that fails says so.
  Which orders co-run is unchanged (same die, `CoRun = Yes`, colours not
  different; Order Quantity is not asked). Browser check:
  `tests/e2e/corun.e2e.mjs`.
  **Cavities are per part** (confirmed by the site, 2026-12-17):
  `PMD_DieMaster.Cavities` counts the cavities of ONE part, so a die making
  two parts, two of each, is ×2, and each co-run order counts its own part
  ×2 — Good = (End − Start) × cavities is right on both orders.
- **Yield% is by weight** (2026-12-23). The KPI table, its totals, the Yield
  tile and the Mango yield finding: Σ good kg ÷ Σ (good + reject) kg, each
  order's pieces × `PMD_DieMaster.PartWeight` (kg) of its part's die. One order on
  its own reads the same as by pieces; rows that mix parts do not. No weight
  on the die → a power curve through the site's two figures (1600T 4.5 kg,
  320T 0.5 kg); Batt1 / Batt2 are 1,000 T and an Hstamp piece is 4.0 kg
  (all confirmed by the site).
  The cell's tooltip gives the kilograms, the yield by pieces and the share
  estimated. The operator table's yield is still by pieces.
- **Output's tooltip lists the planned orders**, not the plan's definition
  (that is on Schedule Adherence). It reads the kept plan (`PMD_ShiftPlan`);
  without one, Planning.csv (Last 24h) or what the sign-off saved, where a
  planned order that never ran has no row and shows as "other orders".
- **Assembly board, PMD bars: no opacity, nothing over the colour**
  (2026-12-23). They are compared to decide colour changes. A bar with no
  `ColorHex` on its part is an empty dashed box, not status green / pink.
  First the hex is borrowed from another part of the same colour, and the
  tooltip says from which. **"Aqua" is "Aqua-E"** (2026-12-23): descriptions
  leave off the one-letter grade the list's ActualColor carries, so
  `core/die-match` used to add new Aqua parts with a die and no ColorHex.
  Rows it wrote before that still need their ColorHex filled in by hand.
- **🔒 Block a cavity** (2026-11-10). On the operator sheet, under the
  header row: shown when a part of the die has less than one full shift of
  its standard output left (8 h ÷ `JobOper_ProdStandard`) and another part
  has more left. Added up by PART over every order of it the press has in
  its list, so an order with another order for the same part behind it does
  not raise it. Job Left is the sheet's own figure (signed shifts + this
  shift), so a missing sign-off on an earlier shift delays the reminder the
  same way it overstates Job Left. No standard on the order → no reminder.
  See `cavityBlockReminders` and `tests/corun-cavity-block.test.ts`.

### Open — not fixed, needs a decision or facts from the site

- **`scripts/sync-epicor-to-sp.ps1` cannot produce the Planning.csv the app
  reads.** It writes no `Machine` column and no "no of shift" column; the
  parser, every test fixture and the Assembly press parser all need
  `Machine`. Deployed as DEPLOYMENT.md § D says, it yields a file in which
  no order belongs to any press. Whatever produces the real file is not in
  this repository — bring that script in, or add the two columns here once
  the Epicor field behind `Machine` is known. Until then the script's own
  header check (`JobHead_JobNum` only) does not protect the app.
- **All shift maths runs on the device's clock and time zone.** There is no
  plant time zone in the code: a viewer whose computer is on Auckland time
  sees "now", the current shift and Last 24h two hours out, and a device
  that writes from there keeps the shift plan early and sweeps live rows
  early. Floor iPads on automatic Sydney time are unaffected. Either pin
  the zone in `core/shifts.ts` or refuse to write from a device that is
  not on it.
- **The two daylight-saving nights.** A shift is 16 half-hours from its
  local start, so the Night that gains an hour (first Sunday of April) has
  no slot for 06:00–07:00, and the Night that loses one (first Sunday of
  October) runs its last two slots into the Day shift. Two shifts a year;
  how to book the ninth hour is a floor decision.
- **List view threshold.** Only `PMD_ShiftPlan.ShiftId` and
  `PMD_DieChangeLog.EventKey` are indexed by the app. Reads of
  `PMD_Production`, `PMD_Rejects`, `PMD_BreakDownlog` and `PMD_LiveStatus`
  filter on `Title` and the date column; past 5,000 rows SharePoint refuses
  a filter on an un-indexed column. `PMD_Rejects` (one row per reject
  event) gets there first. Check that the date column of each is indexed
  on the tenant.
- **Sign-off is a picked name, not a login.** The supervisor on a signed
  row is whoever was chosen in the dropdown; the supervisor password
  (compiled into the bundle) gates Unlock and the overrides only. There is
  no record of who unlocked a row, when, or what it said before the
  correction — turn on version history for `PMD_Production` to get the
  before/after from SharePoint itself.

## Assembly board

- **FactoryCalendar days one day early in summer — 1 January a working
  day** (2026-11-10). A date-only cell comes back as the UTC instant of the
  SITE's midnight. It was taken to the nearest UTC midnight, which is the
  right day only for a site within eleven hours of UTC. On a site whose
  regional time zone is further east (Auckland, UTC+13 in summer) every
  summer day read one early: Christmas on the 24th, New Year's Day on
  31 December, and 1 January open with work loaded on it; winter days
  (UTC+12, exactly on the half) read right, which hid it. The board and the
  KPI page's Machine Utilization now ask the site for its zone
  (`_api/web/RegionalSettings/TimeZone`) and read each cell in it; a day
  added from the board is written as the site's midnight. If the zone cannot
  be read the old reading stands. Not covered: a person whose PERSONAL
  SharePoint regional settings use another zone than the site types days in
  that zone — set the site's zone, or enter the days from the board.
- **Two identical `ASSY_Production` rows for one job-day** (fixed
  2026-09-16). The sync reads the whole list once, decides which days have
  no row yet, and opens them. Two boards on the same plan — a second tab,
  another supervisor's screen, the terminal left open on the line — both
  read "no row for today" and both opened one, so the day's *first* row
  could be written twice. It showed on closing an order because that is
  when a day's first row is usually written; updates are idempotent and
  never duplicated anything. Downstream, `createAssemblyDataLayer` throws
  `Duplicate Assembly result: job|day` and the Assembly KPI page refuses
  the range, which is correct — it cannot know which row is the figure.
  Three things close it: rows are matched on `RecordKey` rather than on a
  parsed `Date` (a SharePoint date column answers in the site's timezone,
  not necessarily the shift's day); the key is asked for again immediately
  before a row is opened, so a row another board has just written is
  updated instead; and a create refused by the list's unique index on
  `RecordKey` is recovered by writing into the row that won. **Keep that
  unique index** — `config/assembly-lists.json` asks for it, and
  provisioning cannot enable it while duplicates already exist, so clear
  them first.
- **`RecordKey` is generated, not derived** (since 2026-09-16). The board
  makes one when a shift first saves a day's entry and stores it on the
  plan; both sides then carry it. Deriving it from `Job|YYYY-MM-DD` tied a
  row's identity to the one field on the record that can be read two ways.
  The old key and the `Date` column are still tried, in that order, so
  nothing already in the list is orphaned — and a row recognised that way
  is rewritten under the booking's key, so each is asked the old questions
  once in its life. If the saved plan is ever lost the keys go with it; the
  day fallback then matches those rows and re-keys them, so no duplicates
  are written.
- **`BookedHour` must exist on the list before this build is deployed.**
  Every column the sync writes has to be there, so until it is the write
  fails with `Missing SharePoint column: BookedHour` in the board's banner
  and *no production is recorded at all*. It is in
  `config/assembly-lists.json`; re-run `provision-assembly.ps1 -Apply` or
  add a Number column named exactly `BookedHour`.
- **Efficiency reads blank for everything booked before that.** It is now
  Std h ÷ Booked h, and a row with no measured hours is excluded from both
  sides rather than scored — a day nobody timed did not take no time. The
  figure fills in from the first entry saved after the column exists.
- **Duplicates already in the list are reported, not removed.** The sync
  names the extra row's item id in the banner and keeps the *oldest* row
  for that day current. Deleting somebody's production row is not a
  decision a background sync makes; delete the named extras in SharePoint
  and the KPI page reads the range again.
- **A missing column is not a red light.** `JobReleased` and
  `MaterialPrep` are optional in `Planning1.csv`. Where the export carries
  neither, every order reads `released: null` / `materialPrep: 'unknown'`,
  and the start gate used to stop every start with "Release status is
  missing · kit status missing" and ask for an override — which the floor
  then clicked through on the orders that mattered too. `startEligibility`
  now gates on what the plant has said (not released, a real shortage, a
  kit reported not ready, nobody allocated) and steps over what it has not.

## Build / toolchain

- **Deployed app shows mock data / old P-codes = built without
  `VITE_BACKEND=sharepoint`.** The page now says so itself: a red bar under
  the top bar, "Demo data — this page is not connected to SharePoint…"
  (`backendWarning`, 2026-11-10), also for a mistyped value or a missing
  `VITE_SITE_URL`. Vite bakes env vars in at *build* time only.
  No `.env.local` (or wrong content) → `createDataLayer` falls back to
  `memory`, so you see seeded data and Afternoon/Night look empty. Fix:
  create `.env.local` (VITE_BACKEND + VITE_SITE_URL + VITE_PLANNING_PATH),
  `npm run build`, re-upload `dist/assets/index.js` + `index.css` to
  `SiteAssets/pmd/assets/`, hard-refresh (Ctrl+F5). Confirm via the
  `[pmd] backend = …` console log on boot.
- **Stable filenames + browser cache**: assets are hash-free
  (`assets/index.js`), so after re-uploading you MUST hard-refresh
  (Ctrl+F5) or the browser serves the cached old bundle. If sticky, add a
  `?v=<n>` query param to the `<script>`/`<link>` src in the SPFx web part.

- SPFx needs **Node 18** (`nvm use 18.20.x`); 20/22 are fine for plain Vite
  but the SPFx generator (`@microsoft/generator-sharepoint@1.18`) wants 18.
- Vite emits **hash-free** `assets/index.js` / `index.css` on purpose so the
  SPFx wrapper's URLs stay stable across rebuilds. Don't re-enable hashing.
- `noUnusedLocals` is on — an unused import/var fails `tsc` and the build.

## Process

- Push to `claude/soc-module`. If push is rejected, fetch and merge first
  (the branch sometimes gets commits from the Claude Code UI, e.g. shift
  label tweaks).

## Schedule Adherence: a shift charged for the shift before (fixed going forward)

- Symptom (HStamp, 12 Nov 2026): Afternoon ran SFM508005 all shift (209
  good) and read 209/185, 51%, with SFM508226 at 0/91; Day read 56/— with a
  blank order row.
- Cause 1: the plan of record was Planning.csv's windows as written that
  morning. SFM508005 was to end at 19:30 — true only if the Day made its
  180; it made 56. Fixed: the plan is kept from where the press stands at
  the shift's start (`pressPlanFromShiftStart`, docs/kpi-shift-target.md).
- Cause 2 (blank row): the Day's PMD_ShiftPlan row was kept at plan 0, and
  output against a 0 plan was one nameless "unscheduled" line. Fixed: it is
  reported order by order.
- NOT fixed, and not confirmed: WHY the Day's row was kept at 0. The row is
  written 30 minutes into the shift from PMD_Planning as it then stands;
  most likely the 07:30 plan had not reached it yet. Check the row's Created
  time in SharePoint against when the planning sync ran.
- Rows of shifts already over are never rewritten: 12 Nov's figures stay as
  they are. Since 2026-11-18 a row kept before the plan reached Planning.csv
  is put right by the first export that has it — from then to the end of
  the shift, not before (docs/kpi-shift-target.md, "Kept up with
  Planning.csv").

## A shift recorded under the crew of the shift before (fixed)

- Symptom (HStamp, 12 Nov 2026): the Afternoon sheet named John Taylor and
  Tin Maung — the Day's operator and supervisor — while every Quality Check
  on it was signed by the Afternoon operator. The KPI page showed the Day's
  people in the Afternoon.
- Cause: on the Operator page the names of a sheet not yet confirmed are
  only staged, and the staged names survived a change of shift. A crew that
  tapped ✅ Confirm without re-picking was recorded as the crew it relieved.
- Fix, capture (`namesForSheet`, core/crew.ts): staged names carry to the
  next order on the same press in the same shift only; a new shift or
  another press starts blank, and ✅ Confirm then asks for both.
- Fix, reading old sheets (`sheetPeople`): where the named Operator signed
  none of the operator Quality Checks and somebody else did, the signers are
  the operators. Used
  by the KPI Operator column, the shift head-counts and the per-operator
  tables. PMD_Production itself is not rewritten — a supervisor can still
  correct a sheet by unlocking it.
- Overtime: the Operator, Supervisor and Quality Check pickers list the
  shift's own roster (PMD_Operator.Shift) first and everybody else under
  "Other shifts — overtime" (`otherShiftNames`). With the names no longer
  carried across a shift change, somebody rostered on Day and staying on
  into the Afternoon could otherwise not put their own name on its sheet.
- Overtime in the head-counts (`shiftStaffing`, `floorStaffing`,
  core/crew.ts): on the KPI page's Day / Afternoon / Night rows a person on
  a shift the People list does not roster them on counts as 0.5 (4 of the
  shift's 8 hours — a FIXED share, Production's choice, 13 Nov 2026: the
  sheets do not record how long anybody was in). Over several days a row is
  the average per shift worked; TOTAL adds the three rows, so a person who
  did their own shift and stayed on is 1.5 there, named once.
  Limits: it rests on PMD_Operator.Shift being current — a crew whose tag
  is out of date (rotation, a swapped shift) reads as overtime and counts
  half. Somebody untagged, or not on the list, always counts 1. Overtime of
  2 h or of a whole shift counts 0.5 all the same.
- Break cover: the Quality Checks are signed by whoever is running the
  press, so a sheet can have more than one signer. All of them show on the
  press and order rows (named Operator first); the shift and floor
  head-counts count each person once. The sheet's output stays with the
  named Operator in the per-operator tables.
- Limit: a sheet with a leftover name and NO Quality Check signed cannot be
  told from a correct one. And an operator who never signs his own checks,
  on a press where somebody else signs all of them, reads as a leftover.
- Supervisors go by their signatures, shift by shift (`shiftSupervisors`,
  core/crew.ts; changed 16 Nov 2026). The Supervisor a sheet names — and
  the name it is signed off under, which is the same field — is a pick from
  a list, not proof the person was in: a sheet confirmed without re-picking
  carries the supervisor of the shift before, one signed off later carries
  whoever signed then. Seen on a Night of three people (Joe, the second in
  charge, standing in for the supervisor) that counted four.
  Rule: where a shift's supervisor Quality Checks (slots 2, 8, 14) are
  signed, its supervisors are the people who signed them, plus a named
  Supervisor who signed any Quality Check of that shift on any press.
  Production's reasoning: whoever is on shift shows up in the signatures,
  and with the supervisor away the second in charge signs under their own
  name. A shift with no supervisor check signed keeps the names as written
  — as who its supervisor IS, for the standby and unattended rules.
  For the head-count (`supervisorsIn`) that is not enough: production's
  rule is "no signature, not in". Signing the checks is not required for
  sign-off, and on the Night above nobody signed the supervisor's, so the
  names stood and it still counted four. A supervisor is counted in a shift
  only with a Quality Check of it signed in their name; the names stand
  only where the shift has no Quality Check signed at all.
  This replaces "supervisors are not second-guessed" (13 Nov 2026). A person
  on overtime is still rightly in two shifts — Tin Maung on 12 Nov, Day and
  Afternoon — but is now counted in the second only by a Quality Check
  signed there (or where that shift has no check signed at all).
  Limits: a supervisor who was in and signed no Quality Check, on a shift
  where the operators signed theirs, is not counted — a shift whose
  supervisor never signs the checks reads one person short. One person
  under two spellings (PMD_Operator Name vs. the free-text Supervisor_1) is
  two people; the TOTAL cell's tooltip lists the names.
- The People list does not say who supervised a shift: a second in charge
  is on it as a supervisor (so they can pick their own name) and runs a
  press on every shift the supervisor is in. The standby and unattended
  rules take the shift's supervisors from `shiftSupervisors` only.


## PMD_ShiftPlan kept up with Planning.csv (2026-11-18)

- Rows are written an hour before the shift and, while it runs, rewritten
  from the moment a new export asks for something else in what is left of
  it (docs/kpi-shift-target.md). What the shift was asked for before then is
  never rewritten.
- Not checked on the tenant: the file's TimeLastModified read
  (`getFileByServerRelativeUrl(...)?$select=TimeLastModified`). If it fails,
  the keeper replans every 15 minutes instead.
- A plan written an hour ahead reads where the presses stand at that hour,
  not at the shift's start: the order on the press is asked for up to an
  hour's output too much until the first export after the start replans it.
- A job signed off mid-shift saves the kept plan's figure as it stood then
  (PMD_Production.ScheduleAttain / SchedulePlan). A later rewrite does not
  update it. The KPI page reads the row, so this only matters for Power BI
  and for shifts older than last month, whose rows are deleted.
- Rows of shifts before the 1st of last month are deleted once a day.

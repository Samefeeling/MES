# SOC HMI replica — architecture, templates, photo protocol, validation

Companion to `docs/SOC.md` (the SOC page and its rules). This file is the
technical specification of the press-screen replica since the box-ID redesign
(skill `.claude/skills/soc-hmi-redesign`, 2026-12-11).

**Status, plainly:** the code path from a reading to a drawn box is
implemented and tested on synthetic readings for every box of every template.
**No template has been verified against an independently annotated real
photo.** Every press is NOT VERIFIED until `tests/soc-golden` has annotated
photos (see *Validation*).

## 1. Architecture

```
layouts.json (templates, versioned)          src/dal/soc-layouts.json
  └─ parameter registry: one box = one ID    src/core/soc/parameter-registry.ts
       └─ routing / legacy mapping adapter   src/core/soc/routing.ts
            ├─ press boxes  (by ID → column → one legacy name)
            ├─ device boxes (AUX.* namespace)  auxPages in src/core/soc-layout.ts
            ├─ notes        (special instructions)
            ├─ excluded     (stated reason)
            └─ review queue (never drawn on a screen)
  photo snapshot (read.json v1/v2)           src/core/soc/photo-snapshot.ts
  value resolution (intake, carry-over)      src/core/soc/value-resolution.ts
  HMI model (fixed structure)                src/core/soc/hmi-model.ts
  screen model (the one production entry)    src/core/soc/screen-model.ts
  audits                                     src/core/soc/audit.ts, golden.ts
UI                                           src/ui/soc.ts (draws the screen model)
```

The UI, the audit scripts and the tests all call `screenModel()`; what is
tested is what is drawn.

### Why the old design failed (audit of cee6016)

| Problem | Cause | Now |
|---|---|---|
| A — devices took press values (Batt1 VG page: 26 boxes; 1300T valve gate 0 time) | device pages were resolved first, by label regex, and the press only got what was left | routing first: a press box ID, a column of the press's template or its one legacy name is never offered to a device; devices have their own IDs (`AUX.*`) |
| B — an old standard column covered the photo value | `Resolver.cellBody` read standard columns before the reading with the box ID | one box = one ID; all keys of the box are evidence; a box-ID reading ranks first; different values are a *conflict* shown in the box |
| C — two keys for one box, the first stored won | identity was the label text; `byId` took the first key | intake writes the reading under every key the standard holds that box by (one value per box); two readings in one batch are kept both, as a conflict |
| D — history covered the photo | carry-over compared names, not boxes | carry-over fills only box IDs the current setting has no value for |
| E — "More on this screen" / "Other" | catch-all lists | removed from the SOC page; unplaced values go to the review queue (button under the HMI) with the reason |
| F — the audit only checked "some page took it" | `auditPhotos` counted keys seen | `audit:soc:hmi` checks machine, page, block, row, column, value, once, not on a device, not in review; `audit:soc` uses the screen model |

## 2. Machine template specification

`layouts.json` → `layouts.<press>`:

| Key | Meaning |
|---|---|
| `template.version` | `v1`… A screen change (software update, page re-arranged, box added) is a **new version**; old records keep being drawn with the template version they were read on once more than one version exists |
| `template.effective` | date the version applies from |
| `template.status` | what it was drawn from and how far it was checked |
| `template.verified` | `true` only when every page passed the golden-photo acceptance. All `false` today |
| `template.screenResolution` | pixels of the press screen; `null` until measured on the press (never guessed) |
| `template.referencePhotos` | the photos the template was drawn from |
| `pages[]` | in the press's own navigation order (`machines.<press>.nav` = the button labels) |
| `pages[].blocks[]` | `t` title, `span` (twelfths of the screen width), `rows` |
| cell `"@ID =Col,~rx\|unit"` | a box: permanent ID, legacy standard columns, curated legacy label patterns, unit when no head carries it |
| `"#Head"`, `"text"`, `"<"`, `""` | column head, label, the box on the left spans this column, empty |
| `meiki: 1` + `id` + `count` | Meiki hold + fill table: IDs `<id>.HOLD.STAGEnn.<FIELD>`, `<id>.FILL.STAGEnn.<FIELD>`, `<id>.FILL_TIME`; `count` names the boxes holding the segment counts set on the press |
| `dyn` + `id` + `countId` | LS Mtron stage table: IDs `<id>.<PRE>.STAGEnn.<FIELD>` (e.g. `T13.INJ.STAGE01.PRESSURE`); `countId` = "Inject Stages" / "Hold Stages" box |

**Structure never depends on data.** Static blocks always draw every box,
empty or not. Stage tables draw `max(stage count set on the press, highest
stage holding a value, minimum)` stages — the press itself draws as many stage
columns as its stage count; a value is never dropped because the count is
lower. Stage identity is the process stage (ID); the physical column is
computed: highest stage on the left, stage 1 on the right (Meiki, LS Mtron,
Batt2 opening / retract arrows). Merged boxes (`<`) are one box over several
stage columns.

Templates per press today:

| Press | Template | Pages | Static boxes | Stage boxes | Source |
|---|---|---|---|---|---|
| 1600T | v1 | 5 | 216 | — | SOC-T HMI photos |
| 1300T | v1 | 10 | 422 | 33 | HMI photos (Core, Valve Gates checked 2026-12-09/10) |
| Batt1 | v1 | 8 | 299 | — | HMI photos die 269, after the system update |
| Batt2 | v1 | 12 | 264 | — | HMI photos (03, 06 checked 11.12.26) |
| 850T | v1 | 7 | 160 | 81 | SOC-T HMI photos |
| 550T | v1 | 7 | 160 | 81 | SOC-T HMI photos |
| 320T | v1 | 6 | 146 | — | SOC-T HMI photos |
| 650T | v1 (retired) | 7 | — | — | Meiki layout assumed; history only |
| 150T, 125T | paper-v1 | — | — | — | **no HMI photos: setting-sheet mode, no invented HMI** |

`npm run soc:template-sheet -- <press>` prints the box-by-box worksheet of a
template (Batt1: `docs/soc/templates/Batt1.md`).

## 3. Parameter dictionary

`layouts.json` → `params`: box ID → display label (2203 entries: 1667 static
boxes of the active presses, 276 stage boxes, 650T, setting sheet). The label
is display only; identity is the ID. Prefixes: `T16` 1600T, `T13` 1300T, `B1`
Batt1, `B2` Batt2, `T85` 850T, `T55` 550T, `T32` 320T, `T65` 650T, `SH`
setting sheet, `AUX` devices.

Device namespace (never used by a press template; asserted by tests):
`AUX.DME.ZONEnn`, `AUX.GAS.MOD1.DELAY`, `AUX.GAS.MODn.STAGEnn.TIME|PRESSURE`,
`AUX.GAS.MODULE`, `AUX.GAS.TRIGGER`, `AUX.VG.GATEnn.DELAY|OPEN`,
`AUX.HEAT.NOZZLEnn`, `AUX.ROBOT.<ITEM>`.

Not yet in the dictionary (needs the press's documentation, not invented):
data type, precision, valid range, set point vs monitor per box. Ranges in use
remain the existing business rule (usual range = 5th–95th percentile of the
press's records).

**One dictionary everywhere.** `npm run soc:dictionary -- --out dict.json`
exports every box with its machine, template version, page, block, row,
column, unit, label and legacy names, plus a fingerprint.
`npm run soc:dictionary -- --check <copy.json> …` compares another copy
(the SOC skill's `assets/hmi_layouts.json`, `PMDSOC/Export/layouts.json`) box
by box and exits 1 on any difference.

## 4. Photo reading specification (read.json)

Responsibilities: the **reader** (soc-sheet-digitizer-v2 skill, office PC) finds
the press and page, straightens the photo and reads each box; the **MES**
validates the box IDs against the template, stores, resolves and draws. The
MES never decides a position from a free label when a box ID is given.

**v1** (current `intake.py`): `record.fields`, `record.machine_specific`
(`"Screen > Label = 600.0 [mm] (off)"`, label may end ` @BOXID`),
`uncertain`, `flags`. Still accepted.

**v2** (contract for the reader):

```json
{
  "schemaVersion": 2,
  "machineId": "Batt1",
  "templateVersion": "v1",
  "pageId": "VALVE_GATE_1",
  "batchId": "…", "photoId": "05.jpg", "takenAt": "2026-12-11T10:30:00",
  "observations": [
    { "observationId": "OBS-001", "cellId": "B1.VG.VG01_DLY_TIME", "rawText": "1.20",
      "value": "1.20", "unit": "s", "status": "read", "quality": "clear",
      "photo": "05.jpg", "region": [412, 233, 88, 30] }
  ],
  "unknownPages": [{ "photo": "07.jpg", "note": "no title bar" }]
}
```

- `status`: `read`, `uncertain` (stays in its box, marked; fills only an
  empty box on intake), `unreadable` (box kept empty and marked: re-photograph).
- `quality` is a stated condition (glare, blurred …). A numeric `confidence`
  is allowed only when the reader can justify it; none is invented.
- A `cellId` the template does not have → review (`unknown-id`), never matched
  by name. A `templateVersion` other than the press's → the batch is held for
  template confirmation. `unknownPages` → review.
- Every observation gets exactly one disposition (box, device, note, excluded
  with reason, review) — `photoSnapshot().disposition`.

**Reader v2 (in this repository):** `.claude/skills/soc-sheet-digitizer-v2/`
replaces the v1 skill. Its reading template `assets/hmi_templates.json` is
generated from `src/dal/soc-layouts.json` (`npm run soc:dictionary --
--skill …`) and tested against it (`tests/soc-digitizer-v2.test.ts`), so the
reader, the stored data, the HMI and the lookup use one dictionary. Its helper
`scripts/soc_v2.py` binds every reading to a box of the photo's page, refuses
unknown IDs, boxes of another page, empty readings and unsure readings without
a reason, and adds two optional fields: `pages` (photo → page or
`DEVICE:<device>`) and `dictionary` (fingerprint read against). Device
controller photos use `AUX.*` IDs (DME zones, external valve gates, nozzle
heaters, robot); a device reading the MES cannot place on that press's device
page goes to the review queue. Gas / Air mould controllers have no device IDs
yet. The DAL turns a v2 `read.json` into v1 keys `label @ID` on load
(`asReadResult`), so the intake and the readings list take both; `export-v1`
writes the same for an MES build without v2 support.

Photo processing in the reader (§8.1 of the redesign), all in `soc_v2.py`:
`doctor` (can this PC read and write the PMDSOC photos: folder found,
OneDrive online-only photos, a test file written into a batch folder and
removed) → `new` (machine from job.json) → `page` → `grid` / `align` (four
screen corners → the screen straightened onto the press's canvas: rotation,
tilt and keystone removed) → `overlay` (the page's calibrated boxes on the
straightened screen) → `cells` (every box cut out and labelled with its ID)
→ `add` (each reading keeps its `region` on the original photo) →
`validate` → `finalize` (snapshot closed; `revise` keeps the closed version
as `read.v2.revN.json`). Box positions are measured once per press page from
a real photo into `assets/calibration/<press>/<pageId>.json` (geometry only,
`draft` until a person checks the overlay). Work images go to a local work
folder, never into PMDSOC. The skill's own test
(`tests/test_soc_v2.py`, run from `tests/soc-digitizer-v2.test.ts`) draws a
page, photographs it in software with a known perspective and checks that
every box is cut from the right place and its region lands on the photo.

Still open in the reader: no page is calibrated yet (needs the real photos
on the office PC: `calib set` / `overlay` / `calib check` per page); the v1
SharePoint transport (intake.py import / readback) is not in this repository
and not replaced (the synced PMDSOC folder is the transport); page
identification and corner picking are done by the person or Claude looking
at the photo, not by an automatic classifier.

## 5. Values: which value a box shows

| View | Shows |
|---|---|
| Setting (latest) | the shown standard; boxes it has no value for are filled from the die's earlier settings on this press, newest first, box by box — amber corner, tap for where from |
| Record (History) | that record only |
| Conflict | a box stored with different values: the box-ID reading first, then the column, then a legacy name (a fixed rank, never storage order); purple outline, all values in the tooltip and in the review queue |

Photo intake (`takeInReadings`): readings are applied box by box (one value
per box); an older batch read late does not replace values a newer batch set;
**an Approved standard changed by photos becomes Provisional with
NeedsApproval** — the approved revision stays in History and can be restored
(previously the status stayed Approved). A separate "approved standard" view
and a "photo batch" view on the page are **not built yet** (the snapshot model
`photoSnapshot()` exists).

## 6. Legacy data and migration

No production data is changed by this redesign. Old standards, records,
`ValuesJson`, `MSJson`, events and photos are read as they are, through the
legacy mapping adapter (column → box from the template; old label → the one
box whose curated pattern accepts it; several boxes → review; no similarity or
equal-value matching).

`npm run soc:migrate-dryrun -- PMD_SOC.json [--out report.json]` — **dry run
only**: per press, boxes stored under several keys, conflicts, review items.
There is no apply step: a conflict is resolved by a normal SOC edit (a new
revision with history rows, restorable). Backup = the export itself and the
event `SnapshotJson` of every revision; rollback = Restore of the previous
revision (supervisor) or redeploying the previous MES build (no schema
change: no new list or column was added).

## 7. HMI calibration guide

1. Photograph every page of the press straight on (whole screen, no glare).
2. `npm run soc:template-sheet -- <press>`; tick each box against the photo.
3. A box missing, extra or moved: change the template in
   `src/dal/soc-layouts.json` with a **new template version** when the press's
   screen really changed; a box's ID never changes or moves to another box.
4. Run `npm test`, `npm run audit:soc:hmi`, then `npm run soc:skill-sync`
   (the reader's template copy).
6. Box positions for the reader: on the office PC, per page, `soc_v2.py align`
   a clear photo, `calib set` the blocks (and odd boxes), `overlay`, and
   `calib check` once every box sits on its field; commit
   `assets/calibration/<press>/<pageId>.json` (never the photo).
5. Annotate at least one photo per page in the golden set (`tests/soc-golden`),
   by a person, values copied from the photo only.

## 8. Validation

- `npm run audit:soc:hmi` — every box of every active press, one at a time,
  a whole page at once, and all boxes = 100; plus the audit scenarios
  B/C/D. Expected positions are read from the raw template JSON, independent
  of the registry and renderer. Mutation-checked: re-introducing the old
  device-first order or reversing stage order makes it (or
  `tests/soc-equipment-routing.test.ts`) fail.
- `tests/soc-*.test.ts` — Tests 1–14 of the skill.
- `tests/soc-golden.test.ts` — real-photo acceptance; reports NOT VERIFIED
  for every press until annotated photos exist in `$SOC_GOLDEN_DIR`.

Results 2026-12-11: see `docs/soc/VALIDATION-2026-12-11.md`.

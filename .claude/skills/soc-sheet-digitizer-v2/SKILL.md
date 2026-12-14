---
name: soc-sheet-digitizer-v2
description: Read press HMI photos of a SOC photo batch (PMDSOC\Photos) box by box into read.json v2 - machine, page, straightened screen, calibrated box regions, every value bound to its permanent box ID from the MES parameter dictionary - validate and close it as a snapshot, and rescan old batches into read.v2.json with a comparison report. Replaces soc-sheet-digitizer (v1, free labels).
argument-hint: "[doctor|read <batch-dir>|rescan [press ...]|calibrate <press> <page>|check]"
---

# SOC sheet digitizer v2

Replaces the v1 `soc-sheet-digitizer` skill (intake.py / layout_ids.py /
assets/hmi_layouts.json). v1 wrote free text labels and the MES guessed the
box from the words. v2 follows the photo processing order of the SOC HMI
redesign (MES repository: `.claude/skills/soc-hmi-redesign/SKILL.md` §8,
`docs/SOC-HMI.md` §4):

1. machine (job.json) → 2. page → 3. straighten the screen → 4. match the
calibrated template → 5. read box by box, each value bound to its box ID →
6. validate → 7. close the snapshot.

One parameter dictionary for photo reading, stored data, the MES HMI and
lookup: `assets/hmi_templates.json`, generated from the MES
(`src/dal/soc-layouts.json`). Where each box sits on the screen:
`assets/calibration/<press>/<pageId>.json` (geometry only, no values).

Helper: `python scripts/soc_v2.py <command>` (on Windows `py` works too).
Reading and writing need only Python 3.9+; the image steps need Pillow
(`py -m pip install --user pillow`). Below `$S` = that script, `$B` = a batch
folder, `$R` = `$B\read.v2.json`.

## Where things are

| What | Where | Written by this skill |
|---|---|---|
| Photos, job.json, old read.json | `PMDSOC\Photos\<die>\<press>\<folder>\` | never changed |
| The v2 reading | `$B\read.v2.json` (+ `read.v2.revN.json`, `read.v2.oldN.json`) | yes |
| Rescan report | `$B\rescan-report.txt` | yes |
| Straightened screens, grids, overlays, box sheets | work folder `%LOCALAPPDATA%\soc-v2\work\<batchId>\` (or `--work`, `SOC_V2_WORK`) | yes, outside PMDSOC so OneDrive does not sync them |
| Box positions | `assets/calibration/<press>/<page>.json` | yes (commit these) |

The PMDSOC folder is found from `--root`, `SOC_PMDSOC_ROOT`, or
`%USERPROFILE%\*\*\PMDSOC` (e.g.
`C:\Users\<you>\Resero Global\Resero Operations AU - Data\PMDSOC`).

## Rules (never break these)

1. **Identity is the box ID.** Write only IDs the template lists for that
   press and page (`sheet`). Never invent an ID; never use OCR text, an array
   position or a value as identity. A value with no box stays out of the
   observations and is named in the report; the photo keeps it.
2. **Read the value inside the box's region.** Read each value from its tile
   on the box sheets (`cells`), which shows exactly the calibrated region of
   that ID. Check the tile's label against the field on the overlay. If the
   field is cut by the tile edge or another value shows in it, the
   calibration is wrong: fix the calibration, not the reading.
3. **Set value, not actual / monitor value.** Actual-value columns, bars and
   graphs are not boxes.
4. **Write what the screen shows.** Value exactly as shown (`0`, `0.0`,
   `0.00` are values; keep the decimals). Unit as on the screen: `add` writes
   the template unit; another unit on the screen → `--unit` (goes to review).
   Never convert units.
5. **Not sure → say so.** Glare, blur, cut off, covered: `ID?=value
   --quality glare` (uncertain) or `ID! --quality cut off` (unreadable).
   Never fill a box from a neighbour, another stage, an older reading or the
   standard. Confidence is a stated quality, never an invented number.
6. **One photo, one page.** Tell the page from the screen title, the
   highlighted tab and the fixed labels, compared with `sheet`. If you cannot
   tell: `unknown`. Another machine's screen, or a page the template does
   not have: `unknown` with a note, never the nearest page.
7. **Stage tables.** Boxes carry the *process* stage number. Physical
   position, stage number and box ID are three things: on these screens the
   highest stage is on the left and stage 1 on the right (yellow arrows /
   stage heads decide, check every photo). Read only the stages the screen
   shows; a stage box the screen does not have is left out, not 0.
8. **Press boxes vs devices.** The press's own VALVE GATE / heating pages are
   press boxes (`B1.VG…`, `T13…`). An external controller is a device photo:
   `page … DEVICE:VG|DME|HEAT|ROBOT` and only `AUX.*` IDs. Gas / Air mould
   controllers have no device IDs yet: `unknown … "device: gas"`.
9. **No ranges, no plausibility edits.** Do not change a value because it
   looks unusual; flag it uncertain with the reason.
10. **Paper-mode presses (150T, 125T)** have no HMI template: mark their
    photos `unknown` ("no HMI template: photo needed for template").
11. **Never** edit SharePoint lists, standards, job.json, photos or an
    existing `read.json` here; never commit photos, read files, work images
    or exports to git. A closed snapshot is changed only with `revise`.

## 0. Check this PC first

```
python $S doctor
```

Every line must be OK before reading: Python, Pillow, templates, PMDSOC
folder found, batches listed, photos available offline (OneDrive
"online-only" photos: right-click the folder → *Always keep on this device*),
a photo opens, a test file is written into a batch folder and removed, the
work folder is writable. `--no-write` skips the write test.

```
python $S plan [--press Batt1]   # batches, read state (v1 / v2 / closed), work folders
```

## 1–7. Read one batch

```
python $S new $B                                 # 1. machine from job.json → $R
python $S pages <press>
# for each photo: open it, compare with the sheets, decide the page
python $S page $R 01.jpg MOLD_EJECTOR            # 2. page
python $S sheet <press> MOLD_EJECTOR             #    the page as drawn, with box IDs
python $S grid $R 01.jpg                         # 3. photo with a pixel grid (work folder)
#    read the four SCREEN corners (the display's visible edge, not the bezel)
python $S align $R 01.jpg --corners TLx,TLy,TRx,TRy,BRx,BRy,BLx,BLy
#    → <photo>.screen.png: the screen straightened onto the press canvas
python $S overlay $R 01.jpg                      # 4. calibrated boxes on that screen
#    every red box must sit on its field; if not → calibrate (below)
python $S cells $R 01.jpg                        # 5. box sheets: one tile per ID
#    read every tile, in order, then write them
python $S add $R 01.jpg B1.MOLD.COUNT=5 B1.MOLD.CYCLE_TIME=900 ...
python $S coverage $R                            #    boxes of read pages not read yet
python $S validate $R                            # 6. must end with 0 errors
python $S finalize $R --by "<name>"              # 7. close the snapshot
```

- `add` stores each reading's **region on the original photo** (from the
  calibration and the corners), so a reviewer can open the exact spot.
- Read every box of the page, so a missing box is a decision, not an
  oversight. `coverage` must explain each one: empty on screen, not visible,
  or not on this screen.
- Corners wrong (the overlay is shifted everywhere): `align` again. Only
  some boxes off: the calibration is wrong for those boxes.
- A correction after `finalize`: `python $S revise $R --reason "..."` keeps
  the closed version as `read.v2.revN.json`, then `add --replace`, then
  `validate` and `finalize` again.
- `validate` warns when a photo is not aligned, the page has no calibration,
  or the calibration is still `draft`. Those readings are not located by
  region: say so in the report.

## Calibrate a page (once per press page, from a clear photo)

The calibration says where each box sits on the press's straightened screen
canvas. It is geometry from a real reference photo, never guessed.

```
python $S calib show Batt1 VALVE_GATE_1          # what is calibrated
python $S align $R 01.jpg --corners ... --size 1200x900   # first page of a press: set the canvas
python $S grid $R 01.jpg --screen                # pixel grid on the straightened screen
python $S calib set Batt1 VALVE_GATE_1 --screen 1200x900 --block 0 --rect x,y,w,h \
    [--rows e1,e2,... --cols e1,e2,...]          # row/column edges as fractions 0..1 of the rect
python $S calib set Batt1 VALVE_GATE_1 --cell B1.VG.HYD=x,y,w,h     # a box off the grid
python $S overlay $R 01.jpg                      # look: every box on its field?
python $S calib check Batt1 VALVE_GATE_1 --by "<name>" --photo-ref "<die>/<folder>/01.jpg"
```

- The grid of a block follows the template (`sheet`): rows and columns as
  drawn, `<` merges a box with the one on its left. Unequal rows or columns:
  give their edges. A box elsewhere: `--cell`.
- `calib set` makes the page `draft` again; only `check` (after you looked at
  the overlay) marks it `checked`. Commit the calibration file to the MES
  repository; never the reference photo.
- Pages of one press share one canvas size (`--screen`).

## Rescan old batches (already read by v1)

Re-read the photos with v2 and see, box by box, what v1 got wrong, without
touching what the MES already took in.

```
python $S plan --press Batt1
# per batch (Batt1 first, then Batt2, 1300T, 1600T, 850T, 320T):
python $S new $B                       # writes read.v2.json, never read.json
... steps 2–6 above ...
python $S compare $B\read.json $R > $B\rescan-report.txt
python $S finalize $R --by "<name>"
```

`compare` lists per box ID: same, DIFF (old → rescan), NEW (rescan only), OLD
(v1 only), LOOSE (v1 readings with no box). Report per press: batches,
photos, pages identified / unknown, photos aligned, pages calibrated
(checked / draft / none), boxes read / uncertain / unreadable, and every DIFF
line.

## Delivering to the MES

The MES reads `read.json` beside the photos. Replacing it is the user's
decision, batch by batch, never part of a rescan:
- MES build with v2 support (the SOC HMI redesign on): keep the old file as
  `read.v1.json`, copy `read.v2.json` to `read.json`, then set the batch's
  `PMD_SOCRead` status to `Read`; the MES intake applies it (older photos
  never overwrite newer ones; an Approved standard goes back to approval).
- Older MES build: `python $S export-v1 $R --out $B\read.json` (labels
  `Dictionary label @ID`; the ID still decides the box).

## Acceptance

A rescan is the reader again, not an acceptance test. For `PHOTO VERIFIED`
a person annotates photos independently (`tests/soc-golden/README.md` in the
MES repository) and the MES test compares the reading with that annotation.

## Keeping the dictionary in step

`assets/hmi_templates.json` is generated; never edit it by hand. After a
template change in the MES:

```
npm run soc:skill-sync
```

The MES test `tests/soc-digitizer-v2.test.ts` fails while the asset differs
from the MES layouts, and runs this skill's own test
(`tests/test_soc_v2.py`: a synthetic photo with known perspective is
straightened, matched and cut into boxes). A read.v2.json records the
dictionary fingerprint it was read with; `validate` flags another one.

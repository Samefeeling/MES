---
name: soc-sheet-digitizer-v2
description: Read press HMI photos of a SOC photo batch box by box into read.json v2 (every value bound to its permanent box ID from the MES parameter dictionary), validate it, and rescan old batches into read.v2.json with a comparison report. Replaces soc-sheet-digitizer (v1, free labels).
argument-hint: "[read <batch-dir>|rescan <photos-root> [press ...]|check]"
---

# SOC sheet digitizer v2

Replaces the v1 `soc-sheet-digitizer` skill (intake.py / layout_ids.py /
assets/hmi_layouts.json). v1 wrote free text labels ("Screen > Label =
value") and the MES had to guess the box from the words. v2 writes the box ID
of every value, so photo reading, stored data, the HMI drawn in the MES and
the lookup all use **one parameter dictionary**: `assets/hmi_templates.json`,
generated from the MES (`src/dal/soc-layouts.json`). Rules and protocol:
`docs/SOC-HMI.md` §4 in the MES repository.

Helper: `python scripts/soc_v2.py <command>` (standard library only). In the
commands below `$S` = that script, `$B` = a batch folder.

## Rules (never break these)

1. **Identity is the box ID.** Write only IDs the template lists for that
   press and page (`sheet`). Never invent an ID, never use OCR text, an array
   position or a value as identity. A value with no box: leave it out of the
   observations and say so in the report; it is not lost — the photo stays.
2. **Read the set value, not the actual / monitor value** (actual-value
   columns, bars, graphs are not boxes).
3. **Write what the screen shows.** Value exactly as shown (`0`, `0.0`,
   `0.00` are values, not blanks; keep the decimals). Unit as on the screen:
   `add` writes the template unit; if the screen shows another unit, give
   `--unit` (it goes to review). Never convert units.
4. **Not sure → say so.** Glare, blur, cut off, covered: `ID?=value
   --quality glare` (uncertain) or `ID! --quality cut off` (unreadable).
   Never fill a box from a neighbour, another stage, an older reading or the
   standard.
5. **One photo, one page.** Tell the page from the screen title, the
   highlighted tab and the fixed labels (compare with `sheet`). If you cannot
   tell: `unknown`. A photo of another machine's screen or of a template the
   press does not have: `unknown` with a note — never read it into the
   nearest page.
6. **Stage tables.** Boxes carry the *process* stage number. On these
   screens the highest stage is on the left and stage 1 on the right (yellow
   arrows / stage heads decide; check every photo). Read only the stages the
   screen shows; a stage box the screen does not have is left out, not 0.
7. **Press boxes vs devices.** The press's own VALVE GATE / heating pages are
   press boxes (`B1.VG…`, `T13…`). An external controller beside the press is
   a device photo: `page … DEVICE:VG|DME|HEAT|ROBOT` and only `AUX.*` IDs.
   Gas / Air mould controllers have no device IDs yet: `unknown … "device:
   gas"`.
8. **No ranges, no plausibility edits.** Do not change a value because it
   looks unusual; flag it uncertain with the reason instead.
9. **Presses in paper mode (150T, 125T) have no HMI template**: no boxes to
   read; mark the photos `unknown` ("no HMI template: photo needed for
   template") so they reach template maintenance.
10. **Never** edit SharePoint lists, standards or an existing `read.json`
    during a rescan, and never commit photos, read files or exports to git.

## Read one batch (new photos)

```
python $S new $B                          # read.v2.json from job.json
python $S pages <press>                   # the press's pages
# for each photo: open it, decide the page, then
python $S page $B/read.v2.json 01.jpg MOLD_EJECTOR
python $S sheet <press> MOLD_EJECTOR      # grid with box IDs, as drawn
python $S add $B/read.v2.json 01.jpg B1.MOLD.COUNT=5 B1.MOLD.CYCLE_TIME=900 ...
python $S coverage $B/read.v2.json        # boxes of the read pages not read yet
python $S validate $B/read.v2.json        # must end with 0 errors
```

Read every box of the page in grid order (block by block, row by row), so a
missing box is a decision, not an oversight. `coverage` must show each
not-read box as empty on the screen, not visible, or not on this screen.

**Delivering to the MES**: the MES reads `read.json` beside the photos
(`PMDSOC/Photos/<die>/<press>/<folder>/`).
- MES build with v2 support (this repository from the SOC HMI redesign on):
  copy `read.v2.json` to `read.json`.
- Older MES build: `python $S export-v1 $B/read.v2.json --out $B/read.json`
  (v1 labels `Dictionary label @ID`, the ID still decides the box).
The v1 skill's SharePoint transport (intake.py import / readback) is not in
this repository; until it is replaced, use the synced PMDSOC folder or the
v1 transport for moving files only — never its reading.

## Rescan old batches (already read by v1)

Goal: re-read the photos with v2 and see, box by box, what v1 got wrong —
without touching what the MES already took in.

```
python $S batches <PMDSOC Photos root>    # every batch: press, photos, read state
# a folder of HMI photos with no job.json (template photos, manual copies):
python $S new <folder> --press Batt1 --die 269 --taken 2026-12-11
# for each batch of the presses asked (default Batt1 first, then Batt2,
# 1300T, 1600T, 850T, 320T):
python $S new $B                          # writes read.v2.json, never read.json
... read as above ...
python $S validate $B/read.v2.json
python $S compare $B/read.json $B/read.v2.json > $B/rescan-report.txt
```

`compare` lists per box ID: same, DIFF (old → rescan), NEW (rescan only), OLD
(v1 only), LOOSE (v1 readings with no box). Summarise per press: batches,
photos, pages identified / unknown, boxes read / uncertain / unreadable, and
the DIFF lines. Promoting a rescan into the MES (replacing read.json, or a
new SOC revision) is the user's decision, batch by batch; the MES then shows
the change for approval like any reading.

## Golden photos (acceptance)

A rescan is not an acceptance test: it is the reader again. For
`PHOTO VERIFIED`, a person annotates photos independently
(`tests/soc-golden/README.md` in the MES repository); the reader's read.json
is then compared with that annotation by the MES test.

## Keeping the dictionary in step

`assets/hmi_templates.json` is generated; never edit it by hand. After any
template change in the MES:

```
npm run soc:dictionary -- --skill .claude/skills/soc-sheet-digitizer-v2/assets/hmi_templates.json
```

The MES test `tests/soc-digitizer-v2.test.ts` fails while the asset differs
from the MES layouts. A read.v2.json records the dictionary fingerprint it was
read with; `validate` flags a reading made against another dictionary.

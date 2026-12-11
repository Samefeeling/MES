# SOC HMI validation report — 2026-12-11

Skill: `soc-hmi-redesign` (`implement all`). Branch `cs/quirky-newton-px89nl`,
base commit `cee6016` (same tree as the audited commit on `claude/soc-module`).
Architecture and rules: [SOC-HMI.md](../SOC-HMI.md).

Status words: **IMPLEMENTED** (code written), **TESTED** (automated test runs
it and passes), **PHOTO VERIFIED** (checked against an independently
annotated real HMI photo), **NOT VERIFIED**, **BLOCKED** (needs something not
reachable from this environment).

## 1. Programme regression (synthetic readings) — TESTED

`npm run audit:soc:hmi` injects a reading with the exact parameter ID into
every fixed box (Test 1), all boxes of a page at once with distinct values
(Test 2) and the value `100` into every box at once (Test 3), runs the
production `screenModel()` and checks press, page, block, row, column, value,
key, shown exactly once, not taken by a device page, not in the review queue.
Expected positions come from the raw `layouts.json` grid, not from the
resolver (`expectedBoxes` in `src/core/soc/audit.ts`).

| Machine | Static boxes | Stage boxes | Before (cee6016) failed | After failed |
|---------|-------------:|------------:|------------------------:|-------------:|
| 1600T   | 216 | 0   | 0  | 0 |
| Batt1   | 299 | 0   | 26 | 0 |
| Batt2   | 264 | 0   | 0  | 0 |
| 550T    | 160 | 81  | 0  | 0 |
| 850T    | 160 | 81  | 0  | 0 |
| 1300T   | 422 | 33  | 1  | 0 |
| 320T    | 146 | 0   | 0  | 0 |
| **Total** | **1667** | **195** | **27** | **0** |

The 195 stage boxes had no IDs before and were not tested by the baseline.

Scenarios (audit problems B, C, D), Batt1 `B1.MOLD.COUNT`, photo = 5:

| Scenario | Before | After |
|----------|--------|-------|
| Empty standard | 5 PASS | 5 PASS |
| Old standard column `EjectorCount = 2` | 2 FAIL | 5 PASS |
| Same ID, different label (`Old > Count @B1.MOLD.COUNT = 2`) | 2 FAIL | 5 PASS |
| History carry-over (`EjectorCount = 2`) | 2 FAIL | 5 PASS |

Mutation checks: reversing the fill-stage column order gave 90 audit
failures; putting device routing before press IDs was caught by
`tests/soc-equipment-routing.test.ts` (4 failures). Both were reverted.

## 2. Commands run

| Command | Result |
|---------|--------|
| `npm run typecheck` | clean |
| `npx vitest run` | 83 files, 1340 tests passed (baseline before work: 77 files, 1246) |
| `npm run build:mes` | built (chunk-size warning only, pre-existing) |
| `npm run audit:soc:hmi` | single / page / same: 1667 static + 195 stage, 0 failed; 4 scenarios PASS |
| `npm run soc:dictionary -- --check` | exit 0 (in-repo copies agree); against the cee6016 layouts it exits 1 (33 missing, 33 extra, 2032 changed: template version and stage IDs) as expected |
| Browser (vite preview, demo backend) | Batt1/212, Batt2/280, 1300T/254 render, no page errors, no "More on this screen" / "Other"; at 700 px width the screen is scaled (zoom 0.63), not reflowed |

## 3. Real photo acceptance — NOT VERIFIED

No real HMI photo with an independent annotation was available to this
session (`SOC_GOLDEN_DIR` unset; PMDSOC photos and the `soc-sheet-digitizer`
skill are not in this environment or on GitHub). The harness is built
(`tests/soc-golden/`, `src/core/soc/golden.ts`) and refuses a PASS without an
`annotatedBy` field.

| Machine | Pages | Verified | Cells | Wrong Position | Wrong Value | Missing | Pending |
|---------|------:|---------:|------:|---------------:|------------:|--------:|--------:|
| Batt1   | 8  | 0 | 299 | – | – | – | NOT VERIFIED |
| Batt2   | 12 | 0 | 264 | – | – | – | NOT VERIFIED |
| 1300T   | 10 | 0 | 455 | – | – | – | NOT VERIFIED |
| 1600T   | 5  | 0 | 216 | – | – | – | NOT VERIFIED |
| 550T    | 7  | 0 | 241 | – | – | – | NOT VERIFIED |
| 850T    | 7  | 0 | 241 | – | – | – | NOT VERIFIED |
| 320T    | 6  | 0 | 146 | – | – | – | NOT VERIFIED |
| 150T    | 0  | – | –   | – | – | – | paper mode, no HMI template |
| 125T    | 0  | – | –   | – | – | – | paper mode, no HMI template |
| 650T    | 7  | – | –   | – | – | – | retired, history only |

## 4. Seed data (demo backend) — what moved

Old vs new placement over 3617 readings of the seed standards: 207 differ.

- 108 same box, only the key changed.
- 55 gas and 13 DME values that only the old catch-all lists showed → review
  queue (*device value with no box*).
- 12 readings two boxes could take → review queue (*ambiguous*).
- 10 values formerly under Other → now in their box.
- 7 Batt2 "Dme Setting" heat values → DME page; 2 1300T DME DSA → 1300T
  Heating page.

Batt1 die 212 review queue (22): paper-form labels with no HMI box (`1P1`,
`INJ TIME`, `FILL TL/TH`, `PC monitor`, `Core > POS / TIME / POSTURA+`,
`NOZZLE DME / M/C`, …), `StartSlow_SPD` column, 4 Air mould values that are
Excel-mangled dates in the source (`8/01/1900`, `May-20`, `Oct-17`,
`Mar-65`), ambiguous `Clamp > TR6 CNT` (B1.MOLD.TR6_CNT or B1.MOLD.SAVING),
conflict `B1.CORE.POS_TIME` 1 vs 20 ("row below").

Other open items: 1300T `Core 1/2 Shake count` (two boxes each), 850T
`Injection > Speed seg n mode` / `Pres. Change seg n mode` (no box; the old
code did not place them either), Batt2 die 280 ejector retract conflicts
(EjecBwd_SPD 35 vs stage-2 label 30, EjecBwd_PRES 50 vs 40).

## 5. Migration dry run (seed) — no data written

`npm run soc:migrate-dryrun` over the seed standards: 1300T 2 standards / 1
merged / 0 conflicts / 9 review; 1600T 2/1/0/16; 850T 1/5/0/7; Batt1
1/2/1/17; Batt2 1/4/2/0. No SharePoint data was read or changed.

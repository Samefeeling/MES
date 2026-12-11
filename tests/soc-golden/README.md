# SOC real-photo acceptance (golden set)

Independent acceptance of the HMI replica (skill `soc-hmi-redesign` §18).
**Program regression passing is not photo acceptance**; this folder is the second one.

## What goes where

| Folder | Content | In git? |
|---|---|---|
| `expected/` | the annotation *schema example* only (`_example.json`) | yes |
| `$SOC_GOLDEN_DIR/expected/*.json` | one file per real photo: a person's box-by-box annotation | **no** (production settings) |
| `$SOC_GOLDEN_DIR/fixtures/<name>.read.json` | the reader's `read.json` (v1 or v2) for the same photo | **no** |
| `$SOC_GOLDEN_DIR/fixtures/<name>.jpg` | the photo itself (for the person checking) | **no** |
| `$SOC_GOLDEN_DIR/reports/` | written by the run | **no** |

`SOC_GOLDEN_DIR` is a protected local folder (e.g. the office PC's
`PMDSOC/Golden`). `fixtures/`, `rendered/` and `reports/` here are git-ignored.

## Annotating a photo (the expected side)

1. Open the photo full size. For **each box on the screen**, write one entry:
   box ID (from `src/dal/soc-layouts.json` → `params`, or the SOC page's cell
   tooltip), block index, row, column (template coordinates), the value exactly
   as on the screen (`.20` stays `.20`), the unit the screen shows, and the
   state (`read`, `off` for a greyed box).
2. Fill `annotatedBy` and `annotatedAt`. An annotation without a person is not
   counted.
3. Never copy values from the MES or from `read.json`: the point is an
   independent check.

## Running

    SOC_GOLDEN_DIR=/path/to/golden npx vitest run tests/soc-golden.test.ts

Prints the per-machine table (Machine | Pages | Verified | Cells | Wrong
Position | Wrong Value | Missing | Pending) and writes
`$SOC_GOLDEN_DIR/reports/golden-<date>.json`. Without annotated photos every
machine is reported **NOT VERIFIED** — never PASS.

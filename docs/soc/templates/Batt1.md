# Batt1 HMI template v1 — box worksheet

Generated from `src/dal/soc-layouts.json` (`npm run soc:template-sheet -- Batt1`). Do not edit by hand.

- Model: Battenfeld (Toshiba-type HMI after system update); effective 2026-12-11
- Status: drawn from HMI photos die 269 (2026-12-11, after the system update); not checked against an independently labelled photo
- Verified against an annotated photo: **NO — NOT VERIFIED**
- Screen resolution: not measured

For each page: photograph the screen, then tick every box whose position (block, row, column), label and unit match the photo. A box on the photo that is missing here, or a box here that the photo does not have, is a template change (new version), not a data fix.

## Page 1: MOLD EJECTOR — [Mold & Ejector] (42 boxes)

| ✓ | Box ID | Block | Row | Col | Label | Unit | Stored as (legacy) |
|---|---|---|---|---|---|---|---|
| ☐ | `B1.MOLD.EJECTOR` | 0 Ejector | 0 | 1 | Mold & Ejector > Ejector | (head) |  |
| ☐ | `B1.MOLD.HOLD` | 0 Ejector | 0 | 3 | Mold & Ejector > Hold | s |  |
| ☐ | `B1.MOLD.ADV_DLY` | 0 Ejector | 1 | 1 | Mold & Ejector > ADV.DLY | s |  |
| ☐ | `B1.MOLD.COUNT` | 0 Ejector | 2 | 1 | Mold & Ejector > Count | (head) | EjectorCount |
| ☐ | `B1.MOLD.EJE_B_POS` | 0 Ejector | 2 | 3 | Mold & Ejector > Eje.B Pos | mm |  |
| ☐ | `B1.MOLD.TREH` | 0 Ejector | 3 | 1 | Mold & Ejector > TREH | s |  |
| ☐ | `B1.MOLD.PEF` | 0 Ejector | 5 | 0 | Mold & Ejector > PEF | % | Ejec1FWD_PRES |
| ☐ | `B1.MOLD.VF1` | 0 Ejector | 5 | 1 | Mold & Ejector > VF1 | % | Ejec1FWD_SPD |
| ☐ | `B1.MOLD.VF2` | 0 Ejector | 5 | 2 | Mold & Ejector > VF2 | % | Ejec2FWD_SPD |
| ☐ | `B1.MOLD.VF3` | 0 Ejector | 5 | 3 | Mold & Ejector > VF3 | % |  |
| ☐ | `B1.MOLD.LS31A` | 0 Ejector | 7 | 0 | Mold & Ejector > LS31A | mm | Ejec1FWD_POS |
| ☐ | `B1.MOLD.LS31B` | 0 Ejector | 7 | 1 | Mold & Ejector > LS31B | mm | Ejec2FWD_POS |
| ☐ | `B1.MOLD.LS31` | 0 Ejector | 7 | 2 | Mold & Ejector > LS31 | mm |  |
| ☐ | `B1.MOLD.PER` | 0 Ejector | 9 | 0 | Mold & Ejector > PER | % | EjecBwd_PRES |
| ☐ | `B1.MOLD.VR1` | 0 Ejector | 9 | 1 | Mold & Ejector > VR1 | % | EjecBwd_SPD |
| ☐ | `B1.MOLD.VR2` | 0 Ejector | 9 | 2 | Mold & Ejector > VR2 | % |  |
| ☐ | `B1.MOLD.LS32A` | 0 Ejector | 11 | 0 | Mold & Ejector > LS32A | mm | EjecBwd_POS |
| ☐ | `B1.MOLD.LS32` | 0 Ejector | 11 | 1 | Mold & Ejector > LS32 | mm |  |
| ☐ | `B1.MOLD.CYCLE_TIME` | 1 Mold | 0 | 1 | Mold & Ejector > Cycle Time | s |  |
| ☐ | `B1.MOLD.TR6_CNT` | 1 Mold | 0 | 3 | Mold & Ejector > TR6 CNT | (head) |  |
| ☐ | `B1.MOLD.SAVING` | 1 Mold | 0 | 5 | Mold & Ejector > Saving | s |  |
| ☐ | `B1.MOLD.VC1` | 1 Mold | 2 | 0 | Mold & Ejector > VC1 | % | ClsHiSpd1_SPD |
| ☐ | `B1.MOLD.VC2` | 1 Mold | 2 | 1 | Mold & Ejector > VC2 | % | ClsHiSpd2_SPD |
| ☐ | `B1.MOLD.PCL` | 1 Mold | 2 | 2 | Mold & Ejector > PCL | kgf | MoldProt_PRES |
| ☐ | `B1.MOLD.PCH` | 1 Mold | 2 | 3 | Mold & Ejector > PCH | kgf | ClsHiPres_PRES |
| ☐ | `B1.MOLD.LS2B` | 1 Mold | 4 | 0 | Mold & Ejector > LS2B | mm | ClsHiSpd1_ENDPOS |
| ☐ | `B1.MOLD.LS2A` | 1 Mold | 4 | 1 | Mold & Ejector > LS2A | mm | ClsHiSpd2_ENDPOS |
| ☐ | `B1.MOLD.LS2` | 1 Mold | 4 | 2 | Mold & Ejector > LS2 | mm | MoldProt_ENDPOS |
| ☐ | `B1.MOLD.PCL_TIME` | 1 Mold | 4 | 3 | Mold & Ejector > PCL time | s |  |
| ☐ | `B1.MOLD.VO3` | 1 Mold | 6 | 0 | Mold & Ejector > VO3 | % | EndSlow_SPD |
| ☐ | `B1.MOLD.VO2` | 1 Mold | 6 | 1 | Mold & Ejector > VO2 | % | HiSpd3rd_SPD |
| ☐ | `B1.MOLD.VO1` | 1 Mold | 6 | 2 | Mold & Ejector > VO1 | % | HiSpd2nd_SPD |
| ☐ | `B1.MOLD.POH` | 1 Mold | 6 | 3 | Mold & Ejector > POH | kgf | StartSlow_PRES |
| ☐ | `B1.MOLD.LS3` | 1 Mold | 8 | 0 | Mold & Ejector > LS3 | mm | EndSlow_ENDPOS |
| ☐ | `B1.MOLD.LS3B` | 1 Mold | 8 | 1 | Mold & Ejector > LS3B | mm | HiSpd3rd_ENDPOS |
| ☐ | `B1.MOLD.LS3A` | 1 Mold | 8 | 2 | Mold & Ejector > LS3A | mm | HiSpd2nd_ENDPOS |
| ☐ | `B1.MOLD.LS3M` | 1 Mold | 8 | 3 | Mold & Ejector > LS3M | mm | StartSlow_ENDPOS |
| ☐ | `B1.MOLD.INT_TIME_LS3B` | 1 Mold | 9 | 1 | Mold & Ejector > Int.Time LS3B | s |  |
| ☐ | `B1.MOLD.CLAMP_FORCE_LS3M` | 1 Mold | 9 | 3 | Mold & Ejector > Clamp force LS3M | (head) | ClampForce |
| ☐ | `B1.MOLD.PCR_LS3B` | 1 Mold | 10 | 1 | Mold & Ejector > PCR LS3B | (head) |  |
| ☐ | `B1.MOLD.PCR_TIME_LS3M` | 1 Mold | 10 | 3 | Mold & Ejector > PCR time LS3M | s |  |
| ☐ | `B1.MOLD.PCH_T_H` | 1 Mold | 10 | 5 | Mold & Ejector > PCH T:H | (head) |  |

## Page 2: CORE — Core Puller (67 boxes)

| ✓ | Box ID | Block | Row | Col | Label | Unit | Stored as (legacy) |
|---|---|---|---|---|---|---|---|
| ☐ | `B1.CORE.1_IN_SEL` | 0 Core Puller | 1 | 1 | Core Puller > 1 In Sel | (head) |  |
| ☐ | `B1.CORE.1_IN_MODE` | 0 Core Puller | 1 | 2 | Core Puller > 1 In Mode | (head) |  |
| ☐ | `B1.CORE.1_IN_DELAY` | 0 Core Puller | 1 | 3 | Core Puller > 1 In Delay | s |  |
| ☐ | `B1.CORE.1_IN_TIMER` | 0 Core Puller | 1 | 4 | Core Puller > 1 In Timer | s | Core1_In_TIME |
| ☐ | `B1.CORE.1_IN_SPD` | 0 Core Puller | 1 | 5 | Core Puller > 1 In Spd. | % | Core1_In_SPD |
| ☐ | `B1.CORE.1_IN_PRE` | 0 Core Puller | 1 | 6 | Core Puller > 1 In Pre. | k | Core1_In_PRES |
| ☐ | `B1.CORE.1_IN_ADV_HOLD` | 0 Core Puller | 1 | 7 | Core Puller > 1 In ADV.HOLD | (head) |  |
| ☐ | `B1.CORE.1_OUT_SEL` | 0 Core Puller | 2 | 1 | Core Puller > 1 Out Sel | (head) |  |
| ☐ | `B1.CORE.1_OUT_MODE` | 0 Core Puller | 2 | 2 | Core Puller > 1 Out Mode | (head) |  |
| ☐ | `B1.CORE.1_OUT_DELAY` | 0 Core Puller | 2 | 3 | Core Puller > 1 Out Delay | s |  |
| ☐ | `B1.CORE.1_OUT_TIMER` | 0 Core Puller | 2 | 4 | Core Puller > 1 Out Timer | s | Core1_Out_TIME |
| ☐ | `B1.CORE.1_OUT_SPD` | 0 Core Puller | 2 | 5 | Core Puller > 1 Out Spd. | % | Core1_Out_SPD |
| ☐ | `B1.CORE.1_OUT_PRE` | 0 Core Puller | 2 | 6 | Core Puller > 1 Out Pre. | k | Core1_Out_PRES |
| ☐ | `B1.CORE.1_OUT_ADV_HOLD` | 0 Core Puller | 2 | 7 | Core Puller > 1 Out ADV.HOLD | (head) |  |
| ☐ | `B1.CORE.2_IN_SEL` | 0 Core Puller | 3 | 1 | Core Puller > 2 In Sel | (head) |  |
| ☐ | `B1.CORE.2_IN_MODE` | 0 Core Puller | 3 | 2 | Core Puller > 2 In Mode | (head) |  |
| ☐ | `B1.CORE.2_IN_DELAY` | 0 Core Puller | 3 | 3 | Core Puller > 2 In Delay | s |  |
| ☐ | `B1.CORE.2_IN_TIMER` | 0 Core Puller | 3 | 4 | Core Puller > 2 In Timer | s | Core2_In_TIME |
| ☐ | `B1.CORE.2_IN_SPD` | 0 Core Puller | 3 | 5 | Core Puller > 2 In Spd. | % | Core2_In_SPD |
| ☐ | `B1.CORE.2_IN_PRE` | 0 Core Puller | 3 | 6 | Core Puller > 2 In Pre. | k | Core2_In_PRES |
| ☐ | `B1.CORE.2_IN_ADV_HOLD` | 0 Core Puller | 3 | 7 | Core Puller > 2 In ADV.HOLD | (head) |  |
| ☐ | `B1.CORE.2_OUT_SEL` | 0 Core Puller | 4 | 1 | Core Puller > 2 Out Sel | (head) |  |
| ☐ | `B1.CORE.2_OUT_MODE` | 0 Core Puller | 4 | 2 | Core Puller > 2 Out Mode | (head) |  |
| ☐ | `B1.CORE.2_OUT_DELAY` | 0 Core Puller | 4 | 3 | Core Puller > 2 Out Delay | s |  |
| ☐ | `B1.CORE.2_OUT_TIMER` | 0 Core Puller | 4 | 4 | Core Puller > 2 Out Timer | s | Core2_Out_TIME |
| ☐ | `B1.CORE.2_OUT_SPD` | 0 Core Puller | 4 | 5 | Core Puller > 2 Out Spd. | % | Core2_Out_SPD |
| ☐ | `B1.CORE.2_OUT_PRE` | 0 Core Puller | 4 | 6 | Core Puller > 2 Out Pre. | k | Core2_Out_PRES |
| ☐ | `B1.CORE.2_OUT_ADV_HOLD` | 0 Core Puller | 4 | 7 | Core Puller > 2 Out ADV.HOLD | (head) |  |
| ☐ | `B1.CORE.3_IN_SEL` | 0 Core Puller | 5 | 1 | Core Puller > 3 In Sel | (head) |  |
| ☐ | `B1.CORE.3_IN_MODE` | 0 Core Puller | 5 | 2 | Core Puller > 3 In Mode | (head) |  |
| ☐ | `B1.CORE.3_IN_DELAY` | 0 Core Puller | 5 | 3 | Core Puller > 3 In Delay | s |  |
| ☐ | `B1.CORE.3_IN_TIMER` | 0 Core Puller | 5 | 4 | Core Puller > 3 In Timer | s |  |
| ☐ | `B1.CORE.3_IN_SPD` | 0 Core Puller | 5 | 5 | Core Puller > 3 In Spd. | % |  |
| ☐ | `B1.CORE.3_IN_PRE` | 0 Core Puller | 5 | 6 | Core Puller > 3 In Pre. | k |  |
| ☐ | `B1.CORE.3_IN_ADV_HOLD` | 0 Core Puller | 5 | 7 | Core Puller > 3 In ADV.HOLD | (head) |  |
| ☐ | `B1.CORE.3_OUT_SEL` | 0 Core Puller | 6 | 1 | Core Puller > 3 Out Sel | (head) |  |
| ☐ | `B1.CORE.3_OUT_MODE` | 0 Core Puller | 6 | 2 | Core Puller > 3 Out Mode | (head) |  |
| ☐ | `B1.CORE.3_OUT_DELAY` | 0 Core Puller | 6 | 3 | Core Puller > 3 Out Delay | s |  |
| ☐ | `B1.CORE.3_OUT_TIMER` | 0 Core Puller | 6 | 4 | Core Puller > 3 Out Timer | s |  |
| ☐ | `B1.CORE.3_OUT_SPD` | 0 Core Puller | 6 | 5 | Core Puller > 3 Out Spd. | % |  |
| ☐ | `B1.CORE.3_OUT_PRE` | 0 Core Puller | 6 | 6 | Core Puller > 3 Out Pre. | k |  |
| ☐ | `B1.CORE.3_OUT_ADV_HOLD` | 0 Core Puller | 6 | 7 | Core Puller > 3 Out ADV.HOLD | (head) |  |
| ☐ | `B1.CORE.4_IN_SEL` | 0 Core Puller | 7 | 1 | Core Puller > 4 In Sel | (head) |  |
| ☐ | `B1.CORE.4_IN_MODE` | 0 Core Puller | 7 | 2 | Core Puller > 4 In Mode | (head) |  |
| ☐ | `B1.CORE.4_IN_DELAY` | 0 Core Puller | 7 | 3 | Core Puller > 4 In Delay | s |  |
| ☐ | `B1.CORE.4_IN_TIMER` | 0 Core Puller | 7 | 4 | Core Puller > 4 In Timer | s |  |
| ☐ | `B1.CORE.4_IN_SPD` | 0 Core Puller | 7 | 5 | Core Puller > 4 In Spd. | % |  |
| ☐ | `B1.CORE.4_IN_PRE` | 0 Core Puller | 7 | 6 | Core Puller > 4 In Pre. | k |  |
| ☐ | `B1.CORE.4_IN_ADV_HOLD` | 0 Core Puller | 7 | 7 | Core Puller > 4 In ADV.HOLD | (head) |  |
| ☐ | `B1.CORE.4_OUT_SEL` | 0 Core Puller | 8 | 1 | Core Puller > 4 Out Sel | (head) |  |
| ☐ | `B1.CORE.4_OUT_MODE` | 0 Core Puller | 8 | 2 | Core Puller > 4 Out Mode | (head) |  |
| ☐ | `B1.CORE.4_OUT_DELAY` | 0 Core Puller | 8 | 3 | Core Puller > 4 Out Delay | s |  |
| ☐ | `B1.CORE.4_OUT_TIMER` | 0 Core Puller | 8 | 4 | Core Puller > 4 Out Timer | s |  |
| ☐ | `B1.CORE.4_OUT_SPD` | 0 Core Puller | 8 | 5 | Core Puller > 4 Out Spd. | % |  |
| ☐ | `B1.CORE.4_OUT_PRE` | 0 Core Puller | 8 | 6 | Core Puller > 4 Out Pre. | k |  |
| ☐ | `B1.CORE.4_OUT_ADV_HOLD` | 0 Core Puller | 8 | 7 | Core Puller > 4 Out ADV.HOLD | (head) |  |
| ☐ | `B1.CORE.NEW_O_F` | 1 O/F · Sequence | 0 | 1 | Core Puller > New O/F | (head) |  |
| ☐ | `B1.CORE.MOLD` | 1 O/F · Sequence | 0 | 3 | Core Puller > Mold | (head) |  |
| ☐ | `B1.CORE.OVERFLOW` | 1 O/F · Sequence | 1 | 1 | Core Puller > Overflow | (head) |  |
| ☐ | `B1.CORE.POS_TIME` | 1 O/F · Sequence | 1 | 3 | Core Puller > Pos/Time | (head) |  |
| ☐ | `B1.CORE.POSITION` | 1 O/F · Sequence | 1 | 5 | Core Puller > Position | mm |  |
| ☐ | `B1.CORE.DELAY_IO` | 1 O/F · Sequence | 2 | 1 | Core Puller > Delay IO | s |  |
| ☐ | `B1.CORE.ACTIVE_IO` | 1 O/F · Sequence | 2 | 3 | Core Puller > Active IO | s |  |
| ☐ | `B1.CORE.AIR_CORE` | 1 O/F · Sequence | 2 | 5 | Core Puller > Air Core | (head) |  |
| ☐ | `B1.CORE.SQUENCE` | 1 O/F · Sequence | 3 | 1 | Core Puller > Squence | (head) |  |
| ☐ | `B1.CORE.IN` | 1 O/F · Sequence | 3 | 3 | Core Puller > In | mm |  |
| ☐ | `B1.CORE.OUT` | 1 O/F · Sequence | 3 | 5 | Core Puller > Out | mm |  |

## Page 3: AIR BLOW S EJECT — Air Blow/Screw Ejector (18 boxes)

| ✓ | Box ID | Block | Row | Col | Label | Unit | Stored as (legacy) |
|---|---|---|---|---|---|---|---|
| ☐ | `B1.AIR.AIR_1_SEL` | 0 Air Blow | 1 | 1 | Air Blow/Screw Ejector > Air-1 Sel. | (head) |  |
| ☐ | `B1.AIR.AIR_1_POSITION` | 0 Air Blow | 1 | 2 | Air Blow/Screw Ejector > Air-1 Position | mm |  |
| ☐ | `B1.AIR.AIR_1_TIMER` | 0 Air Blow | 1 | 3 | Air Blow/Screw Ejector > Air-1 Timer | s |  |
| ☐ | `B1.AIR.AIR_BLOW_DELAY_TIMER` | 0 Air Blow | 2 | 3 | Air Blow/Screw Ejector > Air Blow Delay Timer | s |  |
| ☐ | `B1.AIR.AIR_2_SEL` | 0 Air Blow | 3 | 1 | Air Blow/Screw Ejector > Air-2 Sel. | (head) |  |
| ☐ | `B1.AIR.AIR_2_POSITION` | 0 Air Blow | 3 | 2 | Air Blow/Screw Ejector > Air-2 Position | mm |  |
| ☐ | `B1.AIR.AIR_2_TIMER` | 0 Air Blow | 3 | 3 | Air Blow/Screw Ejector > Air-2 Timer | s |  |
| ☐ | `B1.AIR.AIR_BLOW_DELAY_TIMER_2` | 0 Air Blow | 4 | 3 | Air Blow/Screw Ejector > Air Blow Delay Timer | s |  |
| ☐ | `B1.AIR.SCREW_TIME` | 1 Screw Ejector | 0 | 1 | Air Blow/Screw Ejector > Screw Time | s |  |
| ☐ | `B1.AIR.UNSCREW_DELAY_TIME` | 1 Screw Ejector | 1 | 1 | Air Blow/Screw Ejector > Unscrew Delay Time | s |  |
| ☐ | `B1.AIR.UNSCREW_TIME` | 1 Screw Ejector | 2 | 1 | Air Blow/Screw Ejector > Unscrew Time | s |  |
| ☐ | `B1.AIR.MOLD_STOP` | 1 Screw Ejector | 3 | 1 | Air Blow/Screw Ejector > Mold Stop | (head) |  |
| ☐ | `B1.AIR.ROTATION_POS` | 1 Screw Ejector | 4 | 1 | Air Blow/Screw Ejector > Rotation Pos. | mm |  |
| ☐ | `B1.AIR.MAN_LUB` | 2 Grease | 0 | 1 | Air Blow/Screw Ejector > Man Lub. | (head) |  |
| ☐ | `B1.AIR.SHOTS_MOLD` | 2 Grease | 2 | 1 | Air Blow/Screw Ejector > Shots Mold | (head) |  |
| ☐ | `B1.AIR.SHOTS_INJECT` | 2 Grease | 2 | 2 | Air Blow/Screw Ejector > Shots Inject | (head) |  |
| ☐ | `B1.AIR.TIME_MOLD` | 2 Grease | 3 | 1 | Air Blow/Screw Ejector > Time Mold | s |  |
| ☐ | `B1.AIR.TIME_INJECT` | 2 Grease | 3 | 2 | Air Blow/Screw Ejector > Time Inject | s |  |

## Page 4: CHARGE INJECTION — Injection & Charge (49 boxes)

| ✓ | Box ID | Block | Row | Col | Label | Unit | Stored as (legacy) |
|---|---|---|---|---|---|---|---|
| ☐ | `B1.INJ.HOLD_PH1TIME` | 0 Hold | 1 | 0 | Injection & Charge > Hold PH1Time | s | Hold1_TIME |
| ☐ | `B1.INJ.PH1` | 0 Hold | 1 | 1 | Injection & Charge > PH1 | kgf | Hold1_PRES |
| ☐ | `B1.INJ.HOLD_PH1TIME_2` | 0 Hold | 2 | 0 | Injection & Charge > Hold PH1Time | s |  |
| ☐ | `B1.INJ.HOLD_PH2TIME` | 0 Hold | 4 | 0 | Injection & Charge > Hold PH2Time | s | Hold2_TIME |
| ☐ | `B1.INJ.PH2` | 0 Hold | 4 | 1 | Injection & Charge > PH2 | kgf | Hold2_PRES |
| ☐ | `B1.INJ.HOLD_PH2TIME_2` | 0 Hold | 5 | 0 | Injection & Charge > Hold PH2Time | s |  |
| ☐ | `B1.INJ.PH3` | 0 Hold | 7 | 1 | Injection & Charge > PH3 | kgf | Hold3_PRES |
| ☐ | `B1.INJ.VH` | 0 Hold | 9 | 0 | Injection & Charge > VH | % | Hold1_SPD |
| ☐ | `B1.INJ.PRE_4` | 1 Injection | 1 | 1 | Injection & Charge > Pre. 4 | kgf | Inj4_PRES |
| ☐ | `B1.INJ.PRE_3` | 1 Injection | 1 | 2 | Injection & Charge > Pre. 3 | kgf | Inj3_PRES |
| ☐ | `B1.INJ.PRE_2` | 1 Injection | 1 | 3 | Injection & Charge > Pre. 2 | kgf | Inj2_PRES |
| ☐ | `B1.INJ.PRE_PRE_1` | 1 Injection | 1 | 4 | Injection & Charge > Pre. Pre.1 | kgf | Inj1_PRES |
| ☐ | `B1.INJ.IV_4` | 1 Injection | 3 | 1 | Injection & Charge > IV 4 | % | Inj4_SPD |
| ☐ | `B1.INJ.IV_3` | 1 Injection | 3 | 2 | Injection & Charge > IV 3 | % | Inj3_SPD |
| ☐ | `B1.INJ.IV_2` | 1 Injection | 3 | 3 | Injection & Charge > IV 2 | % | Inj2_SPD |
| ☐ | `B1.INJ.IV_IV_1` | 1 Injection | 3 | 4 | Injection & Charge > IV IV 1 | mm/s | Inj1_SPD |
| ☐ | `B1.INJ.LS4` | 1 Injection | 5 | 1 | Injection & Charge > LS4 | mm | Inj4_ENDPOS |
| ☐ | `B1.INJ.LS4C` | 1 Injection | 5 | 2 | Injection & Charge > LS4C | mm | Inj3_ENDPOS |
| ☐ | `B1.INJ.LS4B` | 1 Injection | 5 | 3 | Injection & Charge > LS4B | mm | Inj2_ENDPOS |
| ☐ | `B1.INJ.LS4A` | 1 Injection | 5 | 4 | Injection & Charge > LS4A | mm | Inj1_ENDPOS |
| ☐ | `B1.INJ.CLOSE_LOOP` | 2 PC Monitor | 0 | 1 | Injection & Charge > Close Loop | (head) |  |
| ☐ | `B1.INJ.PC_MONITOR` | 2 PC Monitor | 1 | 1 | Injection & Charge > PC Monitor | (head) |  |
| ☐ | `B1.INJ.COOLING` | 2 PC Monitor | 3 | 1 | Injection & Charge > Cooling | s | Cooling |
| ☐ | `B1.INJ.CHG_DLY` | 2 PC Monitor | 5 | 1 | Injection & Charge > CHG Dly | s |  |
| ☐ | `B1.INJ.TRANSFER_POSITION` | 3 Transfer | 0 | 1 | Injection & Charge > Transfer Position | (head) |  |
| ☐ | `B1.INJ.TRANSFER_POSITION_2` | 3 Transfer | 0 | 2 | Injection & Charge > Transfer Position | (head) |  |
| ☐ | `B1.INJ.PRE_0` | 3 Transfer | 1 | 1 | Injection & Charge > Pre. 0 | kgf |  |
| ☐ | `B1.INJ.POS_2` | 3 Transfer | 2 | 1 | Injection & Charge > Pos. 2 | mm | VP_Pos |
| ☐ | `B1.INJ.FILL_3` | 3 Transfer | 3 | 1 | Injection & Charge > Fill 3 | s |  |
| ☐ | `B1.INJ.MODE` | 4 Charge | 0 | 1 | Injection & Charge > Mode | (head) |  |
| ☐ | `B1.INJ.VSB1` | 4 Charge | 2 | 0 | Injection & Charge > VSB1 | % |  |
| ☐ | `B1.INJ.RPM1` | 4 Charge | 2 | 1 | Injection & Charge > RPM1 | (head) | Charge1_SPD |
| ☐ | `B1.INJ.RPM2` | 4 Charge | 2 | 2 | Injection & Charge > RPM2 | (head) | Charge2_SPD |
| ☐ | `B1.INJ.RPM3` | 4 Charge | 2 | 3 | Injection & Charge > RPM3 | (head) | Charge3_SPD |
| ☐ | `B1.INJ.VSB2` | 4 Charge | 2 | 4 | Injection & Charge > VSB2 | % |  |
| ☐ | `B1.INJ.B_PR_RPM1` | 4 Charge | 3 | 1 | Injection & Charge > B/PR RPM1 | (head) | BackPres1 |
| ☐ | `B1.INJ.B_PR_RPM2` | 4 Charge | 3 | 2 | Injection & Charge > B/PR RPM2 | (head) | BackPres2 |
| ☐ | `B1.INJ.B_PR_RPM3` | 4 Charge | 3 | 3 | Injection & Charge > B/PR RPM3 | (head) | BackPres3 |
| ☐ | `B1.INJ.L10A` | 4 Charge | 5 | 0 | Injection & Charge > L10A | mm |  |
| ☐ | `B1.INJ.LS5B` | 4 Charge | 5 | 1 | Injection & Charge > LS5B | mm | Charge1_EndPos |
| ☐ | `B1.INJ.LS5A` | 4 Charge | 5 | 2 | Injection & Charge > LS5A | mm | Charge2_EndPos |
| ☐ | `B1.INJ.LS5` | 4 Charge | 5 | 3 | Injection & Charge > LS5 | mm | Charge3_EndPos |
| ☐ | `B1.INJ.L10B` | 4 Charge | 5 | 4 | Injection & Charge > L10B | mm | Suckback |
| ☐ | `B1.INJ.CUSH_LOW` | 5 PC Monitor  | 0 | 1 | Injection & Charge > CUSH_LOW | mm |  |
| ☐ | `B1.INJ.CUSH_HI` | 5 PC Monitor  | 1 | 1 | Injection & Charge > CUSH_HI | mm |  |
| ☐ | `B1.INJ.CHARGE` | 5 PC Monitor  | 2 | 1 | Injection & Charge > Charge | s |  |
| ☐ | `B1.INJ.INTR_SPD` | 5 PC Monitor  | 3 | 1 | Injection & Charge > Intr.Spd | (head) |  |
| ☐ | `B1.INJ.TIME` | 5 PC Monitor  | 4 | 1 | Injection & Charge > Time | (head) |  |
| ☐ | `B1.INJ.SPD` | 5 PC Monitor  | 5 | 1 | Injection & Charge > Spd. | (head) |  |

## Page 5: VALVE GATE 1 — VALVE GATE1 (26 boxes)

| ✓ | Box ID | Block | Row | Col | Label | Unit | Stored as (legacy) |
|---|---|---|---|---|---|---|---|
| ☐ | `B1.VG.VALVE_GATE` | 0 Valve Gate | 0 | 1 | VALVE GATE1 > VALVE GATE | (head) |  |
| ☐ | `B1.VG.HYD` | 0 Valve Gate | 0 | 3 | VALVE GATE1 > HYD. | (head) |  |
| ☐ | `B1.VG.VG01` | 0 Valve Gate | 2 | 1 | VALVE GATE1 > VG01 | (head) |  |
| ☐ | `B1.VG.VG01_DLY_TIME` | 0 Valve Gate | 2 | 2 | VALVE GATE1 > VG01 DLY TIME | s |  |
| ☐ | `B1.VG.VG01_ACT_TIME` | 0 Valve Gate | 2 | 3 | VALVE GATE1 > VG01 ACT TIME | s |  |
| ☐ | `B1.VG.VG02` | 0 Valve Gate | 3 | 1 | VALVE GATE1 > VG02 | (head) |  |
| ☐ | `B1.VG.VG02_DLY_TIME` | 0 Valve Gate | 3 | 2 | VALVE GATE1 > VG02 DLY TIME | s |  |
| ☐ | `B1.VG.VG02_ACT_TIME` | 0 Valve Gate | 3 | 3 | VALVE GATE1 > VG02 ACT TIME | s |  |
| ☐ | `B1.VG.VG03` | 0 Valve Gate | 4 | 1 | VALVE GATE1 > VG03 | (head) |  |
| ☐ | `B1.VG.VG03_DLY_TIME` | 0 Valve Gate | 4 | 2 | VALVE GATE1 > VG03 DLY TIME | s |  |
| ☐ | `B1.VG.VG03_ACT_TIME` | 0 Valve Gate | 4 | 3 | VALVE GATE1 > VG03 ACT TIME | s |  |
| ☐ | `B1.VG.VG04` | 0 Valve Gate | 5 | 1 | VALVE GATE1 > VG04 | (head) |  |
| ☐ | `B1.VG.VG04_DLY_TIME` | 0 Valve Gate | 5 | 2 | VALVE GATE1 > VG04 DLY TIME | s |  |
| ☐ | `B1.VG.VG04_ACT_TIME` | 0 Valve Gate | 5 | 3 | VALVE GATE1 > VG04 ACT TIME | s |  |
| ☐ | `B1.VG.VG05` | 0 Valve Gate | 6 | 1 | VALVE GATE1 > VG05 | (head) |  |
| ☐ | `B1.VG.VG05_DLY_TIME` | 0 Valve Gate | 6 | 2 | VALVE GATE1 > VG05 DLY TIME | s |  |
| ☐ | `B1.VG.VG05_ACT_TIME` | 0 Valve Gate | 6 | 3 | VALVE GATE1 > VG05 ACT TIME | s |  |
| ☐ | `B1.VG.VG06` | 0 Valve Gate | 7 | 1 | VALVE GATE1 > VG06 | (head) |  |
| ☐ | `B1.VG.VG06_DLY_TIME` | 0 Valve Gate | 7 | 2 | VALVE GATE1 > VG06 DLY TIME | s |  |
| ☐ | `B1.VG.VG06_ACT_TIME` | 0 Valve Gate | 7 | 3 | VALVE GATE1 > VG06 ACT TIME | s |  |
| ☐ | `B1.VG.VG07` | 0 Valve Gate | 8 | 1 | VALVE GATE1 > VG07 | (head) |  |
| ☐ | `B1.VG.VG07_DLY_TIME` | 0 Valve Gate | 8 | 2 | VALVE GATE1 > VG07 DLY TIME | s |  |
| ☐ | `B1.VG.VG07_ACT_TIME` | 0 Valve Gate | 8 | 3 | VALVE GATE1 > VG07 ACT TIME | s |  |
| ☐ | `B1.VG.VG08` | 0 Valve Gate | 9 | 1 | VALVE GATE1 > VG08 | (head) |  |
| ☐ | `B1.VG.VG08_DLY_TIME` | 0 Valve Gate | 9 | 2 | VALVE GATE1 > VG08 DLY TIME | s |  |
| ☐ | `B1.VG.VG08_ACT_TIME` | 0 Valve Gate | 9 | 3 | VALVE GATE1 > VG08 ACT TIME | s |  |

## Page 6: TEMP MONITOR — Temperature (49 boxes)

| ✓ | Box ID | Block | Row | Col | Label | Unit | Stored as (legacy) |
|---|---|---|---|---|---|---|---|
| ☐ | `B1.TEMP.HE_SETVALUE` | 0 Temperature | 1 | 1 | Temperature > HE- SetValue | °C |  |
| ☐ | `B1.TEMP.HE_PRE_HEAT` | 0 Temperature | 1 | 2 | Temperature > HE- Pre_Heat | (head) |  |
| ☐ | `B1.TEMP.HE_LOW_ALM` | 0 Temperature | 1 | 3 | Temperature > HE- Low_ALM | (head) |  |
| ☐ | `B1.TEMP.HE_HI_ALM` | 0 Temperature | 1 | 4 | Temperature > HE- Hi_ALM | (head) |  |
| ☐ | `B1.TEMP.NHZ_SETVALUE` | 0 Temperature | 2 | 1 | Temperature > NHZ SetValue | °C | Temp_Nozzle |
| ☐ | `B1.TEMP.NHZ_PRE_HEAT` | 0 Temperature | 2 | 2 | Temperature > NHZ Pre_Heat | (head) |  |
| ☐ | `B1.TEMP.NHZ_LOW_ALM` | 0 Temperature | 2 | 3 | Temperature > NHZ Low_ALM | (head) |  |
| ☐ | `B1.TEMP.NHZ_HI_ALM` | 0 Temperature | 2 | 4 | Temperature > NHZ Hi_ALM | (head) |  |
| ☐ | `B1.TEMP.H1Z_SETVALUE` | 0 Temperature | 3 | 1 | Temperature > H1Z SetValue | °C | Temp_Zone1 |
| ☐ | `B1.TEMP.H1Z_PRE_HEAT` | 0 Temperature | 3 | 2 | Temperature > H1Z Pre_Heat | (head) |  |
| ☐ | `B1.TEMP.H1Z_LOW_ALM` | 0 Temperature | 3 | 3 | Temperature > H1Z Low_ALM | (head) |  |
| ☐ | `B1.TEMP.H1Z_HI_ALM` | 0 Temperature | 3 | 4 | Temperature > H1Z Hi_ALM | (head) |  |
| ☐ | `B1.TEMP.H2Z_SETVALUE` | 0 Temperature | 4 | 1 | Temperature > H2Z SetValue | °C | Temp_Zone2 |
| ☐ | `B1.TEMP.H2Z_PRE_HEAT` | 0 Temperature | 4 | 2 | Temperature > H2Z Pre_Heat | (head) |  |
| ☐ | `B1.TEMP.H2Z_LOW_ALM` | 0 Temperature | 4 | 3 | Temperature > H2Z Low_ALM | (head) |  |
| ☐ | `B1.TEMP.H2Z_HI_ALM` | 0 Temperature | 4 | 4 | Temperature > H2Z Hi_ALM | (head) |  |
| ☐ | `B1.TEMP.H3Z_SETVALUE` | 0 Temperature | 5 | 1 | Temperature > H3Z SetValue | °C | Temp_Zone3 |
| ☐ | `B1.TEMP.H3Z_PRE_HEAT` | 0 Temperature | 5 | 2 | Temperature > H3Z Pre_Heat | (head) |  |
| ☐ | `B1.TEMP.H3Z_LOW_ALM` | 0 Temperature | 5 | 3 | Temperature > H3Z Low_ALM | (head) |  |
| ☐ | `B1.TEMP.H3Z_HI_ALM` | 0 Temperature | 5 | 4 | Temperature > H3Z Hi_ALM | (head) |  |
| ☐ | `B1.TEMP.H4Z_SETVALUE` | 0 Temperature | 6 | 1 | Temperature > H4Z SetValue | °C | Temp_Zone4 |
| ☐ | `B1.TEMP.H4Z_PRE_HEAT` | 0 Temperature | 6 | 2 | Temperature > H4Z Pre_Heat | (head) |  |
| ☐ | `B1.TEMP.H4Z_LOW_ALM` | 0 Temperature | 6 | 3 | Temperature > H4Z Low_ALM | (head) |  |
| ☐ | `B1.TEMP.H4Z_HI_ALM` | 0 Temperature | 6 | 4 | Temperature > H4Z Hi_ALM | (head) |  |
| ☐ | `B1.TEMP.H5Z_SETVALUE` | 0 Temperature | 7 | 1 | Temperature > H5Z SetValue | °C | Temp_Zone5 |
| ☐ | `B1.TEMP.H5Z_PRE_HEAT` | 0 Temperature | 7 | 2 | Temperature > H5Z Pre_Heat | (head) |  |
| ☐ | `B1.TEMP.H5Z_LOW_ALM` | 0 Temperature | 7 | 3 | Temperature > H5Z Low_ALM | (head) |  |
| ☐ | `B1.TEMP.H5Z_HI_ALM` | 0 Temperature | 7 | 4 | Temperature > H5Z Hi_ALM | (head) |  |
| ☐ | `B1.TEMP.H6Z_SETVALUE` | 0 Temperature | 8 | 1 | Temperature > H6Z SetValue | °C | Temp_Zone6 |
| ☐ | `B1.TEMP.H6Z_PRE_HEAT` | 0 Temperature | 8 | 2 | Temperature > H6Z Pre_Heat | (head) |  |
| ☐ | `B1.TEMP.H6Z_LOW_ALM` | 0 Temperature | 8 | 3 | Temperature > H6Z Low_ALM | (head) |  |
| ☐ | `B1.TEMP.H6Z_HI_ALM` | 0 Temperature | 8 | 4 | Temperature > H6Z Hi_ALM | (head) |  |
| ☐ | `B1.TEMP.H7Z_SETVALUE` | 0 Temperature | 9 | 1 | Temperature > H7Z SetValue | °C | Temp_Zone7 |
| ☐ | `B1.TEMP.H7Z_PRE_HEAT` | 0 Temperature | 9 | 2 | Temperature > H7Z Pre_Heat | (head) |  |
| ☐ | `B1.TEMP.H7Z_LOW_ALM` | 0 Temperature | 9 | 3 | Temperature > H7Z Low_ALM | (head) |  |
| ☐ | `B1.TEMP.H7Z_HI_ALM` | 0 Temperature | 9 | 4 | Temperature > H7Z Hi_ALM | (head) |  |
| ☐ | `B1.TEMP.HEAT_SEL` | 1 Heat | 0 | 1 | Temperature > Heat Sel | (head) |  |
| ☐ | `B1.TEMP.PRE_HEATSEL` | 1 Heat | 1 | 1 | Temperature > Pre HeatSel | (head) |  |
| ☐ | `B1.TEMP.WARMING_UP` | 1 Heat | 2 | 1 | Temperature > Warming Up | (head) |  |
| ☐ | `B1.TEMP.TEMP_ALM_SEL` | 2 Temp ALM · V/V Out | 0 | 1 | Temperature > Temp ALM Sel | (head) |  |
| ☐ | `B1.TEMP.TEMP_ALM` | 2 Temp ALM · V/V Out | 1 | 1 | Temperature > Temp ALM | (head) |  |
| ☐ | `B1.TEMP.V_V_OUT_SEL` | 2 Temp ALM · V/V Out | 2 | 1 | Temperature > V/V Out Sel | (head) |  |
| ☐ | `B1.TEMP.V_V_OUT` | 2 Temp ALM · V/V Out | 3 | 1 | Temperature > V/V Out | (head) |  |
| ☐ | `B1.TEMP.SEL` | 3 Heating Schedule | 0 | 1 | Temperature > Sel | (head) |  |
| ☐ | `B1.TEMP.ON_TIME` | 3 Heating Schedule | 1 | 1 | Temperature > On Time | (head) |  |
| ☐ | `B1.TEMP.OFF_TIME` | 3 Heating Schedule | 2 | 1 | Temperature > Off Time | (head) |  |
| ☐ | `B1.TEMP.CARD_1` | 4 T/C Config · Cold Prevent | 0 | 1 | Temperature > CARD #1 | (head) |  |
| ☐ | `B1.TEMP.CARD_2` | 4 T/C Config · Cold Prevent | 1 | 1 | Temperature > CARD #2 | (head) |  |
| ☐ | `B1.TEMP.OPEARTION_DLY` | 4 T/C Config · Cold Prevent | 2 | 1 | Temperature > Opeartion Dly | s |  |

## Page 7: FUNCTION SELECTION — Function Selection (41 boxes)

| ✓ | Box ID | Block | Row | Col | Label | Unit | Stored as (legacy) |
|---|---|---|---|---|---|---|---|
| ☐ | `B1.FUNC.1_EJECT_B_CIRCUIT` | 0 Function Select | 0 | 1 | Function Selection > 1.Eject B Circuit | (head) |  |
| ☐ | `B1.FUNC.2_EJECT_HOLD` | 0 Function Select | 1 | 1 | Function Selection > 2.Eject Hold | (head) |  |
| ☐ | `B1.FUNC.3_VIBRATION_EJECT` | 0 Function Select | 2 | 1 | Function Selection > 3.Vibration Eject | (head) |  |
| ☐ | `B1.FUNC.4_MV_CHARGE` | 0 Function Select | 3 | 1 | Function Selection > 4.MV Charge | (head) |  |
| ☐ | `B1.FUNC.5_SAFETY_F_GATE_SEL` | 0 Function Select | 4 | 1 | Function Selection > 5.Safety F Gate Sel | (head) |  |
| ☐ | `B1.FUNC.FUNCTION_SEL_OPEN_TIME` | 0 Function Select | 5 | 1 | Function Selection > Function Select Open Time | (head) |  |
| ☐ | `B1.FUNC.FUNCTION_SEL_OPEN_TIME_2` | 0 Function Select | 6 | 1 | Function Selection > Function Select Open Time | s |  |
| ☐ | `B1.FUNC.6_PRODUCT_DETECT_ROBOT_USE` | 0 Function Select | 7 | 1 | Function Selection > 6.Product Detect /ROBOT USE | (head) |  |
| ☐ | `B1.FUNC.7_SHUT_OFF_NOZZLE` | 0 Function Select | 8 | 1 | Function Selection > 7.Shut Off Nozzle | (head) |  |
| ☐ | `B1.FUNC.8_NZ_RET` | 0 Function Select | 9 | 1 | Function Selection > 8.NZ Ret | (head) |  |
| ☐ | `B1.FUNC.NZ_RET_TIME` | 0 Function Select | 10 | 1 | Function Selection > NZ.Ret.Time | s |  |
| ☐ | `B1.FUNC.ADV` | 0 Function Select | 11 | 1 | Function Selection > Adv | (head) |  |
| ☐ | `B1.FUNC.RET` | 0 Function Select | 12 | 1 | Function Selection > Ret | (head) |  |
| ☐ | `B1.FUNC.SPD_IN` | 0 Function Select | 13 | 1 | Function Selection > Spd. In | % |  |
| ☐ | `B1.FUNC.SPD_OUT` | 0 Function Select | 14 | 1 | Function Selection > Spd. Out | % |  |
| ☐ | `B1.FUNC.PRE_IN` | 0 Function Select | 15 | 1 | Function Selection > Pre. In | (head) |  |
| ☐ | `B1.FUNC.PRE_OUT` | 0 Function Select | 16 | 1 | Function Selection > Pre. Out | (head) |  |
| ☐ | `B1.FUNC.1_INJ_PR_A` | 1 PC Monitor | 0 | 1 | Function Selection > 1.Inj_Pr_A | kgf |  |
| ☐ | `B1.FUNC.DLY_TIME` | 1 PC Monitor | 1 | 1 | Function Selection > Dly Time | s |  |
| ☐ | `B1.FUNC.2_SHOT_VAL` | 1 PC Monitor | 2 | 1 | Function Selection > 2.Shot Val | (head) |  |
| ☐ | `B1.FUNC.3_GAS_POS` | 1 PC Monitor | 3 | 1 | Function Selection > 3.Gas Pos. | mm |  |
| ☐ | `B1.FUNC.4_STEAM_INJ` | 1 PC Monitor | 4 | 1 | Function Selection > 4.Steam Inj. | (head) |  |
| ☐ | `B1.FUNC.STEAM_MODE` | 1 PC Monitor | 5 | 1 | Function Selection > Steam Mode | (head) |  |
| ☐ | `B1.FUNC.5_H_N_OPEN` | 1 PC Monitor | 6 | 1 | Function Selection > 5.H/N OPEN | (head) |  |
| ☐ | `B1.FUNC.PURGE` | 1 PC Monitor | 7 | 1 | Function Selection > Purge | (head) |  |
| ☐ | `B1.FUNC.1_TIME` | 1 PC Monitor | 8 | 1 | Function Selection > 1.Time | s |  |
| ☐ | `B1.FUNC.2_COUNTER` | 1 PC Monitor | 9 | 1 | Function Selection > 2.Counter | (head) |  |
| ☐ | `B1.FUNC.ARM_OF_TAKE_OUT_SEL` | 1 PC Monitor | 10 | 1 | Function Selection > Arm of Take out Sel | (head) |  |
| ☐ | `B1.FUNC.LS100_POS` | 1 PC Monitor | 11 | 1 | Function Selection > LS100_POS. | mm |  |
| ☐ | `B1.FUNC.1_PRINTING` | 2 Other Select | 0 | 1 | Function Selection > 1.Printing | (head) |  |
| ☐ | `B1.FUNC.2_AUTO_SHUT_DOWN` | 2 Other Select | 1 | 1 | Function Selection > 2.Auto Shut Down | (head) |  |
| ☐ | `B1.FUNC.3_SHUT_DOWN_DLY` | 2 Other Select | 2 | 1 | Function Selection > 3.Shut Down Dly | s |  |
| ☐ | `B1.FUNC.4_TRY_AGAIN_CLOSE` | 2 Other Select | 3 | 1 | Function Selection > 4.Try Again Close | (head) |  |
| ☐ | `B1.FUNC.5_ALLOWED_INJ_ALARM` | 2 Other Select | 4 | 1 | Function Selection > 5.Allowed Inj.Alarm | (head) |  |
| ☐ | `B1.FUNC.6_DRY_CYCLE` | 2 Other Select | 5 | 1 | Function Selection > 6.Dry Cycle | (head) |  |
| ☐ | `B1.FUNC.7_AUTO_START_SWITCH` | 2 Other Select | 6 | 1 | Function Selection > 7.Auto Start Switch | (head) |  |
| ☐ | `B1.FUNC.8_BUZZER` | 2 Other Select | 7 | 1 | Function Selection > 8.Buzzer | (head) |  |
| ☐ | `B1.FUNC.9_CYCLE_TIME_MONITOR` | 2 Other Select | 8 | 1 | Function Selection > 9.Cycle Time Monitor | (head) |  |
| ☐ | `B1.FUNC.10_FILTER` | 2 Other Select | 9 | 1 | Function Selection > 10.Filter | (head) |  |
| ☐ | `B1.FUNC.13_CHARGE_HOLD` | 2 Other Select | 10 | 1 | Function Selection > 13.Charge Hold | (head) |  |
| ☐ | `B1.FUNC.14_OPEN_LOOP` | 2 Other Select | 11 | 1 | Function Selection > 14.Open Loop | (head) |  |

## Page 8: MOLD DATA — Mold Data (7 boxes)

| ✓ | Box ID | Block | Row | Col | Label | Unit | Stored as (legacy) |
|---|---|---|---|---|---|---|---|
| ☐ | `B1.MOLDD.ACT` | 0 Recipe | 0 | 1 | Mold Data > Act | (head) |  |
| ☐ | `B1.MOLDD.RECIPE` | 0 Recipe | 0 | 3 | Mold Data > Recipe | (head) |  |
| ☐ | `B1.MOLDD.COPY_RECIPE_FROM` | 0 Recipe | 1 | 1 | Mold Data > Copy RECIPE From | (head) |  |
| ☐ | `B1.MOLDD.RECIPE_TO` | 0 Recipe | 1 | 3 | Mold Data > Recipe To | (head) |  |
| ☐ | `B1.MOLDD.SAVE_SP_S_FROM` | 0 Recipe | 2 | 1 | Mold Data > Save SP's From | (head) |  |
| ☐ | `B1.MOLDD.RECIPE_TO_2` | 0 Recipe | 2 | 3 | Mold Data > Recipe To | (head) |  |
| ☐ | `B1.MOLDD.LOCATION` | 0 Recipe | 3 | 1 | Mold Data > LOCATION | (head) |  |


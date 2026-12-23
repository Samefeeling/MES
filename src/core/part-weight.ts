import { dieKey } from './cavities';
import { isHotStampPress } from './die-match';

// What a piece weighs, for Yield by weight. A 4.5 kg shell scrapped on the
// 1600T and a 30 g clip scrapped on the 150T are one reject each, and nothing
// like the same loss: pieces of different parts cannot be added, their
// kilograms can. The weight is PMD_DieMaster.PartWeight of the die the part
// runs on; where the die has none, the press's tonnage gives an estimate.

/** Heaviest piece the plant's presses can plausibly make (kg). Above this a
 *  PartWeight is a typing slip, and the estimate is used instead. */
const MAX_PIECE_KG = 30;

/**
 * The plant's two reference points: a 1600T piece is about 4.5 kg, a 320T
 * piece about 0.5 kg. The presses between and below them are read off the
 * power curve through the two (exponent ≈ 1.37) — the straight line through
 * them goes below zero at 160T.
 */
const HEAVY = { tonnes: 1600, kg: 4.5 };
const LIGHT = { tonnes: 320, kg: 0.5 };
const EXPONENT = Math.log(HEAVY.kg / LIGHT.kg) / Math.log(HEAVY.tonnes / LIGHT.tonnes);

/** Presses whose name does not carry their tonnage: both Battenfelds are
 *  1,000 t (confirmed by the site). */
const TONNES_BY_NAME: Readonly<Record<string, number>> = { BATT1: 1000, BATT2: 1000 };

/** The hot-stamp press has no tonnage: 4 kg a piece (the site's figure). */
const HOT_STAMP_KG = 4;

/** The press's tonnage off its code ("1600T", "850 T"); null when the code
 *  does not say (the hot-stamp press has none). */
export function pressTonnes(machineCode: string): number | null {
  const code = machineCode.toUpperCase().replace(/[\s_-]/g, '');
  if (TONNES_BY_NAME[code]) return TONNES_BY_NAME[code];
  const m = /^(\d{2,4})(T|C|TON|TONNE)?$/.exec(code);
  return m ? Number(m[1]) : null;
}

/** A piece's weight estimated from the press it is made on (kg). An unknown
 *  press with no tonnage is taken at the 320T's 0.5 kg. */
export function estimatedPieceKg(machineCode: string): number {
  if (isHotStampPress(machineCode)) return HOT_STAMP_KG;
  const tonnes = pressTonnes(machineCode);
  return tonnes == null ? LIGHT.kg : LIGHT.kg * (tonnes / LIGHT.tonnes) ** EXPONENT;
}

/**
 * Die (`dieKey`) → what one of its pieces weighs, in kg. PartWeight is in
 * kilograms. A die on several rows weighs their mean; blank, zero and impossible
 * weights are left out.
 */
export function pieceKgByDie(
  dies: ReadonlyArray<{ dieNumber: string; partWeight?: number | null }>,
): Map<string, number> {
  const rows = new Map<string, number[]>();
  for (const d of dies) {
    const kg = d.partWeight ?? 0;
    const die = dieKey(d.dieNumber);
    if (die && kg > 0 && kg <= MAX_PIECE_KG) rows.set(die, [...(rows.get(die) ?? []), kg]);
  }
  return new Map([...rows].map(([die, kgs]) => [die, kgs.reduce((a, b) => a + b, 0) / kgs.length]));
}

/** One piece's weight, and whether it is the press's estimate. */
export interface PieceWeight {
  kg: number;
  estimated: boolean;
}

export function pieceWeight(
  machineCode: string,
  dieNumber: string | undefined,
  kgByDie: ReadonlyMap<string, number>,
): PieceWeight {
  const kg = dieNumber ? kgByDie.get(dieKey(dieNumber)) : undefined;
  return kg == null ? { kg: estimatedPieceKg(machineCode), estimated: true } : { kg, estimated: false };
}

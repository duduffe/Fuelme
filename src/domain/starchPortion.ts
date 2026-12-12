import { COOKED_STARCH_CARB_RATIO, STARCH_INFO } from "./constants";

export type StarchKind = keyof typeof STARCH_INFO;

/**
 * Poids cuit à peser pour une dose de féculents du plan (Athlète, 12 décembre 2026 : « adapter par féculent »).
 * La dose (90 / 160 / 220 g…) vaut pour le riz et les pâtes ; un féculent moins riche en glucides se pèse plus
 * lourd pour apporter les mêmes glucides : 90 g de riz = 140 g de pommes de terre vapeur. Arrondi à 10 g.
 */
export function starchPortionG(doseG: number, kind?: StarchKind | null): number {
  const ratio = kind ? STARCH_INFO[kind].carbRatio : COOKED_STARCH_CARB_RATIO;
  if (ratio === COOKED_STARCH_CARB_RATIO) return doseG;
  return Math.round((doseG * COOKED_STARCH_CARB_RATIO) / ratio / 10) * 10;
}

/** Le féculent se pèse-t-il autrement que le riz ? */
export const isAdjustedStarch = (kind?: StarchKind | null) => !!kind && STARCH_INFO[kind].carbRatio !== COOKED_STARCH_CARB_RATIO;

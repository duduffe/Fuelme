import { COOKED_STARCH_CARB_RATIO } from "./constants";
import type { DayPlan } from "./dayPlan";
import { MEAL_SLOTS, type MealSlot } from "./types";

export interface DayTotals {
  /** Nombre de prises principales planifiées (sur 4). */
  planned: number;
  complete: boolean;
  /** Protéines des plats (face à 145–160 g) ; protéines d'effort à part. */
  proteinG: number;
  proteinTarget: readonly [number, number];
  effortProteinG: number;
  /** Glucides d'assiette : recettes + féculents Lego cuits × 0,28 (glucides d'effort à part). */
  carbsG: number;
  carbsTarget: readonly [number, number];
}

/** Bilan planifié du jour (fusionné avec la carte Marge Huile Crue). `complete` : les 4 prises sont planifiées. */
export function dayTotals(
  plan: Pick<DayPlan, "intakes" | "targets">,
  recipes: Partial<Record<MealSlot, { macros_athlete: { protein_g: number; carbs_g: number }; starch_included?: boolean }>>,
): DayTotals {
  let protein = 0;
  let carbs = 0;
  let planned = 0;
  for (const slot of MEAL_SLOTS) {
    const r = recipes[slot];
    if (!r) continue;
    planned += 1;
    protein += r.macros_athlete.protein_g;
    carbs += r.macros_athlete.carbs_g;
    const starch = plan.intakes.find((i) => i.kind === slot)?.starch;
    // Plat complet : glucides déjà dans les macros de la recette, pas de féculent Lego.
    if (starch && !r.starch_included) carbs += starch.value * COOKED_STARCH_CARB_RATIO;
  }
  return {
    planned,
    complete: planned === MEAL_SLOTS.length,
    proteinG: Math.round(protein),
    proteinTarget: plan.targets.proteinG,
    effortProteinG: plan.targets.effortProteinG,
    carbsG: Math.round(carbs),
    carbsTarget: plan.targets.plateCarbsG,
  };
}

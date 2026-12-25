import { CHECKPOINT } from "./checkpoint";
import { COOKED_STARCH_CARB_RATIO, STARCH_INFO } from "./constants";
import { ENERGY_FLOOR, type DayPlan } from "./dayPlan";
import { LIGHTEN_NOTE_PREFIX } from "./guests";
import { starchPortionG, type StarchKind } from "./starchPortion";
import { MEAL_SLOTS, type MealSlot } from "./types";

/**
 * La journée tombe juste (24 décembre 2026). Les plats d'un jour n'apportent jamais exactement ce que le plan suppose :
 * une fois qu'ils sont choisis, les féculents du déjeuner et du dîner s'ajustent par 10 g pour que les quatre repas
 * apportent l'énergie prévue. Jamais moins (le plancher d'énergie disponible tient donc dans l'assiette, pas seulement
 * dans le calcul), et 50 kcal de plus au maximum : en dessous, changer la portion ne servirait à rien.
 */
export const DAY_ENERGY = {
  overKcal: 50,
  stepG: ENERGY_FLOOR.stepG,
  /** Dose d'un repas : jamais moins de 60 g cuits, ni plus de 120 g de plus que prévu. */
  minMealG: CHECKPOINT.minStarchPerMealG,
  maxMealG: ENERGY_FLOOR.maxMealStarchG,
  maxAddedG: 120,
} as const;

export type EnergyRecipe = {
  macros_athlete: { protein_g: number; carbs_g: number; fat_g: number; kcal?: number };
  starch_included?: boolean;
  lego?: { starch_options?: readonly StarchKind[] };
};
type DishesOfDay = Partial<Record<MealSlot, EnergyRecipe | null>>;
type PlanPart = Pick<DayPlan, "intakes" | "targets" | "classification" | "j1">;

/** Glucides et protéines d'un féculent cuit quelconque. */
const KCAL_PER_STARCH_CARB = 4.35;
const starchKcal = (doseG: number, kind: StarchKind | undefined): number =>
  kind ? (starchPortionG(doseG, kind) * STARCH_INFO[kind].kcalPer100Cooked) / 100 : doseG * COOKED_STARCH_CARB_RATIO * KCAL_PER_STARCH_CARB;

const isMeal = (kind: string): kind is MealSlot => (MEAL_SLOTS as readonly string[]).includes(kind);

/** Énergie prévue pour les quatre repas : protéines, milieu des plages de glucides et de lipides (comme `energyTopUp`). */
export function plannedMealsKcal(plan: Pick<DayPlan, "intakes" | "targets">): number {
  const mid = ([lo, hi]: readonly [number, number]) => (lo + hi) / 2;
  const protein = plan.intakes.reduce((t, i) => t + (isMeal(i.kind) ? i.protein.value : 0), 0);
  return 4 * protein + 9 * mid(plan.targets.fatG) + 4 * mid(plan.targets.plateCarbsG);
}

/** Énergie des quatre repas servis : plats, féculents pesés, huile et noix. `null` : un repas n'est pas encore choisi. */
export function servedMealsKcal(plan: Pick<DayPlan, "intakes">, dishes: DishesOfDay): number | null {
  let kcal = 0;
  for (const slot of MEAL_SLOTS) {
    const i = plan.intakes.find((x) => x.kind === slot);
    const r = dishes[slot];
    if (!i || !r) return null;
    const m = r.macros_athlete;
    kcal += m.kcal ?? 4 * m.protein_g + 4 * m.carbs_g + 9 * m.fat_g;
    kcal += 9 * (i.fat?.fatG ?? 0);
    if (i.starch && !r.starch_included) kcal += starchKcal(i.starch.value, r.lego?.starch_options?.[0]);
  }
  return kcal;
}

/**
 * Plan dont les féculents tiennent compte des plats du jour (après `withFats`). Rien ne s'enlève un Jour Rouge ou la
 * veille d'une grosse séance (les réserves d'abord), ni sous le bas de la plage de glucides ; rien ne bouge un jour
 * allégé pour un repas invités, ni quand les deux plats contiennent déjà leur féculent.
 */
export function withEnergy<P extends PlanPart>(plan: P, dishes: DishesOfDay): P {
  const served = servedMealsKcal(plan, dishes);
  if (served === null || plan.intakes.some((i) => i.notes.some((n) => n.startsWith(LIGHTEN_NOTE_PREFIX)))) return plan;
  let gap = served - plannedMealsKcal(plan);
  const add = gap < 0;
  if (!add && (plan.classification.color === "rouge" || plan.j1.active)) return plan;

  const meals = plan.intakes.flatMap((i) => {
    const r = isMeal(i.kind) ? dishes[i.kind] : null;
    return i.starch && r && !r.starch_included ? [{ kind: i.kind, starch: r.lego?.starch_options?.[0], planned: i.starch.value, dose: i.starch.value }] : [];
  });
  let carbs = MEAL_SLOTS.reduce((t, s) => t + dishes[s]!.macros_athlete.carbs_g, 0) + meals.reduce((t, m) => t + m.dose * COOKED_STARCH_CARB_RATIO, 0);
  const step = add ? DAY_ENERGY.stepG : -DAY_ENERGY.stepG;
  const stepCarbs = step * COOKED_STARCH_CARB_RATIO;
  const canMove = (m: (typeof meals)[number]) =>
    add ? m.dose + step <= Math.min(DAY_ENERGY.maxMealG, m.planned + DAY_ENERGY.maxAddedG) : m.dose + step >= DAY_ENERGY.minMealG && carbs + stepCarbs >= plan.targets.plateCarbsG[0];
  // Le repas qui a le moins bougé d'abord ; à égalité on ajoute à midi, et on enlève le soir.
  const order = add ? meals : [...meals].reverse();
  while (add ? gap < 0 : gap > DAY_ENERGY.overKcal) {
    const next = order.filter(canMove).sort((a, b) => Math.abs(a.dose - a.planned) - Math.abs(b.dose - b.planned))[0];
    if (!next) break;
    gap += starchKcal(next.dose + step, next.starch) - starchKcal(next.dose, next.starch);
    carbs += stepCarbs;
    next.dose += step;
  }
  if (meals.every((m) => m.dose === m.planned)) return plan;
  return {
    ...plan,
    intakes: plan.intakes.map((i) => {
      const m = meals.find((x) => x.kind === i.kind);
      const by = m ? m.dose - m.planned : 0;
      return by === 0 || !i.starch ? i : { ...i, starch: { ...i.starch, value: i.starch.value + by, range: [i.starch.range[0] + by, i.starch.range[1] + by] as const, dishesG: by } };
    }),
  };
}

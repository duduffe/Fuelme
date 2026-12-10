import type { Recipe } from "./recipe.schema";
import { shoppingKey } from "./shopping";
import { addDays, type IsoDate } from "./time";
import { MEAL_SLOTS, type MealSlot } from "./types";
import type { WeekMenu } from "./menu";

/**
 * « Pas trouvé » (courses) et « Pas cuisiné » (batch) : quels repas de la semaine sont touchés,
 * et quels plats ne doivent pas servir de remplaçant. Fonctions pures, heure injectée.
 */

type FixRecipe = Pick<Recipe, "slug" | "title" | "kind" | "batch_cooking"> & {
  id: number;
  ingredients: readonly Pick<Recipe["ingredients"][number], "name" | "unit" | "base">[];
};

export interface WeekMarks {
  /** Clés d'articles marqués « Pas trouvé » (`shoppingKey`). */
  missing: readonly string[];
  /** Recettes (plats ou bases) marquées « Pas cuisiné » au batch. */
  notCooked: readonly number[];
}

export interface AffectedMeal {
  date: IsoDate;
  slot: MealSlot;
  recipeId: number;
  title: string;
  /** Articles « pas trouvé » utilisés (noms), directement ou par une base. */
  missing: string[];
  /** Plat ou base « pas cuisiné » dont dépend le repas (titres). */
  notCooked: string[];
}

/** Le batch a lieu la veille du lundi : à partir de ce jour, aucun nouveau plat du batch ne peut être cuit. */
export const batchDone = (weekStart: IsoDate, today: IsoDate) => today >= addDays(weekStart, -1);

/** Ce qui manque à une recette : articles introuvables et préparations du batch non faites. */
function problemsOf(r: FixRecipe, bySlug: ReadonlyMap<string, FixRecipe>, missing: ReadonlySet<string>, notCooked: ReadonlySet<number>) {
  const miss = new Set<string>();
  const nc = new Set<string>();
  if (notCooked.has(r.id)) nc.add(r.title);
  for (const ing of r.ingredients) {
    if (!ing.base) {
      if (missing.has(shoppingKey(ing.name, ing.unit))) miss.add(ing.name);
      continue;
    }
    const base = bySlug.get(ing.base);
    if (!base) continue;
    if (notCooked.has(base.id)) nc.add(base.title);
    for (const b of base.ingredients) if (!b.base && missing.has(shoppingKey(b.name, b.unit))) miss.add(b.name);
  }
  return { missing: [...miss], notCooked: [...nc] };
}

/** Repas à partir d'aujourd'hui qui utilisent un article « pas trouvé » ou un plat / une base « pas cuisiné ». */
export function affectedMeals(menu: WeekMenu, recipes: readonly FixRecipe[], marks: WeekMarks, today: IsoDate): AffectedMeal[] {
  if (!marks.missing.length && !marks.notCooked.length) return [];
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const bySlug = new Map(recipes.map((r) => [r.slug, r]));
  const missing = new Set(marks.missing);
  const notCooked = new Set(marks.notCooked);
  const out: AffectedMeal[] = [];
  for (const date of Object.keys(menu).sort()) {
    if (date < today) continue;
    for (const slot of MEAL_SLOTS) {
      const r = byId.get(menu[date]?.[slot]?.recipeId ?? -1);
      if (!r) continue;
      const p = problemsOf(r, bySlug, missing, notCooked);
      if (p.missing.length || p.notCooked.length) out.push({ date, slot, recipeId: r.id, title: r.title, ...p });
    }
  }
  return out;
}

/**
 * Plats à ne pas proposer en remplacement : ceux qui ont le même problème, et, une fois le batch
 * passé, ceux qui demandent une cuisson du batch qui n'a pas eu lieu (nouveau plat du batch, ou
 * assemblage sur une base qui n'a pas été cuite cette semaine). Restent : plats du batch déjà cuits,
 * assemblages sur des bases cuites, cuissons du jour.
 */
export function replacementExclusions(menu: WeekMenu, recipes: readonly FixRecipe[], marks: WeekMarks, weekStart: IsoDate, today: IsoDate): Set<number> {
  const bySlug = new Map(recipes.map((r) => [r.slug, r]));
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const missing = new Set(marks.missing);
  const notCooked = new Set(marks.notCooked);
  const out = new Set<number>();
  for (const r of recipes) {
    const p = problemsOf(r, bySlug, missing, notCooked);
    if (p.missing.length || p.notCooked.length) out.add(r.id);
  }
  if (!batchDone(weekStart, today)) return out;
  // Cuit au batch cette semaine : plats du batch au menu et leurs bases, sauf « pas cuisiné ».
  const cooked = new Set<number>();
  for (const day of Object.values(menu))
    for (const slot of MEAL_SLOTS) {
      const r = byId.get(day[slot]?.recipeId ?? -1);
      if (!r) continue;
      if (r.batch_cooking) cooked.add(r.id);
      for (const ing of r.ingredients) if (ing.base && bySlug.has(ing.base)) cooked.add(bySlug.get(ing.base)!.id);
    }
  for (const id of notCooked) cooked.delete(id);
  for (const r of recipes) {
    if (r.kind === "base") continue;
    if (r.batch_cooking && !cooked.has(r.id)) out.add(r.id);
    for (const ing of r.ingredients) if (ing.base && bySlug.has(ing.base) && !cooked.has(bySlug.get(ing.base)!.id)) out.add(r.id);
  }
  return out;
}

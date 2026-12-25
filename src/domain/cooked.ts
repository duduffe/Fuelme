import { CRUMB } from "./leftovers";
import type { WeekMenu } from "./menu";
import type { Recipe } from "./recipe.schema";
import { keepDays } from "./riche";
import { addDays, weekStart, type IsoDate } from "./time";
import { MEAL_SLOTS, type MealSlot } from "./types";

/**
 * Plats et bases déjà cuisinés (bouton « Cuisiné » du batch) : ce qu'il reste, jusqu'à quand, et pour quels
 * repas c'était prévu. Fonctions pures, heure injectée ; les quantités vivent dans « Mon frigo ».
 */

/** Batch du dimanche, mini-batch du mercredi, ou part d'une base mise au congélateur. */
export type CookedPart = "batch" | "midweek" | "freezer";
export type CookedPlace = "frigo" | "sous_vide" | "congelateur";

export interface CookedRow {
  id: number;
  recipeId: number;
  part: CookedPart;
  /** Semaine du menu pour laquelle il a été cuisiné. */
  week: IsoDate;
  cookedOn: IsoDate;
  /** Repas prêts (plat) ou grammes cuits (base). */
  left: number;
}

type CookedRecipe = Pick<Recipe, "slug" | "protein_main" | "ingredients"> & { id: number; kind?: Recipe["kind"]; base_type?: Recipe["base_type"]; storage?: Recipe["storage"] | null };

/** Plat cuisiné dont la fiche ne dit pas la durée : 3 jours, comme une viande cuite au frigo. */
const DEFAULT_KEEP_DAYS = 3;

export const cookedPlace = (r: Pick<CookedRecipe, "storage">, part: CookedPart): CookedPlace =>
  part === "freezer" || r.storage?.mode === "congelateur" ? "congelateur" : r.storage?.mode === "sous_vide" ? "sous_vide" : "frigo";

/** Dernier jour pour le manger ; `null` pour la part congelée d'une base (sa fiche ne donne que la durée au frigo). */
export const keepUntil = (r: CookedRecipe, part: CookedPart, cookedOn: IsoDate): IsoDate | null =>
  part === "freezer" ? null : addDays(cookedOn, keepDays(r) ?? DEFAULT_KEEP_DAYS);

export interface PlannedMeal { date: IsoDate; slot: MealSlot }

export interface CookedFood<R> extends CookedRow {
  recipe: R;
  place: CookedPlace;
  until: IsoDate | null;
  /** Date limite dépassée : plus proposé en secours. */
  expired: boolean;
  /** Repas à venir du menu qui comptent dessus. */
  planned: PlannedMeal[];
}

/** Fond d'une base, trop petit pour un repas. */
const scrap = (r: Pick<CookedRecipe, "kind">, left: number) => r.kind === "base" && left < CRUMB.proteinG;

/**
 * Tout ce qui est déjà cuisiné, le plus urgent d'abord, le congélateur à la fin (il faut le temps de décongeler).
 * `over` : repas passé ; `logged` : repas déjà noté dans l'appli. Ce qui ne servira plus s'en va tout seul : un fond de
 * base dès qu'aucun repas de sa semaine ne l'attend, un plat périmé à la fin de sa semaine.
 */
export function cookedFoods<R extends CookedRecipe>(input: {
  rows: readonly CookedRow[];
  recipes: readonly R[];
  menu: WeekMenu;
  today: IsoDate;
  over: (date: IsoDate, slot: MealSlot) => boolean;
  logged: (date: IsoDate, slot: MealSlot) => boolean;
}): CookedFood<R>[] {
  const byId = new Map(input.recipes.map((r) => [r.id, r]));
  const meals = Object.keys(input.menu).sort().flatMap((date) => MEAL_SLOTS.flatMap((slot) => {
    const recipe = byId.get(input.menu[date]?.[slot]?.recipeId ?? -1);
    return recipe ? [{ date, slot, recipe }] : [];
  }));
  const rank = (f: CookedFood<R>) => (f.place === "congelateur" ? 1 : 0);
  return input.rows.flatMap((row) => {
    const recipe = byId.get(row.recipeId);
    if (!recipe) return [];
    const until = keepUntil(recipe, row.part, row.cookedOn);
    const mine = meals.filter((m) => m.recipe.id === recipe.id || (recipe.kind === "base" && m.recipe.ingredients.some((i) => i.base === recipe.slug)))
      .filter((m) => row.part === "freezer" || (m.date >= (row.part === "midweek" ? row.cookedOn : row.week) && (until === null || m.date <= until)));
    return [{
      ...row, recipe, place: cookedPlace(recipe, row.part), until, expired: until !== null && until < input.today,
      planned: mine.filter((m) => !input.over(m.date, m.slot) && !input.logged(m.date, m.slot)).map(({ date, slot }) => ({ date, slot })),
    }];
  }).filter((f) => (f.week < weekStart(input.today) ? !f.expired && !scrap(f.recipe, f.left) : f.planned.length > 0 || !scrap(f.recipe, f.left)))
    .sort((a, b) => rank(a) - rank(b) || (a.until ?? "9999").localeCompare(b.until ?? "9999") || a.recipe.slug.localeCompare(b.recipe.slug));
}

/**
 * Un repas prend `quantity` (repas ou grammes) sur ce qui est déjà cuisiné : d'abord ce qui périme en premier, le
 * congélateur ensuite, un reste périmé en dernier. Une cuisson d'une autre semaine, ou du mercredi, ne sert que les
 * repas qui la suivent ; celle d'une autre semaine, si elle est encore bonne et fait un repas. Renvoie ce qui a été pris
 * et par ligne ; `rows` est mis à jour.
 */
export function takeCooked(rows: CookedRow[], recipe: CookedRecipe, quantity: number, meal: { date: IsoDate; week: IsoDate }): { taken: number; uses: { itemId: number; quantity: number }[] } {
  const rank = (r: CookedRow) => {
    const until = keepUntil(recipe, r.part, r.cookedOn);
    return until !== null && until < meal.date ? "2" : r.part === "freezer" ? "1" : `0${until}`;
  };
  const usable = rows
    .filter((r) => r.recipeId === recipe.id && r.left > 0 && ((r.week === meal.week && r.part !== "midweek") || r.cookedOn <= meal.date))
    .filter((r) => r.week === meal.week || (rank(r) !== "2" && !scrap(recipe, r.left)))
    .sort((a, b) => rank(a).localeCompare(rank(b)) || a.id - b.id);
  let rest = quantity;
  const uses: { itemId: number; quantity: number }[] = [];
  for (const r of usable) {
    const q = Math.min(r.left, rest);
    if (q <= 0) break;
    r.left -= q;
    rest -= q;
    uses.push({ itemId: r.id, quantity: q });
  }
  return { taken: quantity - rest, uses };
}

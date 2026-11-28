import { STARCH_INFO } from "./constants";
import type { WeekMenu } from "./menu";
import { STORE_LABELS, STORES, type Recipe } from "./recipe.schema";
import { normalizeText } from "./text";
import { isoWeekday, type IsoDate } from "./time";
import { MEAL_SLOTS, type MealSlot } from "./types";

export type Store = (typeof STORES)[number];
export type Starch = keyof typeof STARCH_INFO;
type RecipeWithId = Recipe & { id: number };

export interface Preparation {
  recipe: RecipeWithId;
  /** Nombre de repas athlète planifiés avec cette recette dans la semaine. */
  occurrences: number;
  /** Nombre de préparations = ⌈occurrences / yield_athlete_meals⌉ (supplément athlète, batch). */
  preparations: number;
  /**
   * Multiplicateur de la part famille selon les présents (voir `familyFactor`).
   * Absent : part famille × préparations (comportement historique).
   */
  familyFactor?: number;
}

/** Foyer (Réglages) : quantités selon les présents à chaque repas. */
export interface Household {
  adults: number;
  children: number;
  /** Part d'un enfant (une part adulte = 1). */
  childPortion: number;
  /** Jours (1 = lundi … 7 = dimanche) où les enfants déjeunent à la maison. */
  childrenLunchWeekdays: readonly number[];
}

export const DEFAULT_HOUSEHOLD: Household = { adults: 2, children: 2, childPortion: 0.8, childrenLunchWeekdays: [3, 6, 7] };

/** Poids du foyer complet (Athlète comprise) : 2 + 2 × 0,8 = 3,6. */
export const fullHouseholdWeight = (h: Household) => h.adults + h.children * h.childPortion;

/**
 * Poids d'une occurrence : Athlète 1 (toujours) + conjoint s'il est présent + enfants au dîner,
 * et au déjeuner les jours réglés (indépendamment du Bureau / Télétravail). Petit-déjeuner et
 * collation : Athlète seule.
 */
export function occurrenceWeight(h: Household, date: IsoDate, slot: MealSlot, partnerPresent: boolean): number {
  if (slot === "petit_dejeuner" || slot === "collation") return 1;
  const partner = partnerPresent ? Math.max(0, h.adults - 1) : 0;
  const kids = slot === "diner" || h.childrenLunchWeekdays.includes(isoWeekday(date)) ? h.children * h.childPortion : 0;
  return 1 + partner + kids;
}

/**
 * Part famille d'une recette sur la semaine = Σ poids des occurrences ÷ (foyer complet + yield − 1).
 * Une préparation nourrit le foyer complet une fois ET couvre `yield` repas Athlète (ex. dîner en
 * famille + boîte bureau du lendemain) : avec tout le monde présent, le résultat est identique à
 * l'historique (1 préparation) ; il baisse quand le conjoint ou les enfants sont absents.
 */
export function familyFactor(occurrences: readonly { slot: MealSlot; weight: number }[], h: Household, yieldMeals: number): number {
  const y = Math.max(1, yieldMeals);
  const divisor = fullHouseholdWeight(h) + y - 1;
  // Petit-déjeuner / collation (Athlète seule) : chaque occurrence consomme 1 / yield d'une préparation,
  // comme historiquement (ex. muffins : 4 collations = 1 fournée).
  return occurrences.reduce((s, o) => s + (o.slot === "dejeuner" || o.slot === "diner" ? o.weight / divisor : 1 / y), 0);
}

/** Préparations de la semaine : une préparation couvre `yield_athlete_meals` repas athlète. */
export function weekPreparations(
  menu: WeekMenu,
  recipes: readonly RecipeWithId[],
  household?: { household: Household; partnerPresent: (date: IsoDate, slot: MealSlot) => boolean },
): Preparation[] {
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const occ = new Map<number, { slot: MealSlot; weight: number }[]>();
  for (const [date, day] of Object.entries(menu))
    for (const slot of MEAL_SLOTS) {
      const id = day[slot]?.recipeId;
      if (id === null || id === undefined || !byId.has(id)) continue;
      const weight = household ? occurrenceWeight(household.household, date, slot, household.partnerPresent(date, slot)) : 1;
      occ.set(id, [...(occ.get(id) ?? []), { slot, weight }]);
    }
  return [...occ.entries()]
    .map(([id, weights]) => {
      const recipe = byId.get(id)!;
      const p: Preparation = { recipe, occurrences: weights.length, preparations: Math.ceil(weights.length / recipe.yield_athlete_meals) };
      if (household) p.familyFactor = familyFactor(weights, household.household, recipe.yield_athlete_meals);
      return p;
    })
    .sort((a, b) => a.recipe.slug.localeCompare(b.recipe.slug));
}

/** Besoins hebdo en féculents Lego cuits (part athlète) : somme des pesées déjeuner + dîner. */
export function starchNeeds(meals: readonly { starch: Starch | null; cookedG: number }[]): Map<Starch, number> {
  const out = new Map<Starch, number>();
  for (const m of meals) if (m.starch && m.cookedG > 0) out.set(m.starch, (out.get(m.starch) ?? 0) + m.cookedG);
  return out;
}

export const rawStarchG = (starch: Starch, cookedG: number) => cookedG / STARCH_INFO[starch].cookedPerRaw;

export interface ShoppingItem {
  key: string;
  name: string;
  quantity: number;
  unit: "g" | "ml" | "piece";
  store: Store;
  pantry: boolean;
  sources: string[];
}

export interface ShoppingGroup {
  store: Store;
  label: string;
  items: ShoppingItem[];
}

/** Arrondi d'achat : au-dessus, par 10 g / 10 ml, à la pièce. */
function roundUp(q: number, unit: ShoppingItem["unit"]): number {
  return unit === "piece" ? Math.ceil(q - 1e-9) : Math.ceil(q / 10 - 1e-9) * 10;
}

/**
 * Liste de courses : agrégation mathématique (part famille + part athlète) × préparations,
 * + féculents Lego crus, regroupée par enseigne dans l'ordre du parcours.
 */
export function buildShoppingList(input: {
  preparations: readonly Preparation[];
  starchCookedG: ReadonlyMap<Starch, number>;
}): ShoppingGroup[] {
  const items = new Map<string, ShoppingItem>();
  const add = (name: string, quantity: number, unit: ShoppingItem["unit"], store: Store, pantry: boolean, source: string) => {
    const key = `${normalizeText(name).replace(/\s+/g, " ")}|${unit}`;
    const it = items.get(key);
    if (it) {
      it.quantity += quantity;
      it.pantry &&= pantry;
      if (!it.sources.includes(source)) it.sources.push(source);
    } else items.set(key, { key, name, quantity, unit, store, pantry, sources: [source] });
  };

  for (const p of input.preparations)
    for (const ing of p.recipe.ingredients) {
      // Part famille selon les présents ; supplément athlète inchangé (× préparations).
      const factor = ing.scope === "famille" && p.familyFactor !== undefined ? p.familyFactor : p.preparations;
      add(ing.name, ing.quantity * factor, ing.unit, ing.store, ing.pantry, p.recipe.title);
    }

  for (const [starch, cooked] of input.starchCookedG) {
    const info = STARCH_INFO[starch];
    add(`${info.label} (Lego athlète)`, rawStarchG(starch, cooked), "g", info.store, false, `Féculents Lego : ${Math.round(cooked)} g cuits`);
  }

  return STORES.map((store) => ({
    store,
    label: STORE_LABELS[store],
    items: [...items.values()]
      .filter((i) => i.store === store)
      .map((i) => ({ ...i, quantity: roundUp(i.quantity, i.unit) }))
      .sort((a, b) => Number(a.pantry) - Number(b.pantry) || a.name.localeCompare(b.name, "fr")),
  })).filter((g) => g.items.length > 0);
}

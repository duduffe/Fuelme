import { STARCH_INFO } from "./constants";
import type { WeekMenu } from "./menu";
import { STORE_LABELS, STORES, type Recipe } from "./recipe.schema";
import { normalizeText } from "./text";
import { MEAL_SLOTS } from "./types";

export type Store = (typeof STORES)[number];
export type Starch = keyof typeof STARCH_INFO;
type RecipeWithId = Recipe & { id: number };

export interface Preparation {
  recipe: RecipeWithId;
  /** Nombre de repas athlète planifiés avec cette recette dans la semaine. */
  occurrences: number;
  /** Nombre de préparations = ⌈occurrences / yield_athlete_meals⌉. */
  preparations: number;
}

/** Préparations de la semaine : une préparation couvre `yield_athlete_meals` repas athlète. */
export function weekPreparations(menu: WeekMenu, recipes: readonly RecipeWithId[]): Preparation[] {
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const count = new Map<number, number>();
  for (const day of Object.values(menu))
    for (const slot of MEAL_SLOTS) {
      const id = day[slot]?.recipeId;
      if (id !== null && id !== undefined && byId.has(id)) count.set(id, (count.get(id) ?? 0) + 1);
    }
  return [...count.entries()]
    .map(([id, occurrences]) => {
      const recipe = byId.get(id)!;
      return { recipe, occurrences, preparations: Math.ceil(occurrences / recipe.yield_athlete_meals) };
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
    for (const ing of p.recipe.ingredients) add(ing.name, ing.quantity * p.preparations, ing.unit, ing.store, ing.pantry, p.recipe.title);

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

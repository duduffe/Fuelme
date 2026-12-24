import { OFFICE_EXTRA_BOX, STARCH_INFO } from "./constants";
import type { WeekMenu } from "./menu";
import { STORE_LABELS, STORES, type Recipe } from "./recipe.schema";
import { canonicalIngredient, canonicalLine, canonicalName, canonicalUnit } from "./ingredientCanon";
import { subtractStock, type CutId } from "./purchases";
import { de, normalizeText } from "./text";
import { addDays, isoWeekday, weekStart, type IsoDate } from "./time";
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
  /**
   * Multiplicateur de la viande (protéine principale) de la part famille : portions de viande des
   * présents ÷ assiettes de la fiche (voir `proteinFactor`). Absent : comme `familyFactor`.
   */
  proteinFactor?: number;
  /** Préparations couvrant les repas Athlète à la maison (supplément athlète). Absent : `preparations`. */
  athletePreparations?: number;
  /**
   * Repas servis (date, créneau, poids des présents) : répartition des bases par jour.
   * `useDate` : jour où le plat est préparé s'il diffère du repas (boîte bureau d'un plat
   * d'assemblage : assemblée la veille au soir) — les bases doivent être prêtes ce jour-là.
   * `meat` : portions de viande ; `athlete` : l'Athlète mange ce repas (absent : oui).
   */
  meals?: { date: IsoDate; slot: MealSlot; weight: number; useDate?: IsoDate; meat?: number; athlete?: boolean }[];
  /**
   * Part des invités (séjour ou repas invités) déjà comprise dans `familyFactor` / `proteinFactor` :
   * sert à la mention « pour le dîner de samedi » de la liste de courses.
   */
  guestShares?: { label: string; family: number; protein: number }[];
}

/** Foyer (Réglages) : quantités selon les présents à chaque repas. */
export interface Household {
  adults: number;
  children: number;
  /** Part d'un enfant (une part adulte = 1). */
  childPortion: number;
  /** Jours (1 = lundi … 7 = dimanche) où les enfants déjeunent à la maison. */
  childrenLunchWeekdays: readonly number[];
  /**
   * Portion de viande (protéine principale) d'un autre adulte et d'un enfant, en fraction de l'assiette
   * Athlète de la fiche (calée sur ~40 g de protéines, soit 150–190 g de viande crue).
   * Absents : `DEFAULT_MEAT_PORTIONS`.
   */
  adultMeatPortion?: number;
  childMeatPortion?: number;
}

/**
 * Viande : portion de chacun en fraction de l'assiette Athlète (≈ 40 g de protéines, ~170 g de viande crue).
 * Autre adulte : 1 (le conjoint, sportif, a les mêmes besoins que l'Athlète). Enfant de 10 ans : 0,5, soit
 * ≈ 85 g crus (65–70 g cuits, ~18 g de protéines) par repas ; l'OMS situe son besoin total à 0,91 g/kg/jour
 * (32 à 35 g pour 35 à 38 kg), et le repère français va de 50 g à 4–6 ans à ~100 g vers 11 ans. Réglable (Réglages → Foyer).
 */
export const DEFAULT_MEAT_PORTIONS = { adult: 1, child: 0.5 } as const;

export const DEFAULT_HOUSEHOLD = {
  adults: 2, children: 2, childPortion: 0.8, childrenLunchWeekdays: [3, 6, 7],
  adultMeatPortion: DEFAULT_MEAT_PORTIONS.adult, childMeatPortion: DEFAULT_MEAT_PORTIONS.child,
} satisfies Household;



/** Les enfants déjeunent-ils à la maison ce jour-là (Réglages) ? */
export const familyLunchDay = (h: Household, date: IsoDate) => h.children > 0 && h.childrenLunchWeekdays.includes(isoWeekday(date));

/** Poids du foyer complet (Athlète comprise) : 2 + 2 × 0,8 = 3,6. */
export const fullHouseholdWeight = (h: Household) => h.adults + h.children * h.childPortion;

/**
 * Poids d'une occurrence : Athlète 1 (toujours) + conjoint s'il est présent + enfants au dîner,
 * et au déjeuner les jours réglés (indépendamment du Bureau / Télétravail). Petit-déjeuner et
 * collation : Athlète seule.
 */
export function occurrenceWeight(h: Household, date: IsoDate, slot: MealSlot, partnerPresent: boolean, athletePresent = true): number {
  const athlete = athletePresent ? 1 : 0;
  if (slot === "petit_dejeuner" || slot === "collation") return athlete;
  const partner = partnerPresent ? Math.max(0, h.adults - 1) : 0;
  const kids = slot === "diner" || h.childrenLunchWeekdays.includes(isoWeekday(date)) ? h.children * h.childPortion : 0;
  return athlete + partner + kids;
}

/** Portions de viande d'une occurrence, en assiettes Athlète : mêmes présents que `occurrenceWeight`. */
export function occurrenceMeatWeight(h: Household, date: IsoDate, slot: MealSlot, partnerPresent: boolean, athletePresent = true): number {
  const athlete = athletePresent ? 1 : 0;
  if (slot === "petit_dejeuner" || slot === "collation") return athlete;
  const partner = partnerPresent ? Math.max(0, h.adults - 1) * (h.adultMeatPortion ?? DEFAULT_MEAT_PORTIONS.adult) : 0;
  const kids = slot === "diner" || h.childrenLunchWeekdays.includes(isoWeekday(date)) ? h.children * (h.childMeatPortion ?? DEFAULT_MEAT_PORTIONS.child) : 0;
  return athlete + partner + kids;
}

/**
 * Viande de la part famille sur la semaine = Σ portions de viande des présents ÷ assiettes de la fiche.
 * La part famille d'une fiche contient `servings` assiettes au dîner + (`yield` − 1) restes Athlète,
 * toutes de la taille de l'assiette Athlète (hors supplément) : diviser par ce nombre donne la viande
 * d'une assiette, multipliée par ce que chacun mange vraiment.
 */
export function proteinFactor(occurrences: readonly { slot: MealSlot; meat: number }[], servings: number, yieldMeals: number): number {
  const y = Math.max(1, yieldMeals);
  const divisor = Math.max(1, servings) + y - 1;
  return occurrences.reduce((s, o) => s + (o.slot === "dejeuner" || o.slot === "diner" ? o.meat / divisor : 1 / y), 0);
}

/**
 * Ligne « viande » (protéine principale) d'une fiche : ligne famille achetée chez le boucher, ou qui a
 * une ligne jumelle « supplément Athlète » du même nom (crevettes, jambon, base protéine…).
 */
export function isProteinLine(recipe: Pick<Recipe, "ingredients">, ing: Recipe["ingredients"][number]): boolean {
  if (ing.scope !== "famille") return false;
  if (ing.store === "ferme_collonges") return true;
  const k = normalizeText(ing.name);
  return recipe.ingredients.some((o) => o.scope === "athlete" && normalizeText(o.name) === k);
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
  household?: {
    household: Household;
    partnerPresent: (date: IsoDate, slot: MealSlot) => boolean;
    /** Athlète hors maison (déplacement) : sa part est retirée de ce repas. */
    athleteAway?: (date: IsoDate, slot: MealSlot) => boolean;
    /** Jour de Bureau : le déjeuner est une boîte, assemblée la veille au soir pour un plat d'assemblage. */
    officeDay?: (date: IsoDate) => boolean;
    /** Invités à ce repas (séjour, repas invités) : leur part s'ajoute à la part famille, jamais à l'Athlète. */
    guests?: (date: IsoDate, slot: MealSlot) => readonly { label: string; weight: number; meat: number }[];
  },
): Preparation[] {
  const byId = new Map(recipes.map((r) => [r.id, r]));
  type Guest = { label: string; weight: number; meat: number };
  const occ = new Map<number, { date: IsoDate; slot: MealSlot; weight: number; meat: number; athlete: boolean; guests: readonly Guest[] }[]>();
  for (const [date, day] of Object.entries(menu))
    for (const slot of MEAL_SLOTS) {
      const id = day[slot]?.recipeId;
      if (id === null || id === undefined || !byId.has(id)) continue;
      const away = household?.athleteAway?.(date, slot) ?? false;
      // Déplacement : seuls le dîner familial et le déjeuner des enfants (jours réglés) sont servis à la maison.
      if (away && slot !== "diner" && !(slot === "dejeuner" && familyLunchDay(household!.household, date))) continue;
      const guests = household?.guests?.(date, slot) ?? [];
      const weight = (household ? occurrenceWeight(household.household, date, slot, household.partnerPresent(date, slot), !away) : 1) + guests.reduce((s, g) => s + g.weight, 0);
      const meat = (household ? occurrenceMeatWeight(household.household, date, slot, household.partnerPresent(date, slot), !away) : 1) + guests.reduce((s, g) => s + g.meat, 0);
      occ.set(id, [...(occ.get(id) ?? []), { date, slot, weight, meat, athlete: !away, guests }]);
    }
  return [...occ.entries()]
    .map(([id, list]) => {
      const recipe = byId.get(id)!;
      const athleteMeals = list.filter((o) => o.athlete).length;
      // Portion en plus (boîte bureau au-delà du rendement d'un plat du batch) : la préparation est agrandie
      // au prorata (ex. 4 repas pour un rendement de 3 → × 1,33), on n'en lance pas une deuxième.
      const y = recipe.yield_athlete_meals;
      const enlarged = recipe.batch_cooking && list.every((o) => o.slot === "dejeuner" || o.slot === "diner") && athleteMeals > y && athleteMeals <= y + OFFICE_EXTRA_BOX;
      // Plat d'assemblage : fini à partir des bases du batch, hors batch.
      const assembled = recipe.batch_cooking === false && recipe.ingredients.some((i) => !!i.base);
      const athletePreparations = enlarged ? athleteMeals / y : Math.ceil(athleteMeals / y);
      // Batch : au moins une préparation dès qu'un repas est servi (ex. dîner familial pendant un déplacement).
      const p: Preparation = {
        recipe, occurrences: list.length, preparations: Math.ceil(list.length / recipe.yield_athlete_meals),
        meals: list.map(({ date, slot, weight, meat, athlete }) => ({
          date, slot, weight, meat, athlete,
          ...(slot === "dejeuner" && assembled && household?.officeDay?.(date) ? { useDate: addDays(date, -1) } : {}),
        })),
      };
      if (household) {
        p.familyFactor = familyFactor(list, household.household, recipe.yield_athlete_meals);
        p.proteinFactor = proteinFactor(list, recipe.servings_famille, recipe.yield_athlete_meals);
        p.athletePreparations = athletePreparations;
        // Invités : même calcul que la part famille, gardé à part pour la mention dans la liste de courses.
        const byLabel = new Map<string, { slot: MealSlot; weight: number; meat: number }[]>();
        for (const o of list) for (const g of o.guests) byLabel.set(g.label, [...(byLabel.get(g.label) ?? []), { slot: o.slot, weight: g.weight, meat: g.meat }]);
        if (byLabel.size)
          p.guestShares = [...byLabel.entries()].map(([label, gs]) => ({
            label,
            family: familyFactor(gs, household.household, recipe.yield_athlete_meals),
            protein: proteinFactor(gs, recipe.servings_famille, recipe.yield_athlete_meals),
          }));
        // Batch : préparations à cuire = au moins la part famille (arrondie) ou les repas Athlète.
        p.preparations = Math.max(1, enlarged ? 1 : athletePreparations, Math.ceil(p.familyFactor - 1e-9));
      }
      return p;
    })
    .filter((p) => p.occurrences > 0)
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
  /** Noté dans « Mon frigo » sans quantité comparable : à vérifier avant d'acheter. */
  fridge?: boolean;
  /** Part des invités comprise dans `quantity`, par repas ou séjour (« invités du dîner de samedi 26/12 »). */
  guests?: { label: string; quantity: number }[];
  /** Part à congeler en rentrant, par jour de cuisson (« dimanche ») : elle ne tiendrait pas crue jusque-là. */
  freeze?: { day: string; quantity: number }[];
}

export interface ShoppingGroup {
  store: Store;
  label: string;
  items: ShoppingItem[];
}

/** Clé d'un article de la liste de courses : nom normalisé + unité (agrégation, cases cochées, « Pas trouvé »). */
export const shoppingKey = (name: string, unit: ShoppingItem["unit"]) => `${normalizeText(canonicalName(name)).replace(/\s+/g, " ")}|${canonicalUnit(name, unit)}`;

/** Arrondi d'achat : au-dessus, par 10 g / 10 ml, à la pièce. */
export function roundUp(q: number, unit: ShoppingItem["unit"]): number {
  return unit === "piece" ? Math.ceil(q - 1e-9) : Math.ceil(q / 10 - 1e-9) * 10;
}

/** Quantité à peser en cuisine : celle de l'achat, sauf les petites (épices, miel, huile), au gramme. */
export const kitchenUp = (q: number, unit: ShoppingItem["unit"]): number => (unit !== "piece" && q < 20 ? Math.ceil(q - 1e-9) : roundUp(q, unit));

/** Multiplicateur d'un ingrédient : part famille × facteur foyer, supplément athlète × préparations Athlète. */
export function ingredientFactor(p: Preparation, scope: "famille" | "athlete", protein = false): number {
  if (scope === "athlete") return p.athletePreparations ?? p.preparations;
  return (protein ? p.proteinFactor : undefined) ?? p.familyFactor ?? p.preparations;
}

/** Multiplicateur d'une ligne de la fiche (la viande de la part famille suit les portions de viande des présents). */
export const lineFactor = (p: Preparation, ing: Recipe["ingredients"][number]) => ingredientFactor(p, ing.scope, isProteinLine(p.recipe, ing));

/** Quantités à cuire d'un plat (batch) : les mêmes que celles de la liste de courses. */
export function preparationIngredients(p: Preparation): { name: string; quantity: number; unit: ShoppingItem["unit"]; scope: "famille" | "athlete" }[] {
  return p.recipe.ingredients
    .map((ing) => {
      // Ligne tirée d'une base : grammes cuits à prélever sur la base préparée au batch.
      const l = ing.base ? { name: `${ing.name} (base cuite)`, quantity: ing.quantity, unit: ing.unit } : canonicalLine(ing.name, ing.quantity, ing.unit, true);
      return { name: l.name, unit: l.unit, scope: ing.scope, quantity: kitchenUp(l.quantity * lineFactor(p, ing), l.unit) };
    })
    .filter((i) => i.quantity > 0);
}

const WEEKDAYS = ["", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
/** « mercredi » avant « samedi 13 » : les jours d'une même semaine. */
const byDay = (a: { day: string }, b: { day: string }): number => WEEKDAYS.indexOf(a.day.split(" ")[0]!) - WEEKDAYS.indexOf(b.day.split(" ")[0]!);
/** Viande fraîche d'une cuisson du jour : elle tient 3 jours au réfrigérateur après les courses (2 à 3 jours pour la volaille crue). */
const FRESH_MEAT_FRIDGE_DAYS = 3;
/** Premier jour dont la viande se congèle en rentrant des courses : le mercredi, pour des courses le samedi. */
export const freezeFrom = (shoppedOn: IsoDate): IsoDate => addDays(shoppedOn, FRESH_MEAT_FRIDGE_DAYS + 1);
/** Cuisson du jour à la viande fraîche : congelée en rentrant des courses si elle est servie à partir de `freezeFrom`. */
export const usesFreshMeat = (r: Pick<Recipe, "batch_cooking" | "kind" | "ingredients">): boolean =>
  r.batch_cooking === false && r.kind !== "base" && r.ingredients.some((i) => i.store === "ferme_collonges" && !i.base);
/**
 * Cuisson du jour servie trop tard pour que sa viande fraîche attende au réfrigérateur → « à congeler » en rentrant des
 * courses (`toFreeze`), et rappel de sortie du congélateur la veille au soir (`eveningTasks`). `from` : voir
 * `freezeFrom`, le mercredi par défaut. Renvoie le jour à écrire sur le sachet, ou `null` : « jeudi », mais « dimanche 10 »,
 * parce que le samedi des courses, « dimanche » serait demain.
 */
export function freezeDay(p: Pick<Preparation, "meals"> & { recipe: Pick<Recipe, "batch_cooking"> }, from?: IsoDate): string | null {
  if (p.recipe.batch_cooking !== false || !p.meals?.length) return null;
  const first = p.meals.map((m) => m.date).sort()[0]!;
  const day = isoWeekday(first);
  return first >= (from ?? freezeFrom(addDays(weekStart(first), -2))) ? `${WEEKDAYS[day]}${day >= 6 ? ` ${Number(first.slice(8))}` : ""}` : null;
}

/** Besoin d'une base du batch sur la semaine (voir `baseNeeds` dans `bases.ts`). */
export interface BaseNeedLike {
  base: Pick<Recipe, "title" | "ingredients">;
  /** Multiplicateur des ingrédients de la base (grammes cuits nécessaires ÷ rendement cuit). */
  factor: number;
  cookedG: number;
  /** Dont grammes cuits au mini-batch du mercredi. */
  midweekG?: number;
}

/**
 * Liste de courses : agrégation mathématique (part famille + part athlète) × préparations,
 * + féculents Lego crus, regroupée par enseigne dans l'ordre du parcours.
 */
export function buildShoppingList(input: {
  preparations: readonly Preparation[];
  starchCookedG: ReadonlyMap<Starch, number>;
  /** Bases du batch : leurs ingrédients crus, à la place des lignes « base » des plats. */
  bases?: readonly BaseNeedLike[];
  /** Hors fiches : crudités des entrées, huile à cru, Clear Whey, compotes (voir `weekExtras`). */
  extras?: readonly { name: string; quantity: number; unit: ShoppingItem["unit"]; store: Store; pantry: boolean; source: string }[];
  /** Viande déjà achetée (« J'ai acheté ») : grammes crus par morceau, retirés des articles du même morceau. */
  stock?: ReadonlyMap<CutId, number>;
  /** Quantités non arrondies à l'achat (ce qu'un repas consomme vraiment). */
  exact?: boolean;
  /** Premier jour dont la viande se congèle (voir `freezeFrom`). */
  freezeFrom?: IsoDate;
  /** Courses d'un autre jour que le samedi : tout s'achète au supermarché. */
  oneStore?: boolean;
}): ShoppingGroup[] {
  const round = input.exact ? (q: number) => q : roundUp;
  const items = new Map<string, ShoppingItem>();
  const add = (rawName: string, rawQuantity: number, rawUnit: ShoppingItem["unit"], rawStore: Store, inPantry: boolean, source: string, more: { guest?: string; freeze?: { day: string; share: number } | null } = {}) => {
    // Forme d'achat unique : jamais le même produit sous deux noms ni dans deux magasins.
    const known = canonicalIngredient(rawName, rawStore).store;
    const store = input.oneStore && known !== "en_ligne" ? "gms" : known;
    // Whey et barres se commandent d'avance : à vérifier au placard, pas à chercher en magasin.
    const pantry = inPantry || store === "en_ligne";
    const { name, quantity, unit } = canonicalLine(rawName, rawQuantity, rawUnit);
    const key = shoppingKey(name, unit);
    const it = items.get(key) ?? { key, name, quantity: 0, unit, store, pantry, sources: [] };
    items.set(key, it);
    it.quantity += quantity;
    it.pantry &&= pantry;
    if (!it.sources.includes(source)) it.sources.push(source);
    if (more.guest) {
      it.guests ??= [];
      const g = it.guests.find((x) => x.label === more.guest);
      if (g) g.quantity += quantity;
      else it.guests.push({ label: more.guest, quantity });
    }
    if (more.freeze && more.freeze.share > 0) {
      const { day, share } = more.freeze;
      it.freeze ??= [];
      const f = it.freeze.find((x) => x.day === day);
      if (f) f.quantity += quantity * share;
      else it.freeze.push({ day, quantity: quantity * share });
    }
  };

  for (const p of input.preparations)
    for (const ing of p.recipe.ingredients) {
      // Ligne tirée d'une base : rien à acheter (les ingrédients de la base sont ajoutés plus bas).
      if (ing.base) continue;
      // Part famille selon les présents ; supplément athlète inchangé (× préparations).
      const source = p.recipe.title;
      const day = ing.store === "ferme_collonges" ? freezeDay(p, input.freezeFrom) : null;
      const freeze = day ? { day, share: 1 } : null;
      const total = ing.quantity * lineFactor(p, ing);
      // Invités : leur part est ajoutée avec la mention du repas (« pour le dîner de samedi »).
      const protein = isProteinLine(p.recipe, ing);
      const shares = ing.scope === "famille" ? (p.guestShares ?? []).map((g) => ({ label: g.label, q: ing.quantity * (protein ? g.protein : g.family) })) : [];
      const guestQ = shares.reduce((s, g) => s + g.q, 0);
      if (total - guestQ > 1e-9 || shares.length === 0) add(ing.name, total - guestQ, ing.unit, ing.store, ing.pantry, source, { freeze });
      for (const g of shares) if (g.q > 0) add(ing.name, g.q, ing.unit, ing.store, ing.pantry, `${p.recipe.title} — pour les ${g.label}`, { guest: g.label, freeze });
    }
  for (const b of input.bases ?? [])
    for (const ing of b.base.ingredients)
      add(ing.name, ing.quantity * b.factor, ing.unit, ing.store, ing.pantry, `Base : ${b.base.title} (${formatQuantity(b.cookedG, "g")} cuits${b.midweekG ? `, dont ${formatQuantity(b.midweekG, "g")} au mini-batch de mercredi` : ""})`,
        // Cuite au mini-batch du mercredi : elle attend au congélateur aussi.
        { freeze: ing.store === "ferme_collonges" && b.midweekG ? { day: "mercredi", share: b.midweekG / b.cookedG } : null });

  for (const [starch, cooked] of input.starchCookedG) {
    const info = STARCH_INFO[starch];
    add(`${info.label.replace(/\s*\([^)]*\)/g, "")} (pour une personne)`, rawStarchG(starch, cooked), "g", info.store, false, `Féculents Lego : ${Math.round(cooked)} g cuits`);
  }

  for (const e of input.extras ?? []) add(e.name, e.quantity, e.unit, e.store, e.pantry, e.source);

  // Déjà acheté : l'article ne garde que le reste à acheter (rien s'il est couvert).
  const remaining = input.stock?.size
    ? subtractStock([...items.values()], input.stock)
        .map(({ item, covered }) => (covered > 0 ? { ...item, sources: [...item.sources, `Déjà acheté : ${formatQuantity(roundUp(covered, "g"), "g")} (Mon frigo)`] } : item))
        .filter((i) => i.quantity > 0.5)
    : [...items.values()];

  return STORES.map((store) => ({
    store,
    label: STORE_LABELS[store],
    items: remaining
      .filter((i) => i.store === store)
      .map((i) => ({ ...i, quantity: round(i.quantity, i.unit), 
        ...(i.guests ? { guests: i.guests.map((g) => ({ ...g, quantity: roundUp(g.quantity, i.unit) })) } : {}),
        // Une partie déjà achetée : jamais plus à congeler que ce qui est encore à acheter.
        ...(i.freeze ? { freeze: i.freeze.map((f) => ({ ...f, quantity: roundUp(Math.min(f.quantity, i.quantity), i.unit) })).sort(byDay) } : {}),
      }))
      .sort((a, b) => Number(a.pantry) - Number(b.pantry) || a.name.localeCompare(b.name, "fr")),
  })).filter((g) => g.items.length > 0);
}

/** Quantité lisible : « 600 g », « 1,14 kg », « 2 pc ». */
export function formatQuantity(q: number, unit: ShoppingItem["unit"]): string {
  if (unit === "piece") return `${q} pc`;
  return q >= 1000 ? `${(q / 1000).toLocaleString("fr-FR")} ${unit === "g" ? "kg" : "L"}` : `${q} ${unit}`;
}

interface ListMarks { checked: readonly string[]; home?: readonly string[]; missing?: readonly string[]; restock?: readonly string[] }

/**
 * Ce qui reste à acheter, par enseigne : hors « Déjà à la maison », « Dans le chariot », « Pas trouvé », et fonds de placard
 * sauf ceux notés « Il en manque » (`restock`).
 */
export function leftToBuy(groups: readonly ShoppingGroup[], marks: ListMarks): ShoppingGroup[] {
  const skip = new Set([...marks.checked, ...(marks.home ?? []), ...(marks.missing ?? [])]);
  const restock = new Set(marks.restock);
  return groups.map((g) => ({ ...g, items: g.items.filter((i) => (!i.pantry || restock.has(i.key)) && !skip.has(i.key)) })).filter((g) => g.items.length > 0);
}

/**
 * Export de ce qui reste à acheter. Une ligne par article, préfixée par l'enseigne (Raccourci Apple « Rappels » :
 * une ligne = un rappel).
 */
export const shoppingExport = (groups: readonly ShoppingGroup[], marks: ListMarks): string[] =>
  leftToBuy(groups, marks).flatMap((g) => g.items.map((i) => `[${g.label}] ${i.name} — ${formatQuantity(i.quantity, i.unit)}`));

/** « filets de poulet : 970 g », « citron : 4 ». */
export const itemLine = (i: Pick<ShoppingItem, "name" | "quantity" | "unit">): string => `${i.name} : ${i.unit === "piece" ? i.quantity : formatQuantity(i.quantity, i.unit)}`;

/** À congeler en rentrant des courses : la viande cuite plus tard dans la semaine, jour après jour (« 400 g de filets de poulet (dimanche 10) »). */
export const toFreeze = (groups: readonly ShoppingGroup[]): string[] =>
  groups.flatMap((g) => g.items.flatMap((i) => (i.freeze ?? []).map((f) => ({ day: f.day, text: `${formatQuantity(f.quantity, i.unit)} ${de(i.name)} (${f.day})` }))))
    .sort(byDay).map((f) => f.text);
export const freezeText = (freeze: readonly string[]): string => `En rentrant, mets au congélateur${freeze.length > 1 ? ", un sachet par jour" : ""} : ${freeze.join(", ")}.`;

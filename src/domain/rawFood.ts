import { meatCutsOf, sameProduct, type FridgeUnit } from "./fridge";
import { basesBySlug, cutById, PANTRY_MIN_LEFT_G, SOS_IDEA_MAX_MIN, type CutId } from "./purchases";
import type { Recipe } from "./recipe.schema";
import { normalizeText } from "./text";
import { addDays, type IsoDate } from "./time";
import type { MealSlot } from "./types";

/**
 * « Reste à cuisiner » : viande et poisson crus encore là, depuis quand, et le repas qui les attend. Fonctions
 * pures : les quantités restantes (achats et « Mon frigo ») sont calculées par le service.
 */

/** Viande crue : 2 à 3 jours au réfrigérateur (cadre Riché) ; au-delà, la congeler en rentrant. */
export const RAW_FRIDGE_DAYS = 2;
const FISH_RE = /\b(poissons?|colin|cabillaud|merlu|lieu|saumon|truite|thon|sole|dorade|bar|maquereaux?|sardines?|crevettes?|gambas|moules?|bulots|calamars?|noix de saint[- ]jacques)\b/;
/** Se mange tel quel, déjà cuit ou en conserve. */
const READY_RE = /\b(jambon|cuite?s?|fumee?s?|boite|conserve|au naturel|restes?|surimi)\b/;

/** Viande ou poisson cru (gnocchi et quenelles compris), à cuire avant de le manger. */
export function isRawProtein(name: string): boolean {
  const n = normalizeText(name);
  return !READY_RE.test(n) && (meatCutsOf(name).length > 0 || FISH_RE.test(n));
}

/** Une entrée de « Mon frigo » ou un achat pesé, quantité restante. */
export interface RawSource {
  kind: "food" | "purchase";
  id: number;
  name: string;
  /** Morceau connu (achat pesé). */
  cut?: CutId;
  quantity: number | null;
  unit: FridgeUnit | null;
  since: IsoDate;
  /** Semaine de menu d'un achat pesé. */
  week?: IsoDate;
  /** Vient de la liste de courses : « Range les courses » a mis au congélateur ce qui se cuisine plus tard. */
  listed?: boolean;
}

export interface RawFood {
  label: string;
  cut: CutId | null;
  /** Total restant ; `null` : au moins une quantité inconnue. */
  quantity: number | null;
  unit: FridgeUnit | null;
  /** Le plus ancien. */
  since: IsoDate;
  /** Viande gardée crue plus de 2 jours, sauf celle de la liste qu'un repas attend : à cuisiner ou à congeler. */
  late: boolean;
  sources: RawSource[];
  planned: { date: IsoDate; slot: MealSlot; title: string }[];
}

type RawRecipe = Pick<Recipe, "slug" | "title" | "ingredients"> & { id: number; kind?: Recipe["kind"] };
const uses = (r: Pick<RawRecipe, "ingredients"> | undefined, f: Pick<RawFood, "label" | "cut">) =>
  !!r?.ingredients.some((i) => !i.base && sameProduct(f.cut ? cutById(f.cut)!.label : f.label, i.name, f.cut ?? undefined));

/**
 * Viande et poisson crus, le plus ancien d'abord. Le même morceau venu de plusieurs achats fait une seule ligne.
 * `meals` : repas à venir pas encore mangés ni cuisinés.
 */
export function rawFoods(input: { sources: readonly RawSource[]; meals: readonly { date: IsoDate; slot: MealSlot; recipe: RawRecipe }[]; recipes: readonly RawRecipe[]; today: IsoDate }): RawFood[] {
  const groups = new Map<string, RawFood>();
  for (const s of input.sources) {
    if (!(s.cut ? s.cut !== "jambon" : isRawProtein(s.name)) || (s.quantity !== null && s.quantity <= 0)) continue;
    const cuts = s.cut ? [s.cut] : meatCutsOf(s.name);
    const cut = cuts.length === 1 ? cuts[0]! : null;
    const key = `${cut ?? normalizeText(s.name)}|${s.unit}`;
    const prev = groups.get(key);
    if (!prev) {
      groups.set(key, { label: cut ? cutById(cut)!.label : s.name, cut, quantity: s.quantity, unit: s.unit, since: s.since, late: false, sources: [s], planned: [] });
      continue;
    }
    prev.quantity = prev.quantity === null || s.quantity === null ? null : prev.quantity + s.quantity;
    if (s.since < prev.since) prev.since = s.since;
    prev.sources.push(s);
  }
  const bases = basesBySlug(input.recipes);
  const needs = (r: RawRecipe, f: RawFood) => uses(r, f) || r.ingredients.some((i) => i.base && uses(bases.get(i.base) as RawRecipe | undefined, f));
  return [...groups.values()].map((f) => {
    const planned = input.meals.filter((m) => needs(m.recipe, f)).map((m) => ({ date: m.date, slot: m.slot, title: m.recipe.title }));
    const meat = f.cut ? !cutById(f.cut)?.group : meatCutsOf(f.label).length > 0;
    return { ...f, planned, late: meat && addDays(f.since, RAW_FRIDGE_DAYS) < input.today && !(planned.length > 0 && f.sources.every((s) => s.listed)) };
  }).sort((a, b) => a.since.localeCompare(b.since) || a.label.localeCompare(b.label, "fr"));
}

/** Recettes les plus rapides (35 min au plus) pour cuisiner cet aliment maintenant. */
export function quickIdeas<T extends RawRecipe & { prep_active_min: number; temps_cuisson_autonome_min: number; retired?: string | null }>(food: RawFood, recipes: readonly T[], max = 3): T[] {
  if (food.unit === "g" && food.quantity !== null && food.quantity < PANTRY_MIN_LEFT_G) return [];
  const minutes = (r: T) => r.prep_active_min + r.temps_cuisson_autonome_min;
  return recipes.filter((r) => r.kind !== "base" && !r.retired && minutes(r) <= SOS_IDEA_MAX_MIN && uses(r, food))
    .sort((a, b) => minutes(a) - minutes(b) || a.slug.localeCompare(b.slug)).slice(0, max);
}

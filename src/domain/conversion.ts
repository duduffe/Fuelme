import type { Recipe, RecipeInput } from "./recipe.schema";
import { normalizeText } from "./text";

/**
 * Conversion d'une recette de l'Athlète en plat d'assemblage (étape 6 bis) : les lignes d'ingrédients
 * déjà cuits qui correspondent à une base du batch (poulet rôti, légumes vapeur, sauce tomate…) sont
 * proposées pour être prises sur cette base. Rien n'est converti sans son accord.
 *
 * Plats de déjeuner / dîner seulement ; charcuterie exclue (saucisse, bacon, jambon…).
 * Seules les lignes **déjà cuites** sont proposées (la quantité reste en grammes cuits, sans
 * conversion cru → cuit) ; une ligne crue (« filets de poulet ») reste un ingrédient à acheter.
 */
export interface ConversionSuggestion {
  /** Indice de la ligne d'ingrédient. */
  index: number;
  ingredient: string;
  /** Grammes cuits pris sur la base (ml de sauce comptés comme des grammes). */
  quantity: number;
  /** Ligne « part Athlète » (supplément) plutôt que famille. */
  athlete: boolean;
  base: string;
  baseTitle: string;
}

type Base = Pick<Recipe, "slug" | "title" | "kind" | "base_type" | "protein_main" | "appliance" | "egg_status" | "ingredients">;
type Convertible = Pick<Recipe, "kind" | "egg_status" | "ingredients" | "slots">;

/** Charcuterie : jamais une base de viande cuite. */
const CHARCUTERIE = /\b(saucisses?|saucissons?|bacon|lardons?|jambons?|chorizo|merguez|chipolatas?|knacks?|pates?|rillettes?)\b/;
const COOKED = "(cuite?s?|rotie?s?|grillee?s?|effilochee?s?|precuite?s?|confite?s?|braisee?s?)";
const PROTEIN_WORDS: Partial<Record<Recipe["protein_main"], string>> = { poulet: "(poulet|volaille)", dinde: "dinde", porc: "porc", boeuf: "boeuf" };
const VEG_COOKED = /\b(vapeur|cuite?s?|precuite?s?|fondante?s?)\b/;
const WOK = /\b(wok|sautee?s?|poelee?s?)\b/;
/** Mots qui terminent le nom d'un légume dans une ligne de base (« carottes en rondelles surgelées »). */
const VEG_TAIL = /\s(en|extra|surgelee?s?|fins?|frais|fraiche?s?|bio)\b.*$/;
const SAUCE_NOISE = new Set(["sauce", "base", "maison", "legere", "a", "l", "la", "le", "les", "de", "du", "des", "et", "au", "aux", "a", "creme", "rouges", "fume", "sans", "fromage"]);

const singularRe = (phrase: string) =>
  phrase
    .split(" ")
    .filter(Boolean)
    .map((w) => `${w.replace(/(s|x)$/, "")}(s|x)?`)
    .join(" ");

/** Expressions qui reconnaissent une ligne d'ingrédient prise sur la base. */
function matcherOf(b: Base): ((name: string) => boolean) | null {
  if (b.base_type === "proteine") {
    const p = PROTEIN_WORDS[b.protein_main];
    if (!p) return null;
    // « poulet rôti », « blanc de poulet cuit », « restes de poulet » ; jamais « rôti de dinde » (cru).
    const re = new RegExp(`\\b${p}\\b.*\\b${COOKED}\\b|\\brestes? de( la| du)? ${p}\\b`);
    const effiloche = b.protein_main === "porc" ? /\bporc\b.*\beffiloche/ : null;
    return (n) => !CHARCUTERIE.test(n) && (re.test(n) || (effiloche?.test(n) ?? false));
  }
  if (b.base_type === "legume") {
    const wok = b.appliance === "wok_inox" || /\bwok\b/.test(normalizeText(b.title));
    const vegs = b.ingredients.map((i) => normalizeText(i.name).replace(VEG_TAIL, "").trim()).filter((v) => v.length >= 3);
    const vegRe = vegs.length ? new RegExp(`\\b(${vegs.map(singularRe).join("|")})\\b`) : null;
    return (n) => {
      const generic = /\blegumes?\b/.test(n);
      if (wok) return (generic || !!vegRe?.test(n)) && WOK.test(n);
      return (generic || !!vegRe?.test(n)) && VEG_COOKED.test(n) && !WOK.test(n);
    };
  }
  // Sauce : « sauce tomate », « sauce barbecue / bbq », « pesto ».
  const title = normalizeText(b.title).replace(/\(.*?\)/g, " ");
  if (/\bpesto\b/.test(title)) return (n) => /\bpesto\b/.test(n);
  const key = title.split(/[^a-z]+/).find((w) => w.length >= 3 && !SAUCE_NOISE.has(w));
  if (!key) return null;
  const keyRe = key === "barbecue" ? "(barbecue|bbq)" : singularRe(key);
  const re = new RegExp(`\\bsauce\\b.*\\b${keyRe}\\b`);
  return (n) => re.test(n) && !/\bsoja\b/.test(n);
}

/** Lignes de la recette que l'on peut prendre sur une base du batch (une base par ligne, la première qui convient). */
export function conversionSuggestions(recipe: Convertible, bases: readonly Base[]): ConversionSuggestion[] {
  // Plats de midi / soir seulement (les petites prises Athlète ne sont pas des plats d'assemblage).
  if (recipe.kind === "base" || !recipe.slots.some((s) => s === "dejeuner" || s === "diner")) return [];
  const usable = bases
    .filter((b) => b.kind === "base" && (recipe.egg_status === "athlete_seule" || b.egg_status !== "athlete_seule"))
    .map((b) => ({ b, match: matcherOf(b) }))
    .filter((x): x is { b: Base; match: (n: string) => boolean } => x.match !== null);
  const out: ConversionSuggestion[] = [];
  recipe.ingredients.forEach((ing, index) => {
    if (ing.base || (ing.unit !== "g" && ing.unit !== "ml")) return;
    const name = normalizeText(ing.name).replace(/[-_'’]+/g, " ");
    const hit = usable.find((u) => u.match(name));
    if (hit) out.push({ index, ingredient: ing.name, quantity: ing.quantity, athlete: ing.scope === "athlete", base: hit.b.slug, baseTitle: hit.b.title });
  });
  return out;
}

/**
 * Recette convertie : les lignes choisies deviennent des lignes base (grammes cuits, rien à acheter) et
 * le plat devient un plat d'assemblage (`batch_cooking: false`, fini le soir ou la veille pour la boîte).
 */
export function applyConversion<T extends Recipe>(recipe: T, chosen: readonly ConversionSuggestion[]): RecipeInput {
  const byIndex = new Map(chosen.map((s) => [s.index, s]));
  const { id: _id, ...rest } = recipe as T & { id?: number };
  return {
    ...rest,
    batch_cooking: chosen.length > 0 ? false : recipe.batch_cooking,
    ingredients: recipe.ingredients.map((ing, i) => {
      const s = byIndex.get(i);
      return s ? { ...ing, quantity: s.quantity, unit: "g" as const, pantry: false, base: s.base } : ing;
    }),
  };
}

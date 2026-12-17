import { normalizeText } from "./text";
import type { IsoDate } from "./time";
import { MEAL_SLOTS, type MealSlot } from "./types";

/**
 * « J'ai acheté » : viandes achetées (promos du boucher, courses du conjoint) qui guident le menu.
 * Fonctions pures : le menu met en avant les plats qui utilisent ces achats, la liste de courses
 * retire ce qui est déjà acheté, la page « J'ai acheté » montre où chaque achat est prévu.
 */

export interface MeatCut {
  id: string;
  label: string;
  /** Poids proposé par défaut à la saisie (g, cru). */
  defaultG: number;
  /** Reconnaît le morceau dans le nom d'un ingrédient (texte normalisé : minuscules, sans accents). */
  re: RegExp;
  /**
   * Plats proposés seulement quand le morceau a été acheté (cadre Riché : pas de saucisses en courses
   * ordinaires ; elles ne viennent au menu que si on en a déjà).
   */
  onlyWhenBought?: boolean;
  /** Mise en garde affichée sur l'achat (ex. allergie du conjoint). */
  warning?: string;
  /** Rayon du formulaire : boucher (défaut) ou autres produits (charcuterie, traiteur, frais). */
  group?: "autres";
}

/** Morceaux reconnus, dans l'ordre de test (le premier qui correspond l'emporte). */
export const MEAT_CUTS: readonly MeatCut[] = [
  { id: "cuisses_poulet", label: "Cuisses de poulet", defaultG: 1200, re: /\b(hauts? de )?cuisses? de poulet\b|\bpilons? de poulet\b/ },
  { id: "roti_volaille_farci", label: "Rôti de volaille farci", defaultG: 1200, re: /\brotis? de volaille\b|\bvolailles? farcie?s?\b/,
    warning: "La farce peut contenir de l'œuf (liant) : vérifier l'étiquette à chaque achat, la recette est servie au conjoint." },
  { id: "poulet", label: "Filets, escalopes de poulet", defaultG: 1000, re: /\b(filets?|blancs?|aiguillettes?|escalopes?) de poulet\b/ },
  { id: "roti_dinde", label: "Rôti de dinde", defaultG: 1000, re: /\brotis? (de filet )?de dinde\b/ },
  { id: "dinde", label: "Dinde (escalopes, hachée, sauté)", defaultG: 1000, re: /\b(escalopes?|filets?|saute) de dinde\b|\bdinde hachee\b/ },
  { id: "roti_boeuf", label: "Rôti de bœuf", defaultG: 1000, re: /\brotis? de boeuf\b/ },
  { id: "boeuf_hache", label: "Bœuf haché", defaultG: 800, re: /\b(steaks?|boeuf) haches?\b/ },
  { id: "boeuf_braiser", label: "Bœuf à braiser", defaultG: 1000, re: /\bboeuf a braiser\b|\bpaleron\b|\bjoues? de boeuf\b/ },
  { id: "boeuf_griller", label: "Rumsteck, bavette", defaultG: 800, re: /\brumsteck\b|\bbavettes?\b|\bfaux[- ]filets?\b/ },
  { id: "roti_porc", label: "Rôti de porc", defaultG: 1000, re: /\brotis? de porc\b/ },
  { id: "filet_mignon", label: "Filet mignon de porc", defaultG: 1000, re: /\bfilets? mignons?\b/ },
  { id: "saute_porc", label: "Sauté de porc, échine", defaultG: 1000, re: /\bsaute de porc\b|\bechine\b/ },
  { id: "saucisses", label: "Saucisses", defaultG: 800, re: /\bsaucisses?\b/, onlyWhenBought: true },
  { id: "andouillettes", label: "Andouillettes", defaultG: 600, re: /\bandouillettes?\b/, onlyWhenBought: true },
  { id: "jambon", label: "Jambon blanc", defaultG: 300, re: /\bjambon\b/, group: "autres" },
  { id: "gnocchi", label: "Gnocchi", defaultG: 500, re: /\bgnocchis?\b/, group: "autres" },
  { id: "quenelles", label: "Quenelles", defaultG: 400, re: /\bquenelles?\b/, group: "autres" },
];

export type CutId = string;
const CUT_BY_ID = new Map(MEAT_CUTS.map((c) => [c.id, c]));
export const cutById = (id: CutId): MeatCut | undefined => CUT_BY_ID.get(id);

/** Morceau reconnu dans un nom d'ingrédient (`null` sinon). */
export function cutOfName(name: string): MeatCut | null {
  const n = normalizeText(name);
  return MEAT_CUTS.find((c) => c.re.test(n)) ?? null;
}

/** Ce dont les calculs ont besoin d'une recette. */
export interface CutRecipe {
  id: number;
  kind?: string;
  servings_famille?: number;
  yield_athlete_meals?: number;
  ingredients?: readonly { name?: string; quantity?: number; unit?: string; scope?: string; base?: string | null }[];
}

/** Bases du batch par slug (plats d'assemblage : la viande vient de la base protéine). */
export type BaseLookup = ReadonlyMap<string, Pick<CutRecipe, "ingredients">>;

/** Bases d'un catalogue, par slug. */
export function basesBySlug<T extends { slug: string; kind?: string }>(recipes: readonly T[]): Map<string, T> {
  return new Map(recipes.filter((r) => r.kind === "base").map((r) => [r.slug, r]));
}

/** Morceau acheté directement par la fiche : le premier ingrédient (hors base) dont le nom est un morceau reconnu. */
function directCut(r: Pick<CutRecipe, "ingredients"> | undefined): MeatCut | null {
  for (const i of r?.ingredients ?? []) {
    if (i.base || !i.name) continue;
    const c = cutOfName(i.name);
    if (c) return c;
  }
  return null;
}

/**
 * Morceau principal d'une recette : celui de la fiche, sinon celui de sa base protéine (plat d'assemblage :
 * « poulet cuit (base) » vient des filets de poulet de la base).
 */
export function recipeCut(r: Pick<CutRecipe, "ingredients"> | undefined, bases?: BaseLookup): MeatCut | null {
  const own = directCut(r);
  if (own || !bases) return own;
  for (const i of r?.ingredients ?? []) {
    const c = i.base ? directCut(bases.get(i.base)) : null;
    if (c) return c;
  }
  return null;
}

/** Tous les produits « J'ai acheté » d'une recette (fiche, puis bases protéine), sans doublon. */
export function recipeCuts(r: Pick<CutRecipe, "ingredients"> | undefined, bases?: BaseLookup): MeatCut[] {
  const out = new Map<string, MeatCut>();
  for (const i of r?.ingredients ?? []) {
    const c = i.base ? (bases ? directCut(bases.get(i.base)) : null) : i.name ? cutOfName(i.name) : null;
    if (c && !out.has(c.id)) out.set(c.id, c);
  }
  return [...out.values()];
}

/** Assiette Athlète de viande crue quand la fiche ne permet pas de la calculer (≈ 40 g de protéines). */
export const ATHLETE_PLATE_RAW_G = 170;

/**
 * Viande crue d'un repas principal, en grammes : assiette de la fiche (part famille ÷ assiettes) × portions
 * de viande des présents (Réglages → Foyer), plus le supplément Athlète du repas.
 */
export function mealMeatG(r: CutRecipe, plates: number, bases?: BaseLookup, only?: CutId): number {
  const cut = only ? (recipeCuts(r, bases).find((c) => c.id === only) ?? null) : recipeCut(r, bases);
  if (!cut) return 0;
  const lines = (r.ingredients ?? []).filter((i) => !i.base && i.unit === "g" && !!i.name && cutOfName(i.name)?.id === cut.id);
  const fam = lines.filter((i) => i.scope !== "athlete").reduce((s, i) => s + (i.quantity ?? 0), 0);
  const ath = lines.filter((i) => i.scope === "athlete").reduce((s, i) => s + (i.quantity ?? 0), 0);
  const y = Math.max(1, r.yield_athlete_meals ?? 1);
  const plate = fam > 0 ? fam / (Math.max(1, r.servings_famille ?? 4) + y - 1) : ATHLETE_PLATE_RAW_G;
  return plate * plates + ath / y;
}

/** Portions de viande d'un repas sans réglage du foyer : Athlète + conjoint (s'il est là) + 2 enfants à 0,5 le soir. */
export function defaultMeatPlates(slot: MealSlot, partnerPresent: boolean): number {
  if (slot !== "dejeuner" && slot !== "diner") return 1;
  return 1 + (partnerPresent ? 1 : 0) + (slot === "diner" ? 1 : 0);
}

export interface Purchase {
  id: number;
  cut: CutId;
  /** Grammes crus achetés. */
  grams: number;
  /** Semaine de menu (lundi) où l'achat doit être mangé. */
  weekStart: IsoDate;
  boughtOn: IsoDate;
}

/** Grammes achetés par morceau, pour une semaine. */
export function stockByCut(purchases: readonly Pick<Purchase, "cut" | "grams" | "weekStart">[], weekStart: IsoDate): Map<CutId, number> {
  const out = new Map<CutId, number>();
  for (const p of purchases) if (p.weekStart === weekStart && p.grams > 0) out.set(p.cut, (out.get(p.cut) ?? 0) + p.grams);
  return out;
}

/** Premier jour où chaque morceau est disponible (date d'achat la plus ancienne de la semaine). */
export function stockFromByCut(purchases: readonly Pick<Purchase, "cut" | "grams" | "weekStart" | "boughtOn">[], weekStart: IsoDate): Map<CutId, IsoDate> {
  const out = new Map<CutId, IsoDate>();
  for (const p of purchases) if (p.weekStart === weekStart && p.grams > 0 && (!out.has(p.cut) || p.boughtOn < out.get(p.cut)!)) out.set(p.cut, p.boughtOn);
  return out;
}

/**
 * Un plat compte comme « utilise l'achat » s'il reste au moins la moitié de la viande du repas
 * (une petite fin de rôti ne fait pas choisir un plat de plus).
 */
export const STOCK_MIN_SHARE = 0.5;

export interface StockMeal {
  date: IsoDate;
  slot: MealSlot;
  recipeId: number;
  title: string;
  grams: number;
}

export interface StockAllocation {
  cut: MeatCut;
  bought: number;
  used: number;
  meals: StockMeal[];
}

/**
 * Répartition des achats sur le menu d'une semaine, dans l'ordre chronologique : chaque repas
 * principal dont le plat utilise un morceau acheté prend sa viande dans le stock tant qu'il en reste.
 */
export function allocateStock(input: {
  stock: ReadonlyMap<CutId, number>;
  /** Jour d'achat par morceau : un repas d'avant l'achat ne le consomme pas. */
  from?: ReadonlyMap<CutId, IsoDate>;
  menu: Readonly<Record<IsoDate, Partial<Record<MealSlot, { recipeId: number | null } | undefined>>>>;
  recipes: readonly (CutRecipe & { title: string; slug: string })[];
  plates: (date: IsoDate, slot: MealSlot) => number;
}): StockAllocation[] {
  const byId = new Map(input.recipes.map((r) => [r.id, r]));
  const bases = basesBySlug(input.recipes);
  const out = new Map<CutId, StockAllocation>();
  for (const [id, g] of input.stock) {
    const cut = cutById(id);
    if (cut) out.set(id, { cut, bought: g, used: 0, meals: [] });
  }
  for (const date of Object.keys(input.menu).sort())
    for (const slot of MEAL_SLOTS) {
      if (slot !== "dejeuner" && slot !== "diner") continue;
      const id = input.menu[date]?.[slot]?.recipeId;
      const r = id != null ? byId.get(id) : undefined;
      if (!r) continue;
      for (const cut of recipeCuts(r, bases)) {
        const a = out.get(cut.id);
        if (!a || date < (input.from?.get(cut.id) ?? "")) continue;
        const left = a.bought - a.used;
        if (left <= 0) continue;
        const g = Math.min(left, mealMeatG(r, input.plates(date, slot), bases, cut.id));
        if (g <= 0) continue;
        a.used += g;
        a.meals.push({ date, slot, recipeId: r.id, title: r.title, grams: Math.round(g) });
      }
    }
  return [...out.values()].map((a) => ({ ...a, used: Math.round(a.used) }));
}

/**
 * Liste de courses : retire des articles « viande » ce qui est déjà acheté (même morceau), sans
 * descendre sous zéro. Renvoie les quantités à acheter et, par article, les grammes retirés.
 */
export function subtractStock<T extends { name: string; quantity: number; unit: string }>(
  items: readonly T[],
  stock: ReadonlyMap<CutId, number>,
): { item: T; covered: number }[] {
  const left = new Map(stock);
  return items.map((item) => {
    if (item.unit !== "g") return { item, covered: 0 };
    const cut = cutOfName(item.name);
    const have = cut ? (left.get(cut.id) ?? 0) : 0;
    if (!cut || have <= 0) return { item, covered: 0 };
    const covered = Math.min(have, item.quantity);
    left.set(cut.id, have - covered);
    return { item: { ...item, quantity: item.quantity - covered }, covered };
  });
}

/** Repas SOS : temps total (préparation + cuisson) au-delà duquel une recette n'est plus une idée « rapide ». */
export const SOS_IDEA_MAX_MIN = 35;
/** Reste d'un achat en dessous duquel on ne propose plus d'idée (g). */
export const PANTRY_MIN_LEFT_G = 100;

export interface PantryIdea<T> {
  cut: MeatCut;
  /** Grammes achetés pas encore prévus au menu. */
  left: number;
  recipes: T[];
}

/**
 * Garde-manger des repas SOS : pour chaque achat dont il reste au moins 100 g non prévus au menu, les
 * recettes les plus rapides du catalogue qui l'utilisent (≤ 35 min, hors bases et fiches retirées), 3 au plus.
 */
export function pantryIdeas<T extends CutRecipe & { title: string; slug: string; prep_active_min: number; temps_cuisson_autonome_min: number; retired?: string | null; is_sos?: boolean }>(
  left: readonly { cut: MeatCut; left: number }[],
  recipes: readonly T[],
  max = 3,
): PantryIdea<T>[] {
  const bases = basesBySlug(recipes);
  const minutes = (r: T) => r.prep_active_min + r.temps_cuisson_autonome_min;
  const quick = recipes.filter((r) => r.kind !== "base" && !r.retired && minutes(r) <= SOS_IDEA_MAX_MIN);
  return left
    .filter((l) => l.left >= PANTRY_MIN_LEFT_G)
    .map((l) => ({
      cut: l.cut,
      left: l.left,
      // Fiche qui achète elle-même le produit (un plat d'assemblage demande une base déjà cuite : pas un dépannage).
      recipes: quick
        .filter((r) => (r.ingredients ?? []).some((i) => !i.base && !!i.name && cutOfName(i.name)?.id === l.cut.id))
        .sort((a, b) => minutes(a) - minutes(b) || a.slug.localeCompare(b.slug))
        .slice(0, max),
    }));
}

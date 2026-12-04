import type { Recipe } from "./recipe.schema";
import { ingredientFactor, type BaseNeedLike, type Preparation } from "./shopping";
import { keepDays } from "./riche";
import { addDays, type IsoDate } from "./time";

/**
 * Bases du batch (`kind: "base"`) et plats qui les utilisent (lignes d'ingrédients `base`).
 * Contrôles qui demandent le catalogue entier (une recette seule ne suffit pas) :
 * - la base référencée existe et est bien une base ;
 * - allergie : un plat qui utilise une base « Sans conjoint » est lui-même « Sans conjoint » ;
 * - une base utilisée par des plats ne peut ni redevenir un plat, ni changer d'identifiant, ni passer
 *   « Sans conjoint » tant qu'un plat partageable l'utilise.
 */
export interface CatalogEntry {
  slug: string;
  title: string;
  kind: Recipe["kind"];
  egg_status: Recipe["egg_status"];
  /** Slugs des bases utilisées (plats). */
  bases: readonly string[];
}

export interface RefIssue {
  path: (string | number)[];
  message: string;
}

export const basesOf = (r: Pick<Recipe, "ingredients">): string[] => [...new Set(r.ingredients.map((i) => i.base).filter((b): b is string => !!b))];

export const catalogEntry = (r: Pick<Recipe, "slug" | "title" | "kind" | "egg_status" | "ingredients">): CatalogEntry => ({
  slug: r.slug,
  title: r.title,
  kind: r.kind,
  egg_status: r.egg_status,
  bases: basesOf(r),
});

/** Bases utilisées par la recette : présentes, de type base, et compatibles avec son statut œufs. */
export function baseReferenceIssues(
  r: Pick<Recipe, "kind" | "egg_status" | "ingredients">,
  catalog: ReadonlyMap<string, CatalogEntry>,
): RefIssue[] {
  const out: RefIssue[] = [];
  let eggBase: CatalogEntry | null = null;
  r.ingredients.forEach((ing, idx) => {
    if (!ing.base || r.kind === "base") return;
    const b = catalog.get(ing.base);
    if (!b) out.push({ path: ["ingredients", idx, "base"], message: `Base « ${ing.base} » introuvable : crée-la ou importe-la d'abord` });
    else if (b.kind !== "base") out.push({ path: ["ingredients", idx, "base"], message: `« ${b.title} » n'est pas une base` });
    else if (b.egg_status === "athlete_seule") eggBase ??= b;
  });
  if (eggBase && r.egg_status !== "athlete_seule")
    out.push({
      path: ["egg_status"],
      message: `Utilise la base « ${(eggBase as CatalogEntry).title} », qui contient des œufs : statut « Sans conjoint (autres plats avec œufs) » obligatoire (allergie conjoint)`,
    });
  return out;
}

/**
 * Modification d'une base (`before` → `after`) face aux plats qui l'utilisent (`dependents`, hors
 * plats remplacés dans le même import) : redevenir un plat, changer d'identifiant ou passer « Sans
 * conjoint » alors qu'un plat partageable l'utilise est refusé.
 */
export function baseChangeIssues(
  before: Pick<CatalogEntry, "slug" | "kind">,
  after: Pick<Recipe, "slug" | "kind" | "egg_status">,
  dependents: readonly Pick<CatalogEntry, "title" | "egg_status">[],
): RefIssue[] {
  if (before.kind !== "base" || dependents.length === 0) return [];
  const names = dependents.slice(0, 5).map((d) => `« ${d.title} »`).join(", ") + (dependents.length > 5 ? "…" : "");
  const out: RefIssue[] = [];
  if (after.kind !== "base") out.push({ path: ["kind"], message: `Base utilisée par ${names} : elle doit rester une base` });
  if (after.slug !== before.slug) out.push({ path: ["slug"], message: `Base utilisée par ${names} : identifiant non modifiable` });
  const shared = dependents.filter((d) => d.egg_status !== "athlete_seule");
  if (after.egg_status === "athlete_seule" && shared.length > 0)
    out.push({
      path: ["egg_status"],
      message: `Base utilisée par des plats partageables (${shared.slice(0, 5).map((d) => `« ${d.title} »`).join(", ")}) : passe-les d'abord en « Sans conjoint »`,
    });
  return out;
}

/** Plats qui utilisent la base `slug`. */
export const dependentsOf = (slug: string, catalog: Iterable<CatalogEntry>): CatalogEntry[] =>
  [...catalog].filter((e) => e.kind === "plat" && e.bases.includes(slug));

// ---------------------------------------------------------------------------------------------
// Besoins de la semaine : grammes cuits par base, frigo / congélateur
// ---------------------------------------------------------------------------------------------

type RecipeWithId = Recipe & { id: number };

export interface BaseNeed extends BaseNeedLike {
  base: RecipeWithId;
  /** Grammes cuits nécessaires sur la semaine (arrondis à 10 g au-dessus). */
  cookedG: number;
  /** Multiplicateur des ingrédients de la base : `cookedG / base_yield_g`. */
  factor: number;
  /** Portions servies dans la durée de conservation (frigo, ou sous vide au frigo). */
  fridgeG: number;
  /** Portions servies au-delà (ou base congelée) : au congélateur, à sortir la veille. */
  freezerG: number;
  /** Jours servis depuis le congélateur (décongélation la veille au soir). */
  frozenDates: IsoDate[];
  /** Grammes à sortir du congélateur la veille au soir, par jour servi (arrondis à 10 g au-dessus). */
  frozenByDate: Record<IsoDate, number>;
  /** Plats de la semaine qui utilisent la base. */
  users: string[];
}

const daysBetween = (from: IsoDate, to: IsoDate) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const up10 = (g: number) => (g > 0 ? Math.ceil(g / 10 - 1e-9) * 10 : 0);

/**
 * Bases à préparer au batch (la veille du lundi `weekStart`) pour les plats de la semaine.
 * Grammes d'une ligne base = quantité × facteur foyer du plat (comme un ingrédient), répartis sur
 * ses repas au prorata des présents. Une portion servie au-delà de la conservation de la base
 * (`keepDays` : fiche plafonnée par le cadre Riché, compté depuis le batch) part au congélateur ;
 * base « congélateur » : tout.
 */
export function baseNeeds(preparations: readonly Preparation[], recipes: readonly RecipeWithId[], weekStart: IsoDate): BaseNeed[] {
  const bySlug = new Map(recipes.filter((r) => r.kind === "base").map((r) => [r.slug, r]));
  const batchDay = addDays(weekStart, -1);
  const acc = new Map<string, { fridge: number; freezer: number; frozen: Map<IsoDate, number>; users: Set<string> }>();
  for (const p of preparations)
    for (const ing of p.recipe.ingredients) {
      const base = ing.base ? bySlug.get(ing.base) : undefined;
      if (!base || base.base_yield_g === null) continue;
      const grams = ing.quantity * ingredientFactor(p, ing.scope);
      const a = acc.get(base.slug) ?? { fridge: 0, freezer: 0, frozen: new Map<IsoDate, number>(), users: new Set<string>() };
      a.users.add(p.recipe.title);
      const meals = p.meals?.length ? p.meals : [{ date: weekStart, slot: "diner" as const, weight: 1 }];
      const total = meals.reduce((s, m) => s + m.weight, 0);
      for (const m of meals) {
        const g = grams * (total > 0 ? m.weight / total : 1 / meals.length);
        const frozen = base.storage?.mode === "congelateur" || daysBetween(batchDay, m.date) > (keepDays(base) ?? Infinity);
        if (frozen) {
          a.freezer += g;
          if (g > 0) a.frozen.set(m.date, (a.frozen.get(m.date) ?? 0) + g);
        } else a.fridge += g;
      }
      acc.set(base.slug, a);
    }
  return [...acc.entries()]
    .map(([slug, a]) => {
      const base = bySlug.get(slug)!;
      const fridgeG = up10(a.fridge);
      const freezerG = up10(a.freezer);
      const cookedG = fridgeG + freezerG;
      const frozenByDate = Object.fromEntries([...a.frozen.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([d, g]) => [d, up10(g)]));
      return { base, cookedG, factor: cookedG / base.base_yield_g!, fridgeG, freezerG, frozenDates: Object.keys(frozenByDate), frozenByDate, users: [...a.users].sort((x, y) => x.localeCompare(y, "fr")) };
    })
    .filter((n) => n.cookedG > 0)
    .sort((a, b) => a.base.slug.localeCompare(b.base.slug));
}

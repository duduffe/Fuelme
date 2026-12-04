import type { Recipe } from "./recipe.schema";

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

import { readFileSync } from "node:fs";
import { RecipeFileSchema } from "@/domain/recipe.schema";
import type { Db } from "./client";
import { baseReferenceIssues, catalogEntry, type CatalogEntry } from "@/domain/bases";
import { countRecipes, recipeToRow, rowToRecipe } from "./recipes";
import { recipes } from "./schema";
import { getSetting, setSetting } from "./settings";

export type SeedResult = { status: "inserted"; count: number } | { status: "skipped"; reason: string };

/**
 * Charge `seed_recipes.json` si — et seulement si — la table `recipes` est vide.
 * Validation Zod complète AVANT toute écriture ; insertion atomique.
 */
export function loadSeedIfEmpty(db: Db, seedPath: string): SeedResult {
  const existing = countRecipes(db);
  if (existing > 0) return { status: "skipped", reason: `${existing} recette(s) déjà en base` };

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(seedPath, "utf8"));
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return { status: "skipped", reason: `fichier absent : ${seedPath}` };
    throw new Error(`seed_recipes.json illisible : ${(e as Error).message}`);
  }

  const parsed = RecipeFileSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues
      .slice(0, 20)
      .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`seed_recipes.json invalide (${parsed.error.issues.length} erreur(s)) :\n${details}`);
  }

  db.transaction((tx) => {
    for (const r of parsed.data) tx.insert(recipes).values(recipeToRow(r)).run();
  });
  return { status: "inserted", count: parsed.data.length };
}

export type CatalogSyncResult = { status: "added"; slugs: string[] } | { status: "skipped"; reason: string };

/**
 * Mise à jour de l'application : ajoute les recettes du catalogue de départ que cette base n'a encore
 * jamais reçues (`seed_catalog_seen`). Rien n'est remplacé, et une recette supprimée par l'Athlète ne
 * revient pas : chaque slug n'est proposé qu'une fois. Un catalogue illisible n'empêche pas de démarrer.
 */
export function addNewCatalogRecipes(db: Db, seedPath: string): CatalogSyncResult {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(seedPath, "utf8"));
  } catch (e) {
    return { status: "skipped", reason: (e as NodeJS.ErrnoException).code === "ENOENT" ? `fichier absent : ${seedPath}` : "catalogue illisible" };
  }
  const parsed = RecipeFileSchema.safeParse(raw);
  if (!parsed.success) return { status: "skipped", reason: `catalogue invalide (${parsed.error.issues.length} erreur(s))` };
  const seen = new Set(getSetting(db, "seed_catalog_seen"));
  const have = new Set(db.select({ slug: recipes.slug }).from(recipes).all().map((r) => r.slug));
  const candidates = parsed.data.filter((r) => !seen.has(r.slug) && !have.has(r.slug));
  // Références croisées : un plat dont la base manque (supprimée par l'Athlète) ou est devenue « Sans
  // conjoint » n'est pas ajouté (il reste proposable à l'import, avec le message d'erreur).
  const catalog = new Map<string, CatalogEntry>(db.select().from(recipes).all().map((row) => [row.slug, catalogEntry(rowToRecipe(row))]));
  for (const r of candidates) if (r.kind === "base") catalog.set(r.slug, catalogEntry(r));
  const fresh = candidates.filter((r) => baseReferenceIssues(r, catalog).length === 0);
  const all = [...new Set([...seen, ...parsed.data.map((r) => r.slug)])].sort();
  if (fresh.length === 0 && all.length === seen.size) return { status: "skipped", reason: "catalogue déjà à jour" };
  db.transaction((tx) => {
    for (const r of fresh) tx.insert(recipes).values(recipeToRow(r)).run();
  });
  setSetting(db, "seed_catalog_seen", all);
  return fresh.length > 0 ? { status: "added", slugs: fresh.map((r) => r.slug) } : { status: "skipped", reason: "catalogue déjà à jour" };
}

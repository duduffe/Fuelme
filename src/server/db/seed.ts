import { readFileSync } from "node:fs";
import { RecipeFileSchema } from "@/domain/recipe.schema";
import type { Db } from "./client";
import { countRecipes, recipeToRow } from "./recipes";
import { recipes } from "./schema";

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

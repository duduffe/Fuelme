import { readFileSync } from "node:fs";
import type { Db } from "./db/client";
import { saveRecipe } from "./services/recipes";

/**
 * Catalogue de test plus fourni que le seed minimal : avec le plafond de répétitions (une préparation
 * par semaine), le seed seul ne remplit plus la semaine. Ajouté APRÈS le seed (ids du seed inchangés).
 */
export function addTestCatalog(db: Db): void {
  const { recipes } = JSON.parse(readFileSync("./src/server/test-catalog.json", "utf8")) as { recipes: unknown[] };
  for (const r of recipes) {
    const res = saveRecipe(db, r);
    if (!res.ok) throw new Error(`catalogue de test invalide : ${JSON.stringify(res)}`);
  }
}

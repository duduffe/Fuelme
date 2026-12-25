import { readFileSync } from "node:fs";
import type { Db } from "./db/client";
import { saveRecipe } from "./services/recipes";

function add(db: Db, recipes: readonly unknown[]): void {
  for (const r of recipes) {
    const res = saveRecipe(db, r);
    if (!res.ok) throw new Error(`catalogue de test invalide : ${JSON.stringify(res)}`);
  }
}

/**
 * Catalogue de test plus fourni que le seed minimal : avec le plafond de répétitions (une préparation
 * par semaine), le seed seul ne remplit plus la semaine. Ajouté APRÈS le seed (ids du seed inchangés).
 */
export function addTestCatalog(db: Db): void {
  add(db, (JSON.parse(readFileSync("./src/server/test-catalog.json", "utf8")) as { recipes: unknown[] }).recipes);
}

/** Une base de poulet et un dîner qui se finit avec elle, le soir même. */
export function addChickenBase(db: Db): void {
  add(db, [
    {
      slug: "base-poulet-roti-nature", title: "Poulet rôti nature (base)", kind: "base", base_type: "proteine", base_yield_g: 900,
      protein_main: "poulet", appliance: "four_180", oven_temp_c: 180, prep_active_min: 15, temps_cuisson_autonome_min: 35,
      ingredients: [{ name: "filets de poulet fermier", quantity: 1200, unit: "g", store: "ferme_collonges", scope: "famille" }],
      macros_athlete: { protein_g: 31, carbs_g: 0, fat_g: 4 }, storage: { mode: "sous_vide", keeps_days: 5 }, slots: [], allowed_colors: ["vert", "jaune", "rouge"],
    },
    {
      slug: "poulet-tomate-assemblage", title: "Poulet sauce tomate-basilic", slots: ["diner"], allowed_colors: ["vert", "jaune", "rouge"],
      protein_main: "poulet", appliance: "poele_fonte", prep_active_min: 10, temps_cuisson_autonome_min: 0, batch_cooking: false,
      ingredients: [
        { name: "poulet rôti nature", quantity: 450, unit: "g", store: "gms", scope: "famille", base: "base-poulet-roti-nature" },
        { name: "coulis de tomate", quantity: 300, unit: "g", store: "gms", scope: "famille" },
      ],
      lego: { starch_options: ["riz_basmati"], instructions: "" }, macros_athlete: { protein_g: 38, carbs_g: 8, fat_g: 9 },
      storage: { mode: "frigo", keeps_days: 3, thaw_lead_h: 0 },
    },
  ]);
}

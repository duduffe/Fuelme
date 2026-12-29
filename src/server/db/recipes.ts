import { eq, sql } from "drizzle-orm";
import type { Recipe } from "@/domain/recipe.schema";
import type { Season } from "@/domain/recipeFeedback";
import type { Db } from "./client";
import { recipes } from "./schema";

export type RecipeRow = typeof recipes.$inferSelect;

export function recipeToRow(r: Recipe): typeof recipes.$inferInsert {
  return {
    slug: r.slug,
    title: r.title,
    kind: r.kind,
    baseType: r.base_type,
    baseYieldG: r.base_yield_g,
    slots: r.slots,
    allowedColors: r.allowed_colors,
    officeFriendly: r.office_friendly,
    eatenCold: r.eaten_cold,
    isSos: r.is_sos,
    sosKind: r.sos_kind,
    proteinMain: r.protein_main,
    eggStatus: r.egg_status,
    digestion: r.digestion,
    appliance: r.appliance,
    ovenTempC: r.oven_temp_c,
    prepActiveMin: r.prep_active_min,
    tempsCuissonAutonomeMin: r.temps_cuisson_autonome_min,
    extraTasks: r.extra_tasks,
    batchCooking: r.batch_cooking,
    kidsTask: r.kids_task,
    servingsFamille: r.servings_famille,
    yieldAthleteMeals: r.yield_athlete_meals,
    weeklyMax: r.weekly_max,
    ingredients: r.ingredients,
    lego: r.lego,
    starchIncluded: r.starch_included,
    crudites: r.crudites,
    cookedVegSwap: r.cooked_veg_swap,
    macrosAthlete: r.macros_athlete,
    storage: r.storage,
    reheatSteps: r.reheat_steps,
    stepsMd: r.steps_md,
  };
}

/** Avis de l'Athlète sur la fiche : note de 1 à 5 et retrait du menu (voir `domain/recipeFeedback`). */
export type RecipeFeedbackFields = { rating: number | null; retired: "mine" | "general" | null; seasons: Season[] };

export function rowToRecipe(row: RecipeRow): Recipe & { id: number } & RecipeFeedbackFields {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    kind: row.kind,
    base_type: row.baseType ?? null,
    base_yield_g: row.baseYieldG ?? null,
    slots: row.slots,
    allowed_colors: row.allowedColors,
    office_friendly: row.officeFriendly,
    eaten_cold: row.eatenCold,
    is_sos: row.isSos,
    sos_kind: row.sosKind ?? null,
    protein_main: row.proteinMain,
    egg_status: row.eggStatus,
    digestion: row.digestion ?? null,
    appliance: row.appliance,
    oven_temp_c: row.ovenTempC,
    prep_active_min: row.prepActiveMin,
    temps_cuisson_autonome_min: row.tempsCuissonAutonomeMin,
    extra_tasks: row.extraTasks,
    batch_cooking: row.batchCooking,
    kids_task: row.kidsTask,
    servings_famille: row.servingsFamille,
    yield_athlete_meals: row.yieldAthleteMeals,
    weekly_max: row.weeklyMax ?? null,
    // Lignes enregistrées avant les bases : aucune base.
    ingredients: row.ingredients.map((i) => ({ ...i, base: i.base ?? null })),
    lego: row.lego,
    starch_included: row.starchIncluded,
    crudites: row.crudites,
    cooked_veg_swap: row.cookedVegSwap,
    macros_athlete: row.macrosAthlete,
    storage: row.storage ?? null,
    reheat_steps: row.reheatSteps,
    steps_md: row.stepsMd,
    rating: row.rating ?? null,
    retired: row.retired ?? null,
    seasons: row.seasons ?? [],
  };
}

export function countRecipes(db: Db): number {
  return db.select({ n: sql<number>`count(*)` }).from(recipes).get()?.n ?? 0;
}

/** Le secours : placard et congélateur à la maison, à acheter près du bureau. `avoid` : plats écartés à ce repas ; une autre fiche SOS dépanne alors. */
export function rescueDish(db: Db, office: boolean, avoid?: ReadonlySet<number>) {
  const usual = office ? "secours_bureau" : "placard_5min";
  const all = listSosRecipes(db).filter((r) => !avoid?.has(r.id));
  return all.find((r) => r.sos_kind === usual) ?? (avoid ? all.find((r) => (office ? r.office_friendly && r.batch_cooking === false : r.sos_kind !== "secours_bureau")) : undefined);
}

export function listSosRecipes(db: Db) {
  return db.select().from(recipes).where(eq(recipes.isSos, true)).all().map(rowToRecipe);
}

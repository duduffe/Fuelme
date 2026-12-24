import { describe, expect, it } from "vitest";
import { shoppingKey } from "@/domain/shopping";
import { MEAL_SLOTS } from "@/domain/types";
import { addTestCatalog } from "../test-catalog.test-utils";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { setSetting } from "../db/settings";
import { generateWeek, getWeek, liveWeek, mealCandidates, swapMeal, toggleNotCooked, toggleShoppingItem, weekAffectedMeals } from "./menu";
import { shoppingLines } from "./shoppingExport";
import { listRecipes } from "./recipes";

const WEEK = "2026-12-07";
const BEFORE = { date: "2026-12-04", time: "18:00" };
const AFTER = { date: "2026-12-08", time: "09:00" };
const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
  addTestCatalog(h.db);
  return h.db;
};

describe("« Pas trouvé » et « Pas cuisiné » (SQLite)", () => {
  it("article pas trouvé : hors export, repas touchés listés, remplaçant sans cet article, marque gardée", () => {
    const db = fresh();
    generateWeek(db, WEEK, BEFORE);
    const byId = new Map(listRecipes(db).map((r) => [r.id, r]));
    const week = liveWeek(db, WEEK, AFTER)!;
    // Un ingrédient acheté d'un plat servi à partir de mardi.
    const meal = MEAL_SLOTS.flatMap((slot) => Object.keys(week.menu).filter((d) => d >= AFTER.date).map((date) => ({ date, slot, id: week.menu[date]![slot]?.recipeId ?? null })))
      .find((m) => m.id !== null && byId.get(m.id)!.ingredients.some((i) => !i.base && !i.pantry))!;
    const ing = byId.get(meal.id!)!.ingredients.find((i) => !i.base && !i.pantry)!;
    const key = shoppingKey(ing.name, ing.unit);
    expect(shoppingLines(db, WEEK, AFTER)!.some((l) => l.toLowerCase().includes(ing.name.toLowerCase()))).toBe(true);

    toggleShoppingItem(db, WEEK, key, "missing");
    expect(shoppingLines(db, WEEK, AFTER)!.some((l) => l.includes(`] ${ing.name} —`))).toBe(false);
    const affected = weekAffectedMeals(db, liveWeek(db, WEEK, AFTER)!, AFTER);
    expect(affected.some((a) => a.date === meal.date && a.slot === meal.slot)).toBe(true);
    expect(affected.every((a) => a.date >= AFTER.date)).toBe(true);

    // Candidats « Choisir » venus de la carte : aucun n'utilise l'article.
    const cands = mealCandidates(db, WEEK, meal.date, meal.slot, AFTER)!.candidates;
    for (const c of cands) expect(byId.get(c.recipe.id)!.ingredients.some((i) => !i.base && shoppingKey(i.name, i.unit) === key)).toBe(false);

    // « Remplacer » : le repas n'est plus touché (ou reste tel quel faute de remplaçant).
    const res = swapMeal(db, WEEK, meal.date, meal.slot, AFTER)!;
    const now = res.menu[meal.date]![meal.slot]!.recipeId;
    if (now !== meal.id) expect(weekAffectedMeals(db, liveWeek(db, WEEK, AFTER)!, AFTER).some((a) => a.date === meal.date && a.slot === meal.slot)).toBe(false);
    // La marque reste, même si l'article est sorti de la liste.
    expect(getWeek(db, WEEK)!.shopping.missing).toContain(key);
    // Décocher.
    toggleShoppingItem(db, WEEK, key, "missing");
    expect(getWeek(db, WEEK)!.shopping.missing).not.toContain(key);
  });

  it("plat pas cuisiné : ses repas à venir sont signalés ; le remplaçant n'est ni lui ni un nouveau plat du batch", () => {
    const db = fresh();
    generateWeek(db, WEEK, BEFORE);
    const recipes = listRecipes(db);
    const byId = new Map(recipes.map((r) => [r.id, r]));
    const week = liveWeek(db, WEEK, AFTER)!;
    const future = Object.keys(week.menu).filter((d) => d >= AFTER.date);
    const batchMeal = future.flatMap((date) => MEAL_SLOTS.map((slot) => ({ date, slot, id: week.menu[date]![slot]?.recipeId ?? null })))
      .find((m) => m.id !== null && byId.get(m.id)!.batch_cooking)!;
    expect(batchMeal).toBeTruthy();
    toggleNotCooked(db, WEEK, batchMeal.id!);
    setSetting(db, "batch_done_week", WEEK);
    const affected = weekAffectedMeals(db, liveWeek(db, WEEK, AFTER)!, AFTER);
    expect(affected.some((a) => a.recipeId === batchMeal.id && a.notCooked.length > 0)).toBe(true);

    const inMenu = new Set(Object.values(week.menu).flatMap((d) => MEAL_SLOTS.map((s) => d[s]?.recipeId)).filter((x): x is number => x != null));
    for (const c of mealCandidates(db, WEEK, batchMeal.date, batchMeal.slot, AFTER)!.candidates) {
      expect(c.recipe.id).not.toBe(batchMeal.id);
      if (byId.get(c.recipe.id)!.batch_cooking) expect(inMenu.has(c.recipe.id)).toBe(true);
    }
    toggleNotCooked(db, WEEK, batchMeal.id!);
    expect(weekAffectedMeals(db, liveWeek(db, WEEK, AFTER)!, AFTER)).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { MEAL_SLOTS } from "@/domain/types";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { addFoods, clearFridge, deleteFood, fridgeView, listFridge, weighMeat } from "./fridge";
import { generateWeek, getWeek, liveWeek, menuDays, placeMeal, placementOptions, startManualWeek, weekProgress } from "./menu";
import { addPurchase, listPurchases, purchaseOverview } from "./purchases";
import { listRecipes } from "./recipes";

const WEEK = "2026-12-21";
/** Mercredi midi : semaine entamée. */
const NOW = { date: "2026-12-23", time: "12:00" };
const CTX = { weekStart: WEEK, today: NOW.date, addedBy: "athlete" as const };
const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./seed_recipes.json");
  return h.db;
};
type Db = ReturnType<typeof fresh>;
const view = (db: Db) => fridgeView(db, purchaseOverview(db, WEEK, getWeek(db, WEEK)?.menu ?? null, menuDays(db, WEEK, NOW)), listRecipes(db));

describe("Mon frigo (SQLite)", () => {
  it("viande pesée → achat de la semaine ; le reste → frigo ; doublon mis à jour ; suppression", () => {
    const db = fresh();
    expect(addFoods(db, "800 g de filets de poulet, 3 courgettes, poulet, feta", CTX)).toEqual({ added: ["courgettes", "poulet", "feta"], meat: ["Filets, escalopes de poulet"] });
    expect(listPurchases(db, WEEK)).toMatchObject([{ cut: "poulet", grams: 800, boughtOn: NOW.date }]);
    addFoods(db, "5 Courgettes", CTX);
    expect(listFridge(db).map((i) => [i.name, i.quantity])).toEqual([["courgettes", 5], ["poulet", null], ["feta", null]]);
    expect(deleteFood(db, listFridge(db)[0]!.id)).toBe(true);
    expect(clearFridge(db)).toBe(2);
    expect(listPurchases(db, WEEK)).toHaveLength(1);
  });

  it("viande sans poids : le morceau et le poids en font un achat ; morceau étranger ou poids absurde refusés", () => {
    const db = fresh();
    addFoods(db, "poulet", CTX);
    const id = listFridge(db)[0]!.id;
    expect(weighMeat(db, id, "roti_porc", 800, CTX)).toBe(false);
    expect(weighMeat(db, id, "cuisses_poulet", 50_000, CTX)).toBe(false);
    expect(weighMeat(db, id, "cuisses_poulet", 1200, CTX)).toBe(true);
    expect(listFridge(db)).toEqual([]);
    expect(listPurchases(db, WEEK)).toMatchObject([{ cut: "cuisses_poulet", grams: 1200 }]);
  });

  it("milieu de semaine sans menu ni courses : une recette du frigo se place à la main, les courses suivent", () => {
    const db = fresh();
    addFoods(db, "800 g de filets de poulet, 4 courgettes, tomates", CTX);
    const ready = view(db).main.filter((m) => m.missing.length === 0);
    expect(ready.length).toBeGreaterThan(0);
    const options = placementOptions(db, WEEK, ready.map((m) => m.recipe.id), NOW);
    const pick = ready.find((m) => options.get(m.recipe.id)!.some((o) => o.ok && o.slot === "diner"))!;
    const slot = options.get(pick.recipe.id)!.find((o) => o.ok && o.slot === "diner")!;
    expect(getWeek(db, WEEK)).toBeNull();
    expect(placeMeal(db, WEEK, slot.date, "diner", pick.recipe.id, NOW)).not.toBe("incompatible");
    const week = liveWeek(db, WEEK, NOW)!;
    expect(week.menu[slot.date]!.diner).toMatchObject({ recipeId: pick.recipe.id, manual: true });
    expect(Object.values(week.menu).flatMap((d) => MEAL_SLOTS.map((s) => d[s].recipeId)).filter((x) => x !== null)).toHaveLength(1);
    // Compléter garde le choix fait à la main.
    expect(generateWeek(db, WEEK, NOW).menu[slot.date]!.diner).toMatchObject({ recipeId: pick.recipe.id, manual: true });
  });

  it("jamais un repas passé, ni un repas incompatible", () => {
    const db = fresh();
    const id = listRecipes(db).find((r) => r.slug === "plaque-poulet-legumes-rotis")!.id;
    const options = placementOptions(db, WEEK, [id], { ...NOW, time: "16:00" }).get(id)!;
    expect(options.every((o) => o.date >= NOW.date)).toBe(true);
    expect(options.some((o) => o.date === NOW.date && o.slot === "dejeuner")).toBe(false);
    expect(placeMeal(db, WEEK, "2026-12-22", "diner", id, NOW)).toBe("incompatible");
    expect(placeMeal(db, WEEK, NOW.date, "petit_dejeuner", id, NOW)).toBe("incompatible");
    expect(getWeek(db, WEEK)).toBeNull();
  });

  it("semaine ouverte à la main : le menu reste à faire, aucun féculent acheté, un menu existant est gardé", () => {
    const db = fresh();
    const week = startManualWeek(db, WEEK, NOW);
    expect(weekProgress(week)).toEqual({ hasMenu: false, toBuy: 0 });
    expect(week.shopping.groups.flatMap((g) => g.items).filter((i) => /Lego/.test(i.name))).toEqual([]);
    const generated = generateWeek(db, WEEK, NOW);
    expect(startManualWeek(db, WEEK, NOW).menu).toEqual(generated.menu);
  });

  it("courses : le frigo est déduit de la semaine à préparer seulement", () => {
    const db = fresh();
    const NEXT = "2026-12-28";
    generateWeek(db, WEEK, NOW);
    generateWeek(db, NEXT, NOW);
    const eggs = (w: string) => liveWeek(db, w, NOW)!.shopping.groups.flatMap((g) => g.items).find((i) => i.name === "œufs")?.quantity;
    const before = [eggs(WEEK), eggs(NEXT)];
    expect(before.every((n) => n! > 0)).toBe(true);
    addFoods(db, "100 œufs", CTX);
    expect([eggs(WEEK), eggs(NEXT)]).toEqual([undefined, before[1]]);
    expect(liveWeek(db, WEEK, NOW)!.shopping.fridge).toEqual(["œufs"]);
  }, 20_000);

  it("viande déjà prévue au menu : plus proposée pour un autre plat", () => {
    const db = fresh();
    addPurchase(db, { cut: "roti_porc", grams: 1000, weekStart: WEEK, boughtOn: NOW.date, addedBy: "conjoint" });
    const m = view(db).main.find((x) => x.uses.includes("Rôti de porc"))!;
    const o = placementOptions(db, WEEK, [m.recipe.id], NOW).get(m.recipe.id)!.filter((x) => x.ok);
    placeMeal(db, WEEK, o[0]!.date, o[0]!.slot, m.recipe.id, NOW);
    const overview = purchaseOverview(db, WEEK, getWeek(db, WEEK)!.menu, menuDays(db, WEEK, NOW));
    expect(overview.cuts[0]!.meals).toHaveLength(1);
    expect(view(db).main.length > 0).toBe(overview.cuts[0]!.left >= 100);
  });
});

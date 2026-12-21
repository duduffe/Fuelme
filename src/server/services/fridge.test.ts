import { describe, expect, it } from "vitest";
import { MEAL_SLOTS } from "@/domain/types";
import { clearMealLog, logMeal } from "./day";
import { toggleCart } from "./fridgeSync";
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

describe("Mon frigo : tenu à jour par les courses et les repas", () => {
  /** Une papillote de poulet aux courgettes au premier dîner possible, seule au menu. */
  const planned = () => {
    const db = fresh();
    const r = listRecipes(db).find((x) => x.slug === "plaque-poulet-legumes-rotis")!;
    const o = placementOptions(db, WEEK, [r.id], NOW).get(r.id)!.find((x) => x.ok && x.slot === "diner")!;
    placeMeal(db, WEEK, o.date, "diner", r.id, NOW);
    return { db, date: o.date, r };
  };
  const items = (db: Db) => liveWeek(db, WEEK, NOW)!.shopping.groups.flatMap((g) => g.items);
  const line = (db: Db, re: RegExp) => items(db).find((i) => re.test(i.name))!;
  const inFridge = (db: Db, re: RegExp) => listFridge(db).find((i) => re.test(i.name));

  it("article coché → frigo, toujours coché dans la liste ; décoché → retiré", () => {
    const { db } = planned();
    const before = line(db, /^courgettes/);
    expect(toggleCart(db, WEEK, before.key, NOW)).toBe(true);
    expect(inFridge(db, /courgettes/)).toMatchObject({ quantity: before.quantity, unit: "g", cart: { week: WEEK, key: before.key } });
    expect(line(db, /^courgettes/).quantity).toBe(before.quantity);
    expect(liveWeek(db, WEEK, NOW)!.shopping.checked).toEqual([before.key]);
    toggleCart(db, WEEK, before.key, NOW);
    expect(listFridge(db)).toEqual([]);
    expect(liveWeek(db, WEEK, NOW)!.shopping.checked).toEqual([]);
  });

  it("placard et lignes vagues : cochés sans entrer dans le frigo", () => {
    const { db } = planned();
    for (const i of items(db).filter((x) => x.pantry || /^crudités pour/.test(x.name))) toggleCart(db, WEEK, i.key, NOW);
    expect(liveWeek(db, WEEK, NOW)!.shopping.checked.length).toBeGreaterThan(0);
    expect(listFridge(db)).toEqual([]);
  });

  it("repas mangé : ses ingrédients sortent ; la liste ne regonfle pas ; annulé ou « autre chose » : ils reviennent", () => {
    const { db, date } = planned();
    const need = line(db, /^courgettes/).quantity;
    addFoods(db, `${need + 1000} g de courgettes, poivrons`, CTX);
    expect(line(db, /^courgettes/)).toBeUndefined();
    expect(logMeal(db, date, "diner", "valide", NOW)).toEqual({ ok: true });
    const left = inFridge(db, /courgettes/)!.quantity!;
    expect(left).toBeLessThan(need + 1000);
    expect(left).toBeGreaterThanOrEqual(1000);
    expect(inFridge(db, /poivrons/)).toMatchObject({ quantity: null, maybeGone: true });
    expect(line(db, /^courgettes/)).toBeUndefined();
    // Même repas revalidé : pas de double retrait.
    logMeal(db, date, "diner", "portion_plus", NOW);
    expect(inFridge(db, /courgettes/)!.quantity).toBe(left);
    logMeal(db, date, "diner", "hors_plan", NOW);
    expect(inFridge(db, /courgettes/)!.quantity).toBe(need + 1000);
    logMeal(db, date, "diner", "valide", NOW);
    clearMealLog(db, date, "diner");
    expect(inFridge(db, /courgettes/)!.quantity).toBe(need + 1000);
    expect(inFridge(db, /poivrons/)!.maybeGone).toBe(false);
  });

  it("courses cochées puis plat mangé autant de fois que prévu : il ne reste presque rien", () => {
    const { db, date } = planned();
    for (const i of items(db)) toggleCart(db, WEEK, i.key, NOW);
    const before = inFridge(db, /poulet/)!.quantity!;
    logMeal(db, date, "diner", "valide", NOW);
    // Un seul dîner prévu : la viande achetée pour lui est mangée, au supplément des autres repas de la fiche près.
    expect(inFridge(db, /poulet/)?.quantity ?? 0).toBeLessThan(before * 0.2);
  });

  it("aliment retiré ou quantité corrigée après un repas : le compte reste juste", () => {
    const { db, date } = planned();
    addFoods(db, "2000 g de courgettes", CTX);
    logMeal(db, date, "diner", "valide", NOW);
    addFoods(db, "300 g de courgettes", CTX);
    expect(listFridge(db).map((i) => i.quantity)).toEqual([300]);
    deleteFood(db, listFridge(db)[0]!.id);
    expect(listFridge(db)).toEqual([]);
  });

  it("viande notée à la main avec son poids : décomptée des achats, pas deux fois du chariot", () => {
    const { db, date } = planned();
    addPurchase(db, { cut: "poulet", grams: 3000, weekStart: WEEK, boughtOn: NOW.date, addedBy: "conjoint" });
    addFoods(db, "poulet", CTX);
    logMeal(db, date, "diner", "valide", NOW);
    expect(inFridge(db, /poulet/)).toMatchObject({ maybeGone: false });
  });
});

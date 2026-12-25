import { describe, expect, it } from "vitest";
import { cruditeFor } from "@/domain/crudites";
import { fridgeName, goesToFridge } from "@/domain/fridge";
import { MEAL_SLOTS } from "@/domain/types";
import { clearMealLog, logMeal, setDinnerOut } from "./day";
import { adjustCooked, cookedDays, eatCookedNow, eatNowDishes, rawInFridge, readyBases, readyFoods } from "./cooked";
import { markCooked, setCookedDay, toggleCart, toggleSkipped, unmarkCooked } from "./fridgeSync";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { loadDayPlan } from "../plan";
import { addFoods, clearFridge, deleteFood, fridgeView, listFridge, setCartFood, weighMeat } from "./fridge";
import { generateWeek, getWeek, liveWeek, menuDays, placeMeal, placementOptions, startManualWeek, toggleShoppingItem, weekProgress } from "./menu";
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
const view = (db: Db) => fridgeView(db, NOW, purchaseOverview(db, WEEK, getWeek(db, WEEK)?.menu ?? null, menuDays(db, WEEK, NOW)), listRecipes(db));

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
    expect(week.shopping.groups.flatMap((g) => g.items).filter((i) => /pour une personne/.test(i.name))).toEqual([]);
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

  it("placard : coché sans entrer dans le frigo", () => {
    const { db } = planned();
    for (const i of items(db).filter((x) => x.pantry)) toggleCart(db, WEEK, i.key, NOW);
    expect(liveWeek(db, WEEK, NOW)!.shopping.checked.length).toBeGreaterThan(0);
    expect(listFridge(db)).toEqual([]);
  });

  it("crudité de l'entrée : nommée dans la liste, elle entre au frigo et chaque repas mangé en prend sa portion", () => {
    const { db, date } = planned();
    const { buy, grams } = cruditeFor(date, "diner");
    const l = items(db).find((i) => i.name === buy)!;
    expect(l.quantity).toBeGreaterThanOrEqual(grams);
    toggleCart(db, WEEK, l.key, NOW);
    const left = () => listFridge(db).find((i) => i.name === buy)?.quantity;
    expect(left()).toBe(l.quantity);
    expect(logMeal(db, date, "diner", "valide", NOW)).toEqual({ ok: true });
    const starter = loadDayPlan(db, date, NOW).intakes.find((i) => i.kind === "diner")?.starter;
    expect(starter).toBeDefined();
    expect(left()).toBe(l.quantity === grams ? undefined : l.quantity! - grams);
    // « Autre chose » : son entrée reste, même si la famille a mangé le plat.
    logMeal(db, date, "diner", "hors_plan", NOW);
    expect(left()).toBe(l.quantity);
  });

  it("repas mangé : ses ingrédients sortent ; la liste ne regonfle pas ; annulé ou « resto en famille » : ils reviennent", () => {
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
    // « Autre chose » : la famille a mangé le plat sans elle.
    logMeal(db, date, "diner", "hors_plan", NOW);
    expect(inFridge(db, /courgettes/)!.quantity).toBe(left);
    setDinnerOut(db, date, { who: "famille", dish: null, movedTo: null, replaced: null });
    logMeal(db, date, "diner", "hors_plan", NOW);
    expect(inFridge(db, /courgettes/)!.quantity).toBe(need + 1000);
    setDinnerOut(db, date, null);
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

describe("Mon frigo : plats « Cuisiné » au batch", () => {
  const SUNDAY = { date: "2026-12-20", time: "18:00" };
  /** Menu généré, courses faites. */
  const shopped = () => {
    const db = fresh();
    generateWeek(db, WEEK, SUNDAY);
    // Même effet que `toggleCart` sur chaque article, sans recalculer la semaine à chaque fois.
    for (const i of liveWeek(db, WEEK, SUNDAY)!.shopping.groups.flatMap((g) => g.items)) {
      toggleShoppingItem(db, WEEK, i.key);
      if (goesToFridge(i)) setCartFood(db, WEEK, i.key, { name: fridgeName(i.name), quantity: i.quantity, unit: i.unit }, { today: SUNDAY.date, addedBy: "athlete" });
    }
    return db;
  };
  const raw = (db: Db) => new Map(listFridge(db).filter((f) => !f.cooked).map((f) => [f.name, Math.round(f.quantity ?? 0)]));
  const list = (db: Db) => liveWeek(db, WEEK, SUNDAY)!.shopping.groups.flatMap((g) => g.items).map((i) => [i.name, i.quantity]);
  const total = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);

  it("tout cuisiné : le cru sort, les repas prêts entrent ; la liste de courses ne bouge pas ; annulé, tout revient", () => {
    const db = shopped();
    const [before, shopping] = [raw(db), list(db)];
    const n = markCooked(db, WEEK, "all", SUNDAY);
    expect(n).toBeGreaterThan(1);
    expect(markCooked(db, WEEK, "all", SUNDAY)).toBe(0);
    expect(total(raw(db))).toBeLessThan(total(before));
    expect(list(db)).toEqual(shopping);
    const plan = liveWeek(db, WEEK, SUNDAY)!.batch;
    const foods = readyFoods(db, SUNDAY);
    for (const d of plan.dishes!.filter((x) => x.batch !== false && !x.base)) {
      const f = foods.find((x) => x.recipe.slug === d.slug)!;
      expect(f.left).toBe(d.meals);
      expect(f.planned).toHaveLength(f.left);
    }
    for (const key of cookedDays(db, WEEK).keys()) unmarkCooked(db, WEEK, { recipeId: Number(key.split(":")[0]), part: "batch" }, SUNDAY);
    expect(raw(db)).toEqual(before);
    expect(readyFoods(db, SUNDAY)).toEqual([]);
  }, 20_000);

  it("plat cuisiné mangé : un repas de moins, pas ses ingrédients crus ; même compte si « Cuisiné » est coché après", () => {
    const db = shopped();
    markCooked(db, WEEK, "all", SUNDAY);
    const dish = readyFoods(db, SUNDAY).find((f) => f.recipe.kind !== "base" && f.planned.length > 0)!;
    const meal = dish.planned[0]!;
    const crude = raw(db);
    const now = { date: meal.date, time: "23:00" };
    expect(logMeal(db, meal.date, meal.slot, "valide", now)).toEqual({ ok: true });
    const left = () => listFridge(db).find((f) => f.cooked?.recipeId === dish.recipe.id)?.quantity ?? 0;
    expect(left()).toBe(dish.left - 1);
    const meat = [...crude].filter(([name]) => /poulet|dinde|porc|b[oœ]e?uf/.test(name));
    for (const [name, g] of meat) expect(raw(db).get(name)).toBe(g);
    const after = raw(db);
    const task = { recipeId: dish.recipe.id, part: "batch" as const };
    unmarkCooked(db, WEEK, task, now);
    expect(left()).toBe(0);
    markCooked(db, WEEK, [task], now);
    expect(left()).toBe(dish.left - 1);
    expect(raw(db)).toEqual(after);
    clearMealLog(db, meal.date, meal.slot);
    expect(left()).toBe(dish.left);
  }, 20_000);

  it("base cuite : un repas d'assemblage prend ses grammes ; elle rend ces plats possibles", () => {
    const db = shopped();
    markCooked(db, WEEK, "all", SUNDAY);
    const foods = readyFoods(db, SUNDAY);
    const base = foods.find((f) => f.recipe.kind === "base" && f.recipe.base_type === "proteine" && f.planned.length > 0)!;
    const meal = base.planned[0]!;
    logMeal(db, meal.date, meal.slot, "valide", { date: meal.date, time: "23:00" });
    expect(cookedLeft(db, base.recipe.id)).toBeLessThan(foods.filter((f) => f.recipe.id === base.recipe.id).reduce((n, f) => n + f.left, 0));
    const matches = fridgeView(db, SUNDAY, purchaseOverview(db, WEEK, null, []), listRecipes(db), readyBases(foods)).main;
    expect(matches.some((m) => m.recipe.ingredients.some((i) => i.base === base.recipe.slug))).toBe(true);
  }, 20_000);
  const cookedLeft = (db: Db, id: number) => listFridge(db).filter((f) => f.cooked?.recipeId === id).reduce((n, f) => n + f.quantity!, 0);

  it("« Pas cuisiné » annule « Cuisiné » ; jour corrigé ; compte ajusté ; plat jeté toujours marqué cuisiné", () => {
    const db = shopped();
    markCooked(db, WEEK, "all", SUNDAY);
    const dish = readyFoods(db, SUNDAY).find((f) => f.recipe.kind !== "base")!;
    const task = { recipeId: dish.recipe.id, part: "batch" as const };
    expect(setCookedDay(db, WEEK, task, "2026-12-21", SUNDAY)).toBe(false);
    expect(setCookedDay(db, WEEK, task, "2026-12-19", SUNDAY)).toBe(true);
    expect(cookedDays(db, WEEK).get(`${dish.recipe.id}:batch`)).toBe("2026-12-19");
    adjustCooked(db, dish.id, 1);
    expect(cookedLeft(db, dish.recipe.id)).toBe(dish.left + 1);
    for (let i = 0; i <= dish.left; i++) adjustCooked(db, dish.id, -1);
    expect(cookedLeft(db, dish.recipe.id)).toBe(0);
    expect(adjustCooked(db, dish.id, -1)).toBe(false);
    expect(cookedDays(db, WEEK).has(`${dish.recipe.id}:batch`)).toBe(true);
    toggleSkipped(db, WEEK, dish.recipe.id, SUNDAY);
    expect(cookedDays(db, WEEK).has(`${dish.recipe.id}:batch`)).toBe(false);
    expect(liveWeek(db, WEEK, SUNDAY)!.shopping.notCooked).toEqual([dish.recipe.id]);
    markCooked(db, WEEK, [task], SUNDAY);
    expect(liveWeek(db, WEEK, SUNDAY)!.shopping.notCooked).toEqual([]);
  }, 20_000);

  it("aliment noté après un repas : jamais pris pour ce repas quand on coche « Cuisiné » ensuite", () => {
    const db = shopped();
    const id = liveWeek(db, WEEK, SUNDAY)!.batch.dishes!.find((d) => d.batch !== false && !d.base)!.slug;
    const recipe = listRecipes(db).find((r) => r.slug === id)!;
    const week = getWeek(db, WEEK)!;
    const [date, slot] = Object.entries(week.menu).flatMap(([d, day]) => MEAL_SLOTS.filter((s) => day[s].recipeId === recipe.id).map((s) => [d, s] as const)).sort()[0]!;
    clearFridge(db);
    logMeal(db, date, slot, "valide", { date, time: "23:00" });
    const later = { date: "2026-12-27", time: "10:00" };
    addFoods(db, "900 g de courgettes, 900 g de carottes, 900 g de tomates", { ...CTX, today: later.date });
    const before = raw(db);
    markCooked(db, WEEK, [{ recipeId: recipe.id, part: "batch" }], later);
    unmarkCooked(db, WEEK, { recipeId: recipe.id, part: "batch" }, later);
    expect(raw(db)).toEqual(before);
  }, 20_000);

  it("« Manger ce soir » : échange avec le repas où il était prévu, jamais un plat non cuisiné", () => {
    const db = shopped();
    const dishes = liveWeek(db, WEEK, SUNDAY)!.batch.dishes!.filter((d) => d.batch !== false && !d.base).map((d) => listRecipes(db).find((r) => r.slug === d.slug)!.id);
    expect(dishes.every((id) => eatCookedNow(db, id, { date: WEEK, time: "17:00" }) === null)).toBe(true);
    markCooked(db, WEEK, "all", SUNDAY);
    // Premier soir de la semaine où un plat cuisiné, prévu plus tard, peut être avancé.
    const found = [0, 1, 2, 3].map((i) => ({ date: `2026-12-${21 + i}`, time: "17:00" })).flatMap((now) => [...eatNowDishes(db, readyFoods(db, now), now)].map((id) => ({ now, id })))
      .find(({ now, id }) => readyFoods(db, now).find((f) => f.recipe.id === id)!.planned.length > 0)!;
    expect(found).toBeDefined();
    const count = (id: number) => Object.values(getWeek(db, WEEK)!.menu).flatMap((d) => MEAL_SLOTS.filter((s) => d[s].recipeId === id)).length;
    const n = count(found.id);
    const old = getWeek(db, WEEK)!.menu[found.now.date]!.diner.recipeId!;
    const res = eatCookedNow(db, found.id, found.now)!;
    const menu = getWeek(db, WEEK)!.menu;
    expect(menu[found.now.date]!.diner.recipeId).toBe(found.id);
    expect(count(found.id)).toBe(n);
    // Le repas d'où il vient n'est jamais laissé vide : le plat remplacé, ou le secours.
    expect(menu[res.from!.date]![res.from!.slot].recipeId).toBe(res.later);
    if (res.moved) expect(res.later).toBe(old);
    expect(res.later).not.toBeNull();
    // Une boîte prévue pour une personne ne fait pas le dîner de la famille.
    const plates = new Map(menuDays(db, WEEK, found.now).map((d) => [d.date, d.meatPlates!]));
    expect(plates.get(res.from!.date)![res.from!.slot]! + 0.5).toBeGreaterThanOrEqual(plates.get(found.now.date)!.diner!);
  }, 20_000);

  it("« Reste à cuisiner » : la viande cochée ou pesée baisse quand on cuisine ou qu'on mange", () => {
    const db = fresh();
    const r = listRecipes(db).find((x) => x.slug === "plaque-poulet-legumes-rotis")!;
    const o = placementOptions(db, WEEK, [r.id], NOW).get(r.id)!.find((x) => x.ok && x.slot === "diner")!;
    placeMeal(db, WEEK, o.date, "diner", r.id, NOW);
    addPurchase(db, { cut: "poulet", grams: 3000, weekStart: WEEK, boughtOn: "2026-12-20", addedBy: "conjoint" });
    addFoods(db, "2 steaks, colin, courgettes, jambon", CTX);
    const chicken = () => rawInFridge(db, { date: o.date, time: "10:00" }).find((f) => f.cut === "poulet");
    expect(rawInFridge(db, NOW).map((f) => [f.label, f.quantity])).toEqual([["Filets, escalopes de poulet", 3000], ["colin", null], ["Rumsteck, bavette", 2]]);
    expect(chicken()).toMatchObject({ late: true, planned: [{ date: o.date, slot: "diner", title: r.title }] });
    logMeal(db, o.date, "diner", "valide", { date: o.date, time: "10:00" });
    expect(chicken()!.quantity).toBeLessThan(3000);
    expect(chicken()!.planned).toEqual([]);
    clearMealLog(db, o.date, "diner");
    expect(chicken()!.quantity).toBe(3000);
    const all = shopped();
    const grams = (d: Db) => rawInFridge(d, SUNDAY).reduce((n, f) => n + (f.unit === "g" ? f.quantity! : 0), 0);
    const before = grams(all);
    markCooked(all, WEEK, "all", SUNDAY);
    expect(grams(all)).toBeLessThan(before);
  }, 20_000);
});

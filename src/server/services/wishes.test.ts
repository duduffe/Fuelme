import { describe, expect, it } from "vitest";
import { plateCost } from "@/domain/mealCost";
import { basesBySlug } from "@/domain/purchases";
import { avoidedIn } from "@/domain/without";
import { MEAL_SLOTS, type MealSlot } from "@/domain/types";
import { freshDb } from "../audit/harness.test-utils";
import type { Db } from "../db/client";
import { rescueDish } from "../db/recipes";
import { setSetting } from "../db/settings";
import { saveGuestMeal } from "../guests";
import { loadMealPlan, chooseMeal, generateWeek, getWeek, liveWeek, mealCandidates, menuDays } from "./menu";
import { listRecipes } from "./recipes";
import { repairWeek } from "./repair";
import { applyAvoided, setWeekWish, unknownFoods, weeksBetween } from "./wishes";

const WEEK = "2027-01-04";
const FRIDAY = { date: "2027-01-01", time: "18:00" };
const MONDAY = { date: WEEK, time: "05:00" };
const no = { without: [], cheap: false };

const dishes = (db: Db) => {
  const all = listRecipes(db);
  const byId = new Map(all.map((r) => [r.id, r]));
  return Object.entries(getWeek(db, WEEK)!.menu).flatMap(([date, d]) => MEAL_SLOTS.map((slot) => ({ date, slot, recipe: byId.get(d[slot].recipeId ?? -1) })));
};
const having = (db: Db, food: string) => { const b = basesBySlug(listRecipes(db)); return dishes(db).filter((d) => d.recipe && avoidedIn(d.recipe, [food], b)); };
/** Pose à la main un plat qui contient cet aliment ; rend son repas. */
function place(db: Db, food: string, now = FRIDAY): { date: string; slot: MealSlot } {
  const b = basesBySlug(listRecipes(db));
  const full = new Map(listRecipes(db).map((r) => [r.id, r]));
  for (const { date } of menuDays(db, WEEK, now)) for (const slot of ["diner", "dejeuner"] as const) {
    const hit = mealCandidates(db, WEEK, date, slot, now)!.candidates.find((c) => avoidedIn(full.get(c.recipe.id)!, [food], b));
    if (hit && typeof chooseMeal(db, WEEK, date, slot, hit.recipe.id, now) === "object") return { date, slot };
  }
  throw new Error("aucun plat");
}

describe("semaine sans…", () => {
  it("change tout de suite les repas concernés, même choisis à la main ; la liste de courses suit, le reste ne bouge pas", () => {
    const db = freshDb();
    generateWeek(db, WEEK, FRIDAY);
    place(db, "crevettes");
    const before = dishes(db);
    const hit = having(db, "crevettes").length;
    const text = setWeekWish(db, WEEK, { without: ["crevettes"], cheap: false }, FRIDAY);
    expect(text).toContain("Semaine sans crevettes.");
    expect(text).toContain(`${hit} repas changé`);
    expect(having(db, "crevettes")).toEqual([]);
    const after = dishes(db);
    expect(after.every((d) => d.recipe)).toBe(true);
    expect(after.filter((d, i) => d.recipe!.id !== before[i]!.recipe!.id)).toHaveLength(hit);
    expect(liveWeek(db, WEEK, FRIDAY)!.shopping.groups.flatMap((g) => g.items).filter((i) => /crevette/i.test(i.name))).toEqual([]);
  });

  it("courses faites : le repas change aussi, et ce qu'il faut racheter est dit", () => {
    const db = freshDb();
    generateWeek(db, WEEK, FRIDAY);
    place(db, "crevettes");
    setSetting(db, "shopping_done_week", WEEK);
    expect(setWeekWish(db, WEEK, { without: ["crevettes"], cheap: false }, MONDAY)).toMatch(/repas changé/);
    expect(having(db, "crevettes")).toEqual([]);
  });

  it("noté avant que le menu existe : il en tient compte, crudités et noix comprises ; la semaine suivante est normale", () => {
    const db = freshDb();
    expect(setWeekWish(db, WEEK, { without: ["fruits à coque", "carottes"], cheap: false }, FRIDAY)).toContain("Le menu en tiendra compte.");
    generateWeek(db, WEEK, FRIDAY);
    expect([...having(db, "fruits à coque"), ...having(db, "carottes")]).toEqual([]);
    const names = liveWeek(db, WEEK, FRIDAY)!.shopping.groups.flatMap((g) => g.items.map((i) => i.name));
    expect(names.filter((n) => /cerneaux|carotte/i.test(n))).toEqual([]);
    expect(loadMealPlan(db, WEEK, FRIDAY).intakes.map((i) => i.starter ?? "").join()).not.toContain("carottes");
    expect(menuDays(db, "2027-01-11", FRIDAY)[0]!.avoid).toBeUndefined();
  });

  it("aucun plat possible : le repas reste libre, et se remplit quand le « sans » est retiré", () => {
    const db = freshDb();
    generateWeek(db, WEEK, FRIDAY);
    expect(setWeekWish(db, WEEK, { without: ["lait"], cheap: false }, FRIDAY)).toMatch(/sans plat possible/);
    expect(having(db, "lait")).toEqual([]);
    expect(dishes(db).some((d) => !d.recipe)).toBe(true);
    setWeekWish(db, WEEK, no, FRIDAY);
    expect(dishes(db).every((d) => d.recipe)).toBe(true);
  });

  it("le secours évite aussi l'aliment, et une réparation ne le ramène pas", () => {
    const db = freshDb();
    generateWeek(db, WEEK, FRIDAY);
    setWeekWish(db, WEEK, { without: ["crevettes"], cheap: false }, FRIDAY);
    expect(rescueDish(db, false)!.title).toMatch(/crevettes/);
    expect(rescueDish(db, false, menuDays(db, WEEK, FRIDAY)[0]!.avoid!.diner)!.title).toMatch(/poulet/);
    repairWeek(db, WEEK, MONDAY);
    expect(having(db, "crevettes")).toEqual([]);
  });

  it("sans plats asiatiques ni fruits séchés ni poisson : menu complet", () => {
    const db = freshDb();
    const without = ["plats asiatiques", "fruits séchés", "poisson"];
    setWeekWish(db, WEEK, { without, cheap: false }, FRIDAY);
    generateWeek(db, WEEK, FRIDAY);
    expect(without.flatMap((f) => having(db, f))).toEqual([]);
    expect(dishes(db).every((d) => d.recipe)).toBe(true);
    expect(rescueDish(db, false, menuDays(db, WEEK, FRIDAY)[0]!.avoid!.diner)).toBeDefined();
  });

  it("mot inconnu signalé", () => {
    expect(unknownFoods(freshDb(), ["crevettes", "topinambourg"])).toEqual(["topinambourg"]);
  });
});

it("invités : seul leur repas change", () => {
  const db = freshDb();
  generateWeek(db, WEEK, FRIDAY);
  const { date, slot } = place(db, "crevettes");
  const elsewhere = having(db, "crevettes").filter((d) => d.date !== date || d.slot !== slot).length;
  saveGuestMeal(db, { adults: 2, bigEaters: 0, children: 0, label: "", date, slot: slot as "diner", lighten: false, without: ["crevettes"] }, FRIDAY.date);
  expect(applyAvoided(db, weeksBetween(date, date), FRIDAY)).toContain("1 repas changé.");
  expect(having(db, "crevettes")).toHaveLength(elsewhere);
  expect(chooseMeal(db, WEEK, date, slot, listRecipes(db).find((r) => r.protein_main === "crevettes" && !r.is_sos)!.id, FRIDAY)).toBe("incompatible");
});

describe("semaine pas chère", () => {
  const plates = (db: Db) => {
    const b = basesBySlug(listRecipes(db));
    const mains = dishes(db).filter((d) => d.slot === "dejeuner" || d.slot === "diner").map((d) => d.recipe!);
    return { cost: mains.reduce((t, r) => t + plateCost(r, b), 0) / mains.length, protein: Math.min(...mains.map((r) => r.macros_athlete.protein_g)), n: mains.length };
  };
  it("avant les courses : menu refait, nettement moins cher, protéines tenues, choix à la main gardé", () => {
    const db = freshDb();
    generateWeek(db, WEEK, FRIDAY);
    const usual = plates(db);
    expect(setWeekWish(db, WEEK, { without: [], cheap: true }, FRIDAY)).toContain("refaits");
    const cheap = plates(db);
    expect(cheap.n).toBe(14);
    expect(cheap.cost).toBeLessThan(usual.cost * 0.9);
    expect(cheap.protein).toBeGreaterThanOrEqual(35);
    const { date, slot } = place(db, "crevettes");
    generateWeek(db, WEEK, FRIDAY);
    expect(having(db, "crevettes")).toContainEqual(expect.objectContaining({ date, slot }));
  });
  it("courses passées : les plats restent", () => {
    const db = freshDb();
    generateWeek(db, WEEK, FRIDAY);
    const before = getWeek(db, WEEK)!.menu;
    expect(setWeekWish(db, WEEK, { without: [], cheap: true }, MONDAY)).toContain("Les courses sont passées");
    expect(getWeek(db, WEEK)!.menu).toEqual(before);
  });
});

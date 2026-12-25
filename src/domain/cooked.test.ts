import { describe, expect, it } from "vitest";
import { cookedFoods, keepUntil, takeCooked, type CookedRow } from "./cooked";
import type { WeekMenu } from "./menu";
import { MEAL_SLOTS } from "./types";

const WEEK = "2026-12-21";
type R = Parameters<typeof takeCooked>[1];
const chili: R = { id: 1, slug: "chili", kind: "plat", protein_main: "boeuf", ingredients: [], storage: { mode: "frigo", keeps_days: 4 } } as unknown as R;
const soup: R = { id: 2, slug: "soupe", kind: "plat", protein_main: "vegetal", ingredients: [], storage: { mode: "congelateur", keeps_days: 60 } } as unknown as R;
const base: R = { id: 3, slug: "base-poulet", kind: "base", base_type: "proteine", protein_main: "poulet", ingredients: [], storage: { mode: "sous_vide", keeps_days: 5 } } as unknown as R;
const wok: R = { id: 4, slug: "wok", kind: "plat", protein_main: "poulet", ingredients: [{ base: "base-poulet" }] } as unknown as R;
const row = (p: Partial<CookedRow>): CookedRow => ({ id: 1, recipeId: 1, part: "batch", week: WEEK, cookedOn: "2026-12-20", left: 2, ...p });
const menu = (at: Record<string, number>): WeekMenu => {
  const out: Record<string, Record<string, { recipeId: number | null; relaxed: [] }>> = {};
  for (const [k, id] of Object.entries(at)) {
    const [date, slot] = k.split("#") as [string, string];
    out[date] ??= Object.fromEntries(MEAL_SLOTS.map((s) => [s, { recipeId: null, relaxed: [] }]));
    out[date][slot] = { recipeId: id, relaxed: [] };
  }
  return out as unknown as WeekMenu;
};

describe("déjà cuisiné", () => {
  it("date limite : durée de la fiche plafonnée à 3 jours pour la viande cuite, base congelée sans date", () => {
    expect(keepUntil(chili, "batch", "2026-12-20")).toBe("2026-12-23");
    expect(keepUntil(base, "midweek", "2026-12-23")).toBe("2026-12-28");
    expect(keepUntil(base, "freezer", "2026-12-20")).toBeNull();
  });

  it("le plus urgent d'abord, le congélateur à la fin ; seuls les repas à venir sont « prévus »", () => {
    const foods = cookedFoods({
      rows: [row({ id: 1, recipeId: 2 }), row({ id: 2, recipeId: 3, left: 600 }), row({ id: 3 })], recipes: [chili, soup, base, wok],
      menu: menu({ "2026-12-21#diner": 1, "2026-12-22#diner": 1, "2026-12-23#dejeuner": 4 }), today: "2026-12-22",
      over: (d) => d < "2026-12-22", logged: () => false,
    });
    expect(foods.map((f) => [f.recipe.slug, f.place, f.expired])).toEqual([["chili", "frigo", false], ["base-poulet", "sous_vide", false], ["soupe", "congelateur", false]]);
    expect(foods[0]!.planned).toEqual([{ date: "2026-12-22", slot: "diner" }]);
    expect(foods[1]!.planned).toEqual([{ date: "2026-12-23", slot: "dejeuner" }]);
  });

  it("date dépassée : signalée", () => {
    const [f] = cookedFoods({ rows: [row({})], recipes: [chili], menu: {}, today: "2026-12-24", over: () => false, logged: () => false });
    expect(f).toMatchObject({ expired: true, until: "2026-12-23" });
  });

  it("un repas prend d'abord au frigo, le congélateur ensuite, et ne prend jamais une cuisson du mercredi avant le mercredi", () => {
    const rows = [row({ id: 1, recipeId: 3, part: "freezer", left: 300 }), row({ id: 2, recipeId: 3, left: 200 }), row({ id: 3, recipeId: 3, part: "midweek", cookedOn: "2026-12-23", left: 500 })];
    expect(takeCooked(rows, base, 300, { date: "2026-12-22", week: WEEK })).toEqual({ taken: 300, uses: [{ itemId: 2, quantity: 200 }, { itemId: 1, quantity: 100 }] });
    expect(takeCooked(rows, base, 400, { date: "2026-12-24", week: WEEK })).toEqual({ taken: 400, uses: [{ itemId: 3, quantity: 400 }] });
    expect(takeCooked(rows, base, 1000, { date: "2026-12-22", week: WEEK }).taken).toBe(200);
  });

  it("une cuisson d'une autre semaine ne sert plus si elle est périmée ou s'il n'en reste qu'un fond", () => {
    const next = { date: "2026-12-28", week: "2026-12-28" };
    const rows = () => [row({ id: 1, recipeId: 3, left: 400 }), row({ id: 2, recipeId: 3, part: "freezer", left: 80 }), row({ id: 3, recipeId: 3, part: "freezer", left: 240 })];
    expect(takeCooked(rows(), base, 1000, next)).toEqual({ taken: 240, uses: [{ itemId: 3, quantity: 240 }] });
    // Dans sa semaine, tout sert, même mangé un jour trop tard.
    expect(takeCooked(rows(), base, 1000, { date: "2026-12-27", week: WEEK }).taken).toBe(720);
  });

  it("ce qui ne servira plus s'en va tout seul : un fond de base que rien n'attend, un plat périmé à la fin de sa semaine", () => {
    const shown = (today: string, rows: CookedRow[]) => cookedFoods({ rows, recipes: [chili, soup, base, wok], menu: menu({ "2026-12-23#dejeuner": 4 }), today, over: (d) => d < today, logged: () => false }).map((f) => f.id);
    const rows = [row({ id: 1, recipeId: 3, left: 70 }), row({ id: 2 }), row({ id: 3, recipeId: 2 }), row({ id: 4, recipeId: 3, part: "freezer", left: 240 })];
    expect(shown("2026-12-22", rows)).toEqual([2, 1, 3, 4]);
    expect(shown("2026-12-24", rows)).toEqual([2, 3, 4]);
    expect(shown("2026-12-28", rows)).toEqual([3, 4]);
  });
});

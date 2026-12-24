import { describe, expect, it } from "vitest";
import type { WeekMenu } from "./menu";
import { shoppingKey } from "./shopping";
import { affectedMeals, batchDone, replacementExclusions } from "./weekFixes";
import type { MealSlot } from "./types";

type Ing = { name: string; unit: "g" | "ml" | "piece"; base: string | null };
const ing = (name: string, unit: Ing["unit"] = "g", base: string | null = null): Ing => ({ name, unit, base });
const r = (id: number, slug: string, extra: { kind?: "plat" | "base"; batch_cooking?: boolean; ingredients: Ing[] }) => ({
  id, slug, title: slug, kind: extra.kind ?? ("plat" as const), batch_cooking: extra.batch_cooking ?? true, ingredients: extra.ingredients,
});

const poulet = r(1, "poulet-vapeur", { kind: "base", ingredients: [ing("Blanc de poulet")] });
const wok = r(2, "wok-poulet", { batch_cooking: false, ingredients: [ing("poulet", "g", "poulet-vapeur"), ing("Poivron", "piece")] });
const mijote = r(3, "mijote-boeuf", { ingredients: [ing("Paleron"), ing("Carotte")] });
const autreBatch = r(4, "roti-dinde", { ingredients: [ing("Rôti de dinde")] });
const omelette = r(5, "poelee-du-jour", { batch_cooking: false, ingredients: [ing("Courgette", "piece")] });
const autreBase = r(6, "lentilles-cuites", { kind: "base", ingredients: [ing("Lentilles")] });
const assemblageLentilles = r(7, "salade-lentilles", { batch_cooking: false, ingredients: [ing("lentilles", "g", "lentilles-cuites")] });
const recipes = [poulet, wok, mijote, autreBatch, omelette, autreBase, assemblageLentilles];

const pick = (recipeId: number | null) => ({ recipeId, relaxed: [] });
const day = (p: Partial<Record<MealSlot, number>>) => ({
  petit_dejeuner: pick(p.petit_dejeuner ?? null), dejeuner: pick(p.dejeuner ?? null), collation: pick(p.collation ?? null), diner: pick(p.diner ?? null),
});
const WEEK = "2026-12-07";
const menu: WeekMenu = {
  "2026-12-07": day({ diner: mijote.id }),
  "2026-12-08": day({ dejeuner: mijote.id, diner: wok.id }),
  "2026-12-09": day({ diner: wok.id }),
};

describe("repas touchés", () => {
  it("rien de marqué : aucun repas", () => {
    expect(affectedMeals(menu, recipes, { missing: [], notCooked: [] }, WEEK)).toEqual([]);
  });

  it("article pas trouvé : les repas qui l'utilisent, à partir d'aujourd'hui seulement", () => {
    const got = affectedMeals(menu, recipes, { missing: [shoppingKey("carotte", "g")], notCooked: [] }, "2026-12-08");
    expect(got).toEqual([{ date: "2026-12-08", slot: "dejeuner", recipeId: mijote.id, title: "mijote-boeuf", missing: ["Carotte"], notCooked: [] }]);
  });

  it("article d'une base pas trouvé : les plats d'assemblage sur cette base sont touchés", () => {
    const got = affectedMeals(menu, recipes, { missing: [shoppingKey("Blanc de poulet", "g")], notCooked: [] }, WEEK);
    expect(got.map((m) => [m.date, m.slot, m.missing])).toEqual([
      ["2026-12-08", "diner", ["Blanc de poulet"]],
      ["2026-12-09", "diner", ["Blanc de poulet"]],
    ]);
  });

  it("même nom mais autre unité : pas le même article", () => {
    expect(affectedMeals(menu, recipes, { missing: [shoppingKey("Carotte", "piece")], notCooked: [] }, WEEK)).toEqual([]);
  });

  it("un aromate, un fond de placard ou une petite quantité : le plat se fait sans, aucun repas à changer", () => {
    const line = (name: string, unit: Ing["unit"], quantity: number, more: object = {}) => ({ ...ing(name, unit), quantity, ...more });
    const curry = {
      ...r(8, "curry-poulet", { ingredients: [] }), servings_famille: 4,
      ingredients: [line("filets de poulet", "g", 75), line("persil", "piece", 1), line("feta", "g", 100), line("crème légère 15 %", "ml", 200), line("huile d'olive", "ml", 200, { pantry: true })],
    };
    const curryMenu: WeekMenu = { "2026-12-09": day({ diner: curry.id }) };
    const hit = (name: string, unit: Ing["unit"], recipe = curry) => affectedMeals(curryMenu, [recipe], { missing: [shoppingKey(name, unit)], notCooked: [] }, WEEK).length;
    for (const [name, unit] of [["persil", "piece"], ["feta", "g"], ["huile d'olive", "ml"]] as const) expect(hit(name, unit), name).toBe(0);
    for (const [name, unit] of [["filets de poulet", "g"], ["crème légère 15 %", "ml"]] as const) expect(hit(name, unit), name).toBe(1);
    // Une collation pour une personne : 100 g, c'est l'essentiel.
    expect(hit("feta", "g", { ...curry, servings_famille: 1 })).toBe(1);
  });

  it("plat ou base pas cuisiné : ses repas, et ceux des plats qui utilisent la base", () => {
    const got = affectedMeals(menu, recipes, { missing: [], notCooked: [mijote.id, poulet.id] }, WEEK);
    expect(got.map((m) => [m.date, m.slot, m.notCooked])).toEqual([
      ["2026-12-07", "diner", ["mijote-boeuf"]],
      ["2026-12-08", "dejeuner", ["mijote-boeuf"]],
      ["2026-12-08", "diner", ["poulet-vapeur"]],
      ["2026-12-09", "diner", ["poulet-vapeur"]],
    ]);
  });
});

describe("remplaçants écartés", () => {
  it("avant le batch : seuls les plats qui ont le même problème", () => {
    const ex = replacementExclusions(menu, recipes, { missing: [shoppingKey("Paleron", "g")], notCooked: [] }, WEEK, "2026-12-04");
    expect([...ex]).toEqual([mijote.id]);
  });

  it("batch passé : ni nouveau plat du batch, ni assemblage sur une base non cuite", () => {
    expect(batchDone(WEEK, "2026-12-06")).toBe(true);
    expect(batchDone(WEEK, "2026-12-05")).toBe(false);
    const ex = replacementExclusions(menu, recipes, { missing: [], notCooked: [mijote.id] }, WEEK, "2026-12-08");
    // mijoté pas cuisiné, rôti jamais prévu, salade de lentilles sur une base non cuite.
    expect([...ex].sort()).toEqual([mijote.id, autreBatch.id, assemblageLentilles.id].sort());
    // Restent : le wok sur la base de poulet cuite et la cuisson du jour.
    expect(ex.has(wok.id)).toBe(false);
    expect(ex.has(omelette.id)).toBe(false);
  });

  it("base pas cuisinée : ses plats d'assemblage sont écartés", () => {
    const ex = replacementExclusions(menu, recipes, { missing: [], notCooked: [poulet.id] }, WEEK, "2026-12-08");
    expect(ex.has(wok.id)).toBe(true);
    expect(ex.has(mijote.id)).toBe(false);
  });
});

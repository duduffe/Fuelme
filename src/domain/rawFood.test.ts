import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { RecipeFileSchema } from "./recipe.schema";
import { cutOfName, MEAT_CUTS, SOS_IDEA_MAX_MIN } from "./purchases";
import { isRawProtein, quickIdeas, rawFoods, type RawSource } from "./rawFood";

const catalog = RecipeFileSchema.parse(JSON.parse(readFileSync("seed_recipes.json", "utf8"))).map((r, i) => ({ ...r, id: i + 1 }));
const src = (p: Partial<RawSource>): RawSource => ({ kind: "food", id: 1, name: "filets de poulet", quantity: 500, unit: "g", since: "2026-12-20", ...p });
const recipe = (id: number, name: string, minutes: number) =>
  ({ id, slug: `r${id}`, title: `Plat ${id}`, kind: "plat", ingredients: [{ name, quantity: 500, unit: "g" }], prep_active_min: minutes, temps_cuisson_autonome_min: 0 }) as unknown as Parameters<typeof quickIdeas>[1][number];

describe("reste à cuisiner", () => {
  it("viande et poisson crus seulement", () => {
    for (const n of ["escalopes de poulet", "un steak", "poulet", "steak haché 5 %", "colin", "crevettes crues", "gnocchi"]) expect(isRawProtein(n), n).toBe(true);
    for (const n of ["jambon blanc", "reste de poulet", "crevettes cuites", "saumon fumé", "courgettes", "bouillon de volaille", "thon au naturel"]) expect(isRawProtein(n), n).toBe(false);
  });

  it("« steak » seul : bœuf à griller ; steak haché, végétal ou de soja à part", () => {
    expect(["steaks", "steak de bœuf", "steak haché", "steak végétal", "steak de soja"].map((n) => cutOfName(n)?.id)).toEqual(["boeuf_griller", "boeuf_griller", "boeuf_hache", undefined, undefined]);
  });

  it("même morceau regroupé, le plus ancien d'abord, en retard après 2 jours, repas prévu", () => {
    const r = recipe(1, "escalopes de poulet", 20);
    const foods = rawFoods({
      sources: [src({ since: "2026-12-22" }), src({ kind: "purchase", id: 2, cut: "poulet", quantity: 300, since: "2026-12-21" }), src({ id: 3, name: "colin", since: "2026-12-10" }), src({ id: 4, name: "rumsteck", quantity: 0 })],
      meals: [{ date: "2026-12-24", slot: "diner", recipe: r }], recipes: [r], today: "2026-12-24",
    });
    expect(foods.map((f) => [f.label, f.quantity, f.since, f.late, f.planned.length])).toEqual([["colin", 500, "2026-12-10", false, 0], ["Filets, escalopes de poulet", 800, "2026-12-21", true, 1]]);
  });

  it("viande de la liste qu'un repas attend : déjà au congélateur s'il le fallait, rien à lui rappeler", () => {
    const r = recipe(1, "escalopes de poulet", 20);
    const late = (sources: RawSource[], planned: boolean) => rawFoods({ sources, meals: planned ? [{ date: "2026-12-26", slot: "diner", recipe: r }] : [], recipes: [r], today: "2026-12-24" })[0]!.late;
    expect(late([src({ listed: true })], true)).toBe(false);
    expect(late([src({ listed: true })], false)).toBe(true);
    expect(late([src({ listed: true }), src({ kind: "purchase", id: 2, cut: "poulet" })], true)).toBe(true);
  });

  it("achat pesé : tous les morceaux sauf le jambon", () => {
    const foods = rawFoods({ sources: MEAT_CUTS.map((c, id) => src({ kind: "purchase", id, name: c.label, cut: c.id })), meals: [], recipes: [], today: "2026-12-24" });
    expect(foods.map((f) => f.cut).sort()).toEqual(MEAT_CUTS.map((c) => c.id).filter((c) => c !== "jambon").sort());
    expect(foods.filter((f) => !f.late).map((f) => f.cut).sort()).toEqual(["gnocchi", "quenelles"]);
  });

  it("catalogue réel : gnocchi en 35 min au plus, un rôti jamais", () => {
    const ideas = (cut: string) => quickIdeas(rawFoods({ sources: [src({ kind: "purchase", cut })], meals: [], recipes: catalog, today: "2026-12-20" })[0]!, catalog);
    expect(ideas("gnocchi").map((r) => r.slug)).toContain("gnocchi-poeles-poulet-courgettes-tomates");
    for (const r of ideas("gnocchi")) expect(r.prep_active_min + r.temps_cuisson_autonome_min).toBeLessThanOrEqual(SOS_IDEA_MAX_MIN);
    expect(ideas("roti_boeuf")).toEqual([]);
  });

  it("recettes rapides : les plus courtes, 35 min au plus, rien pour un fond de paquet", () => {
    const list = [recipe(1, "escalopes de poulet", 30), recipe(2, "escalopes de poulet", 10), recipe(3, "escalopes de poulet", 60), recipe(4, "colin", 5)];
    const [food] = rawFoods({ sources: [src({})], meals: [], recipes: list, today: "2026-12-20" });
    expect(quickIdeas(food!, list).map((r) => r.id)).toEqual([2, 1]);
    expect(quickIdeas({ ...food!, quantity: 60 }, list)).toEqual([]);
  });
});

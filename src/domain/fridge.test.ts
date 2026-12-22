import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fridgeMatches, meatCutsOf, parseFridgeText, subtractFridge, unusedFoods, type Available, type FridgeItem } from "./fridge";
import { RecipeFileSchema } from "./recipe.schema";
import type { ShoppingGroup, ShoppingItem } from "./shopping";

const file = RecipeFileSchema.parse(JSON.parse(readFileSync("./seed_recipes.json", "utf8")));
const catalog = (Array.isArray(file) ? file : (file as { recipes: typeof file }).recipes).map((r, i) => ({ ...r, id: i + 1 }));
const have = (text: string): Available[] => parseFridgeText(text).map((p) => ({ label: p.name, quantity: p.quantity, unit: p.unit }));
const item = (id: number, text: string): FridgeItem => ({ id, addedOn: "2026-12-21", ...parseFridgeText(text)[0]! });

describe("Mon frigo : lecture de la liste", () => {
  it.each([
    ["3 courgettes", { name: "courgettes", quantity: 3, unit: "piece", note: null }],
    ["600 g de filets de poulet", { name: "filets de poulet", quantity: 600, unit: "g", note: null }],
    ["1,2 kg de rôti de porc", { name: "rôti de porc", quantity: 1200, unit: "g", note: null }],
    ["feta 200g", { name: "feta", quantity: 200, unit: "g", note: null }],
    ["œufs x6", { name: "œufs", quantity: 6, unit: "piece", note: null }],
    ["une aubergine", { name: "aubergine", quantity: 1, unit: "piece", note: null }],
    ["2 boîtes de tomates pelées", { name: "tomates pelées", quantity: null, unit: null, note: "2 boîtes" }],
    ["un reste de ratatouille", { name: "reste de ratatouille", quantity: null, unit: null, note: null }],
    ["du brocoli", { name: "brocoli", quantity: null, unit: null, note: null }],
    ["50 cl de lait", { name: "lait", quantity: 500, unit: "ml", note: null }],
    ["bœuf haché 5 % 400 g", { name: "bœuf haché 5 %", quantity: 400, unit: "g", note: null }],
    ["skyr 0 %", { name: "skyr 0 %", quantity: null, unit: null, note: null }],
    ["gnocchi", { name: "gnocchi", quantity: null, unit: null, note: null }],
    ["lentilles", { name: "lentilles", quantity: null, unit: null, note: null }],
  ])("%s", (text, expected) => expect(parseFridgeText(text)).toEqual([expected]));

  it("sépare virgules, lignes et « et », sans couper une décimale", () => {
    expect(parseFridgeText("courgettes, 1,5 kg de carottes,2 poivrons\n- feta et du riz ; , 12").map((x) => [x.name, x.quantity]))
      .toEqual([["courgettes", null], ["carottes", 1500], ["poivrons", 2], ["feta", null], ["riz", null]]);
    expect(parseFridgeText("  ")).toEqual([]);
  });
});

describe("Mon frigo : viande crue reconnue", () => {
  it("un morceau, une espèce, ou rien", () => {
    expect(meatCutsOf("filets de poulet")).toEqual(["poulet"]);
    expect(meatCutsOf("poulet")).toEqual(["poulet", "cuisses_poulet"]);
    for (const n of ["reste de poulet", "poulet cuit", "blanc de dinde en tranches", "courgettes", "saumon"]) expect(meatCutsOf(n), n).toEqual([]);
  });
});

describe("Mon frigo : recettes possibles", () => {
  it("poulet et légumes : des plats faisables, les plus complets d'abord", () => {
    const m = fridgeMatches(have("poulet, courgettes, poivrons, skyr"), catalog);
    expect(m[0]!.missing).toEqual([]);
    expect(m.find((x) => x.recipe.slug === "plaque-poulet-legumes-rotis")).toMatchObject({ missing: [], uses: ["poulet", "courgettes", "poivrons", "skyr"] });
    const counts = m.map((x) => x.missing.length);
    expect(counts).toEqual([...counts].sort((a, b) => a - b));
  });

  it("ce qui manque est nommé ; quantité trop faible : à compléter", () => {
    const only = fridgeMatches(have("courgettes, poivrons"), catalog).find((x) => x.recipe.slug === "plaque-poulet-legumes-rotis")!;
    expect(only.missing).toEqual(["aiguillettes de poulet"]);
    const few = fridgeMatches(have("100 g de filets de poulet, 3 courgettes, 3 poivrons"), catalog).find((x) => x.recipe.slug === "plaque-poulet-legumes-rotis")!;
    expect(few.missing).toEqual(["aiguillettes de poulet (à compléter)"]);
  });

  it("ni base, ni SOS, ni recette retirée ; aromates et placard seuls ne donnent rien", () => {
    const all = fridgeMatches(have("poulet, courgettes"), catalog.map((r) => (r.slug === "plaque-poulet-legumes-rotis" ? { ...r, retired: "mine" } : r)));
    expect(all.some((m) => m.recipe.kind === "base" || m.recipe.is_sos || m.recipe.slug === "plaque-poulet-legumes-rotis")).toBe(false);
    expect(fridgeMatches(have("ail, citron, riz"), catalog)).toEqual([]);
  });

  it("plat d'assemblage : seulement avec une viande déjà cuite, qui ne remplace pas une viande crue", () => {
    const isAssembly = (r: (typeof catalog)[number]) => r.ingredients.some((i) => i.base && catalog.find((b) => b.slug === i.base)?.base_type === "proteine");
    expect(fridgeMatches(have("filets de poulet"), catalog).some((m) => isAssembly(m.recipe))).toBe(false);
    const cooked = fridgeMatches(have("reste de poulet"), catalog);
    expect(cooked.length).toBeGreaterThan(0);
    expect(cooked.every((m) => isAssembly(m.recipe))).toBe(true);
  });

  it("produits voisins non confondus", () => {
    const uses = (food: string, slugIngredient: RegExp) =>
      fridgeMatches(have(food), catalog).filter((m) => !m.recipe.ingredients.some((i) => slugIngredient.test(i.name))).map((m) => m.recipe.title);
    expect(uses("lait", /^lait/)).toEqual([]);
    expect(uses("fromage blanc", /^fromage blanc|dessert/)).toEqual([]);
    expect(uses("noix", /cerneaux de noix/)).toEqual([]);
    expect(uses("pommes", /^pommes?$/)).toEqual([]);
    expect(uses("haricots rouges", /^haricots rouges/)).toEqual([]);
  });

  it("aliment sans recette signalé ; aromates, féculents et laitages non", () => {
    const items = ["ananas", "tofu", "riz", "ail", "yaourt", "courgettes", "feta"].map((n, i) => item(i + 1, n));
    expect([...unusedFoods(items, catalog)]).toEqual([2]);
  });
});

describe("Mon frigo : liste de courses", () => {
  const line = (name: string, quantity: number, unit: ShoppingItem["unit"]): ShoppingItem => ({ key: `${name}|${unit}`, name, quantity, unit, store: "gms", pantry: false, sources: ["plat"] });
  const groups: ShoppingGroup[] = [{ store: "gms", label: "GMS", items: [
    line("courgettes", 1000, "g"), line("œufs", 4, "piece"), line("feta", 100, "g"), line("filets de poulet", 800, "g"), line("oignons émincés surgelés", 200, "g"),
  ] }];

  it("quantité connue déduite, article couvert retiré, quantité inconnue à vérifier, viande laissée aux achats", () => {
    const r = subtractFridge(groups, [item(1, "3 courgettes"), item(2, "6 œufs"), item(3, "feta"), item(4, "800 g de filets de poulet"), item(5, "2 oignons")]);
    expect(r.covered).toEqual(["œufs", "oignons émincés surgelés"]);
    expect(r.groups[0]!.items.map((i) => [i.name, i.quantity, !!i.fridge])).toEqual([["courgettes", 400, false], ["feta", 100, true], ["filets de poulet", 800, false]]);
  });

  it("laitage du dessert : des yaourts couvrent le skyr de la fiche", () => {
    const g: ShoppingGroup[] = [{ store: "gms", label: "GMS", items: [line("skyr 0 % ou yaourt (dessert de l'Athlète)", 400, "g")] }];
    expect(subtractFridge(g, [item(1, "4 yaourts")]).covered).toHaveLength(1);
  });

  it("un même aliment ne couvre pas deux fois ; frigo vide : liste inchangée", () => {
    const two: ShoppingGroup[] = [{ store: "gms", label: "GMS", items: [line("tomates", 300, "g"), { ...line("tomates", 300, "g"), key: "b" }] }];
    expect(subtractFridge(two, [item(1, "400 g de tomates")]).groups[0]!.items.map((i) => i.quantity)).toEqual([200]);
    expect(subtractFridge(groups, [])).toEqual({ groups, covered: [] });
  });
});

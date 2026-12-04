import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { baseReferenceIssues, catalogEntry } from "./bases";
import { applyConversion, conversionSuggestions } from "./conversion";
import { isAssembly } from "./menu";
import { RecipeFileSchema, RecipeSchema, type RecipeInput } from "./recipe.schema";

const catalog = RecipeFileSchema.parse(JSON.parse(readFileSync("seed_recipes.json", "utf8")));
const bases = catalog.filter((r) => r.kind === "base");
const ing = (name: string, quantity = 200, unit: "g" | "ml" | "piece" = "g") => ({ name, quantity, unit, store: "gms" as const, scope: "famille" as const });
const recipe = (ingredients: ReturnType<typeof ing>[], p: Partial<RecipeInput> = {}) =>
  RecipeSchema.parse({
    slug: "salade-poulet", title: "Salade tiède de poulet", slots: ["dejeuner", "diner"], allowed_colors: ["vert"], protein_main: "poulet",
    appliance: "poele_fonte", prep_active_min: 10, temps_cuisson_autonome_min: 5, batch_cooking: true, ingredients,
    macros_athlete: { protein_g: 38, carbs_g: 10, fat_g: 8 }, lego: { starch_options: ["riz_basmati"], instructions: "" }, ...p,
  });
const pick = (names: string[]) => conversionSuggestions(recipe(names.map((n) => ing(n))), bases).map((s) => [s.ingredient, s.base]);

describe("conversion d'une recette en plat d'assemblage (étape 6 bis)", () => {
  it("protéines déjà cuites → base ; crues, charcuterie ou rôti cru → non", () => {
    expect(pick(["blanc de poulet cuit", "Poulet rôti effiloché", "restes de poulet", "dinde rôtie", "porc effiloché"])).toEqual([
      ["blanc de poulet cuit", "base-poulet-roti-nature"],
      ["Poulet rôti effiloché", "base-poulet-roti-nature"],
      ["restes de poulet", "base-poulet-roti-nature"],
      ["dinde rôtie", "base-dinde-basse-temperature"],
      ["porc effiloché", "base-porc-effiloche"],
    ]);
    expect(pick(["filets de poulet", "rôti de dinde", "blanc de dinde en tranches", "jambon blanc", "escalopes de dinde", "saucisse de porc cuite émiettée", "bacon de porc cuit"])).toEqual([]);
  });

  it("légumes cuits → base vapeur ; légumes pour le wok → base wok ; légumes crus → non", () => {
    expect(pick(["haricots verts cuits", "légumes vapeur", "carottes vapeur", "poêlée de légumes", "brocoli sauté"])).toEqual([
      ["haricots verts cuits", "base-legumes-vapeur-fondants"],
      ["légumes vapeur", "base-legumes-vapeur-fondants"],
      ["carottes vapeur", "base-legumes-vapeur-fondants"],
      ["poêlée de légumes", "base-legumes-wok-precuits"],
      ["brocoli sauté", "base-legumes-wok-precuits"],
    ]);
    expect(pick(["courgettes", "haricots rouges cuits", "carottes râpées"])).toEqual([]);
  });

  it("sauces : tomate, barbecue / bbq, pesto ; jamais la sauce soja ni le coulis", () => {
    expect(pick(["sauce tomate", "sauce BBQ", "pesto", "sauce soja", "coulis de tomate", "sauce teriyaki"])).toEqual([
      ["sauce tomate", "sauce-tomate-basilic"],
      ["sauce BBQ", "sauce-barbecue-maison"],
      ["pesto", "pesto-basilic-amandes-colza"],
      ["sauce teriyaki", "sauce-teriyaki-maison"],
    ]);
  });

  it("quantités en pièces ignorées ; lignes déjà sur une base ignorées ; une base n'est jamais convertie", () => {
    expect(conversionSuggestions(recipe([ing("blanc de poulet cuit", 2, "piece"), ing("sauce tomate", 150, "ml")]), bases).map((s) => [s.ingredient, s.quantity])).toEqual([
      ["sauce tomate", 150],
    ]);
    expect(conversionSuggestions(bases[0]!, bases)).toEqual([]);
    // Petites prises (collation, petit-déjeuner) : pas de plat d'assemblage.
    expect(conversionSuggestions(recipe([ing("pesto")], { slots: ["collation"], lego: { starch_options: [], instructions: "" } }), bases)).toEqual([]);
  });

  it("conversion appliquée : lignes base en grammes cuits, plat d'assemblage valide et partageable", () => {
    const r = recipe([ing("blanc de poulet cuit", 450), ing("sauce tomate", 300, "ml"), ing("parmesan", 30), ing("haricots verts cuits", 600)]);
    const s = conversionSuggestions(r, bases);
    const out = RecipeSchema.parse(applyConversion(r, s.filter((x) => x.ingredient !== "haricots verts cuits")));
    expect(out.ingredients.map((i) => [i.name, i.quantity, i.unit, i.base])).toEqual([
      ["blanc de poulet cuit", 450, "g", "base-poulet-roti-nature"],
      ["sauce tomate", 300, "g", "sauce-tomate-basilic"],
      ["parmesan", 30, "g", null],
      ["haricots verts cuits", 600, "g", null],
    ]);
    expect(out.batch_cooking).toBe(false);
    expect(isAssembly({ ...out, id: 1 })).toBe(true);
    const entries = new Map(catalog.map((x) => [x.slug, catalogEntry(x)]));
    expect(baseReferenceIssues(out, entries)).toEqual([]);
    // Rien de choisi : la recette ne change pas.
    expect(RecipeSchema.parse(applyConversion(r, [])).batch_cooking).toBe(true);
  });

  it("base « Sans conjoint » jamais proposée à un plat partageable", () => {
    const eggBase = { ...bases.find((b) => b.slug === "sauce-tomate-basilic")!, egg_status: "athlete_seule" as const };
    expect(conversionSuggestions(recipe([ing("sauce tomate")]), [eggBase])).toEqual([]);
    expect(conversionSuggestions(recipe([ing("sauce tomate")], { egg_status: "athlete_seule" }), [eggBase])).toHaveLength(1);
  });
});

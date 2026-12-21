import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { flavorOf, isDiscovery, weekDiscoveries } from "./flavors";
import { rankCandidates, type MenuDay, type MenuRecipe } from "./menu";
import { RecipeFileSchema } from "./recipe.schema";

const catalog = RecipeFileSchema.parse(JSON.parse(readFileSync("seed_recipes.json", "utf8")));
const colors = { petit_dejeuner: "vert", dejeuner: "vert", collation: "vert", diner: "vert" } as const;
const day = (date: string): MenuDay => ({ date, isOffice: false, colors });
const dish = (id: number, title: string): MenuRecipe => ({
  id, slug: `plat-${id}`, title, slots: ["diner"], allowed_colors: ["vert"], office_friendly: true, is_sos: false, protein_main: "mixte",
  egg_status: "aucun", macros_athlete: { fat_g: 8 }, ingredients: [],
});
const first = (recipes: MenuRecipe[], date: string, usages: [string, number][], seed = "s") =>
  rankCandidates({ recipes, day: day(date), slot: "diner", usages: usages.map(([d, recipeId]) => ({ date: d, slot: "diner" as const, recipeId })), seed })[0]!.recipe.id;
/** Le classement doit tenir quel que soit le départage pseudo-aléatoire. */
const SEEDS = Array.from({ length: 12 }, (_, i) => `graine-${i}`);

describe("saveur d'un plat", () => {
  it("lue dans le titre, puis dans les ingrédients pour les cuisines d'ailleurs", () => {
    expect(flavorOf({ title: "Tajine de poulet aux pruneaux" })?.id).toBe("orient");
    expect(flavorOf({ title: "Colin laqué au miso et au gingembre" })?.id).toBe("japon");
    expect(flavorOf({ title: "Poulet rôti", ingredients: [{ name: "ras el hanout" }] })?.id).toBe("orient");
    expect(flavorOf({ title: "Dinde à la provençale" })).toMatchObject({ id: "provence", discovery: false });
    // Un condiment dans la fiche ne fait pas la saveur du plat.
    expect(flavorOf({ title: "Poulet rôti", ingredients: [{ name: "moutarde" }, { name: "jus de citron" }] })).toBeNull();
    expect(flavorOf(undefined)).toBeNull();
  });

  it("le catalogue propose au moins 25 déjeuners / dîners à découvrir, d'au moins 10 cuisines", () => {
    const found = catalog.filter((r) => r.kind === "plat" && r.slots.includes("diner") && isDiscovery(r));
    expect(found.length).toBeGreaterThanOrEqual(25);
    expect(new Set(found.map((r) => flavorOf(r)!.id)).size).toBeGreaterThanOrEqual(10);
  });

  it("plats à découvrir de la semaine : un plat servi deux fois ne compte qu'une fois", () => {
    const a = dish(1, "Goulash hongrois");
    expect(weekDiscoveries([a, a, dish(2, "Poulet rôti"), undefined]).map((x) => x.label)).toEqual(["Europe de l'Est"]);
  });
});

describe("classement du menu : variété des saveurs", () => {
  it("un plat à découvrir passe devant tant que la semaine n'en compte pas 3", () => {
    const recipes = [dish(1, "Poulet rôti"), dish(2, "Goulash hongrois"), dish(3, "Poulet yassa"), dish(4, "Tajine de poulet"), dish(5, "Bulgogi")];
    for (const seed of SEEDS) expect(first([recipes[0]!, recipes[1]!], "2026-12-10", [], seed)).toBe(2);
    const three: [string, number][] = [["2026-12-07", 3], ["2026-12-08", 4], ["2026-12-09", 5]];
    expect(new Set(SEEDS.map((seed) => first(recipes, "2026-12-11", three, seed)))).toContain(1);
  });

  it("pas de 3e plat de la même saveur dans la semaine s'il y a un autre choix", () => {
    const recipes = [dish(1, "Poulet à la moutarde"), dish(2, "Porc à la moutarde"), dish(3, "Dinde à la moutarde"), dish(4, "Dinde rôtie")];
    for (const seed of SEEDS) expect(first(recipes, "2026-12-10", [["2026-12-07", 1], ["2026-12-08", 2]], seed)).toBe(4);
  });

  it("un plat servi il y a moins de 4 semaines passe après un plat plus ancien, même s'il est à découvrir", () => {
    const recipes = [dish(1, "Goulash hongrois"), dish(2, "Poulet rôti")];
    for (const seed of SEEDS) {
      expect(first(recipes, "2026-12-28", [["2026-12-08", 1]], seed)).toBe(2);
      expect(first(recipes, "2026-12-28", [["2026-11-25", 1]], seed)).toBe(1);
    }
  });
});

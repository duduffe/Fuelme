import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { rankCandidates, type MenuDay, type MenuRecipe } from "./menu";
import { basesBySlug } from "./purchases";
import { RecipeFileSchema } from "./recipe.schema";
import { mainVegetable, recipeVegetables, vegetableOfName, weekVegetables } from "./vegetables";

const catalog = RecipeFileSchema.parse(JSON.parse(readFileSync("seed_recipes.json", "utf8"))).map((r, i) => ({ ...r, id: i + 1 }));
const bases = basesBySlug(catalog);

describe("variété des légumes", () => {
  it("légumes reconnus ; aromates et sauces tomate ignorés", () => {
    const id = (n: string) => vegetableOfName(n)?.id ?? null;
    expect(id("courgettes")).toBe("courgette");
    expect(id("carottes en rondelles surgelées")).toBe("carotte");
    expect(id("haricots verts extra-fins surgelés")).toBe("haricot_vert");
    expect(id("poivrons en lanières surgelés")).toBe("poivron");
    expect(id("tomates cerises")).toBe("tomate");
    expect(id("chou-fleur")).toBe("chou_fleur");
    for (const n of ["oignons émincés surgelés", "ail", "coulis de tomate", "tomates concassées", "haricots blancs cuits", "persil", "patate douce"]) expect(id(n), n).toBeNull();
  });

  it("légume principal = le plus lourd ; un plat d'assemblage hérite des légumes de sa base", () => {
    const plaque = catalog.find((r) => r.slug === "plaque-poulet-legumes-rotis")!;
    expect(recipeVegetables(plaque).map((v) => v.id)).toEqual(["courgette", "poivron"]);
    expect(mainVegetable(plaque)).toBe("courgette");
    const bowl = catalog.find((r) => r.kind !== "base" && r.ingredients.some((i) => i.base === "base-legumes-rotis-four"))!;
    expect(mainVegetable(bowl)).toBeNull();
    expect(recipeVegetables(bowl, bases).map((v) => v.id)).toEqual(expect.arrayContaining(["courgette", "poivron", "carotte"]));
  });

  it("compteur de la semaine : légumes différents, par nombre de plats", () => {
    const pick = (slug: string) => catalog.find((r) => r.slug === slug)!;
    const week = weekVegetables([pick("plaque-poulet-legumes-rotis"), pick("papillote-poulet-citron-courgettes"), pick("boeuf-carottes-doufeu")]);
    expect(week[0]).toMatchObject({ id: "courgette", dishes: 2 });
    expect(week.map((v) => v.id)).toEqual(expect.arrayContaining(["carotte", "courgette", "poivron"]));
  });

  it("à tout le reste égal, le plat dont le légume n'est pas déjà servi deux fois passe devant", () => {
    const r = (id: number, veg: string): MenuRecipe => ({
      id, slug: `plat-${id}`, title: `Plat ${id}`, slots: ["diner"], allowed_colors: ["vert"], office_friendly: true, is_sos: false, protein_main: "mixte",
      egg_status: "aucun", macros_athlete: { fat_g: 8 }, ingredients: [{ name: veg, quantity: 500 }],
    });
    const recipes = [r(1, "courgettes"), r(2, "courgettes"), r(3, "courgettes"), r(4, "brocoli")];
    const colors = { petit_dejeuner: "vert", dejeuner: "vert", collation: "vert", diner: "vert" } as const;
    const day: MenuDay = { date: "2026-12-09", isOffice: false, colors };
    const usages = [{ date: "2026-12-07", slot: "diner" as const, recipeId: 1 }, { date: "2026-12-08", slot: "diner" as const, recipeId: 2 }];
    expect(rankCandidates({ recipes, day, slot: "diner", usages, seed: "2026-12-07" })[0]!.recipe.id).toBe(4);
    // Semaine d'avant aux courgettes, rien cette semaine : le brocoli d'abord.
    const last = [{ date: "2026-12-01", slot: "diner" as const, recipeId: 1 }];
    const next: MenuDay = { date: "2026-12-07", isOffice: false, colors };
    expect(rankCandidates({ recipes: [r(2, "courgettes"), r(4, "brocoli")], day: next, slot: "diner", usages: last, seed: "2026-12-07" })[0]!.recipe.id).toBe(4);
  });
});

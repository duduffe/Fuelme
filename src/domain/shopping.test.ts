import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WeekMenu } from "./menu";
import { RecipeFileSchema } from "./recipe.schema";
import { buildShoppingList, starchNeeds, weekPreparations } from "./shopping";
import type { MealSlot } from "./types";

const seed = RecipeFileSchema.parse(JSON.parse(readFileSync("seed_recipes.json", "utf8"))).map((r, i) => ({ ...r, id: i + 1 }));
const id = (slug: string) => seed.find((r) => r.slug === slug)!.id;
const pick = (recipeId: number | null) => ({ recipeId, relaxed: [] });
const day = (p: Partial<Record<MealSlot, number | null>>) => ({
  petit_dejeuner: pick(p.petit_dejeuner ?? null), dejeuner: pick(p.dejeuner ?? null), collation: pick(p.collation ?? null), diner: pick(p.diner ?? null),
});

describe("préparations de la semaine", () => {
  it("une préparation couvre yield_athlete_meals repas (filet mignon : 2, muffins : 4)", () => {
    const menu: WeekMenu = {
      "2026-12-07": day({ diner: id("filet-mignon-basse-temp-moutarde"), collation: id("muffins-sales-jambon-brocoli") }),
      "2026-12-08": day({ dejeuner: id("filet-mignon-basse-temp-moutarde"), collation: id("muffins-sales-jambon-brocoli") }),
      "2026-12-09": day({ diner: id("filet-mignon-basse-temp-moutarde") }),
    };
    expect(weekPreparations(menu, seed).map((p) => [p.recipe.slug, p.occurrences, p.preparations])).toEqual([
      ["filet-mignon-basse-temp-moutarde", 3, 2],
      ["muffins-sales-jambon-brocoli", 2, 1],
    ]);
  });
});

describe("liste de courses", () => {
  const menu: WeekMenu = {
    "2026-12-07": day({ diner: id("filet-mignon-basse-temp-moutarde"), collation: id("muffins-sales-jambon-brocoli") }),
    "2026-12-08": day({ dejeuner: id("sos-batch-express-35min") }),
  };
  const groups = buildShoppingList({
    preparations: weekPreparations(menu, seed),
    starchCookedG: starchNeeds([
      { starch: "riz_basmati", cookedG: 160 },
      { starch: "riz_basmati", cookedG: 90 },
      { starch: "patate_douce", cookedG: 220 },
      { starch: null, cookedG: 90 },
    ]),
  });
  const item = (name: string) => groups.flatMap((g) => g.items).find((i) => i.name.startsWith(name));

  it("groupée par enseigne dans l'ordre du parcours", () => {
    expect(groups.map((g) => g.store)).toEqual(["ferme_collonges", "grand_frais", "gms"]);
    expect(groups[0]!.label).toBe("Ferme de Collonges / Boucherie André");
  });

  it("additionne part famille + part athlète d'un même ingrédient", () => {
    expect(item("filet mignon de porc")).toMatchObject({ quantity: 1020, unit: "g", store: "ferme_collonges" });
    expect(item("filets de poulet")).toMatchObject({ quantity: 1050 });
  });

  it("agrège un même ingrédient entre recettes (brocoli : muffins 300 g + batch express 600 g)", () => {
    expect(item("brocoli")).toMatchObject({ quantity: 900, store: "grand_frais", sources: ["Muffins salés jambon-brocoli (cuits à cœur)", "SOS Batch express 35 min : poulet Air Fry, brocoli vapeur & riz"] });
  });

  it("féculents Lego : grammes crus = cuits / rendement, arrondis à 10 g au-dessus", () => {
    expect(item("Riz basmati (Lego")).toMatchObject({ quantity: 100, store: "gms" }); // 250 g cuits / 2,5
    expect(item("Patate douce")).toMatchObject({ quantity: 220, store: "grand_frais" });
  });

  it("fonds de placard en fin de groupe", () => {
    const gms = groups.find((g) => g.store === "gms")!.items;
    const firstPantry = gms.findIndex((i) => i.pantry);
    expect(firstPantry).toBeGreaterThan(0);
    expect(gms.slice(firstPantry).every((i) => i.pantry)).toBe(true);
  });

  it("pièces arrondies à l'unité supérieure", () => {
    expect(item("œufs")).toMatchObject({ quantity: 6, unit: "piece" });
  });
});

import { describe, expect, it } from "vitest";
import { baseBoxes, boxLine, dishBoxes, fractionText, mealShares, starchBoxes, type StarchMeal } from "./batchBoxes";
import { RecipeSchema, type RecipeInput } from "./recipe.schema";
import type { Preparation } from "./shopping";

const dish = (meals: NonNullable<Preparation["meals"]>, over: Partial<RecipeInput> = {}): Preparation => ({
  recipe: {
    ...RecipeSchema.parse({
      slug: "chili", title: "Chili doux de dinde", slots: ["diner"], allowed_colors: ["vert"], protein_main: "dinde", appliance: "monsieur_cuisine", prep_active_min: 10, temps_cuisson_autonome_min: 25,
      ingredients: [
        { name: "dinde hachée", quantity: 600, unit: "g", store: "ferme_collonges", scope: "famille" },
        { name: "tomates concassées", quantity: 600, unit: "g", store: "gms", scope: "famille" },
      ],
      lego: { starch_options: ["riz_basmati"], instructions: "" }, macros_athlete: { protein_g: 38, carbs_g: 10, fat_g: 8 }, storage: { mode: "congelateur", keeps_days: 3, thaw_lead_h: 24 }, ...over,
    }),
    id: 1,
  },
  occurrences: meals.length, preparations: 1, meals,
});
// Semaine du lundi 4 janvier 2027.
const [MON, TUE, THU, FRI] = ["2027-01-04", "2027-01-05", "2027-01-07", "2027-01-08"] as const;
const lines = (p: Preparation) => dishBoxes(p).map((b) => boxLine(b));

describe("une boîte par repas, au bon endroit", () => {
  it("sa boîte du midi d'abord, le plat de famille prend le reste ; au frigo jusqu'au mardi, ensuite au congélateur", () => {
    expect(lines(dish([{ date: MON, slot: "diner", weight: 3, meat: 3 }, { date: TUE, slot: "dejeuner", weight: 1, meat: 1 }]))).toEqual([
      "Ta boîte de mardi midi : un quart du plat, au frigo.",
      "Le dîner de lundi : le reste, au frigo.",
    ]);
    expect(lines(dish([{ date: TUE, slot: "dejeuner", weight: 1 }, { date: THU, slot: "diner", weight: 3 }]))).toEqual([
      "Ta boîte de mardi midi : un quart du plat, au frigo.",
      "Le dîner de jeudi : le reste, au congélateur.",
    ]);
  });
  it("un seul repas : tout le plat ; trois parts égales : une part sur trois", () => {
    expect(lines(dish([{ date: FRI, slot: "diner", weight: 3 }]))).toEqual(["Le dîner de vendredi : tout le plat, au congélateur."]);
    expect(lines(dish([{ date: MON, slot: "dejeuner", weight: 1 }, { date: TUE, slot: "dejeuner", weight: 1 }, { date: THU, slot: "dejeuner", weight: 1 }])).map((l) => l.split(" : ")[1])).toEqual(["une part sur 3, au frigo.", "une part sur 3, au frigo.", "une part sur 3, au congélateur."]);
  });
  it("un plat qui ne se congèle pas reste au frigo", () => {
    expect(lines(dish([{ date: THU, slot: "diner", weight: 3 }], { storage: { mode: "sous_vide", keeps_days: 5, thaw_lead_h: 0 } }))).toEqual(["Le dîner de jeudi : tout le plat, au frigo."]);
  });
  it("la viande suit les portions de viande, le supplément ne va qu'à l'Athlète", () => {
    const shares = mealShares(dish([{ date: MON, slot: "diner", weight: 3, meat: 2, athlete: false }, { date: TUE, slot: "dejeuner", weight: 1, meat: 2 }]));
    expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    // 600 g de viande à moitié, 600 g de sauce pour un quart : 450 g sur 1 200 g.
    expect(shares[1]).toBeCloseTo(0.375);
  });
  it("la fraction la plus proche, facile à couper", () => {
    expect([0.26, 0.31, 0.5, 0.19, 0.7].map(fractionText)).toEqual(["un quart", "un tiers", "la moitié", "un cinquième", "deux tiers"]);
  });
});

describe("bases et féculents", () => {
  it("base au frigo : un seul pot ; sous vide : un sachet par jour ; la part tardive au congélateur", () => {
    const b = { fridgeG: 500, fridgeByDate: { [MON]: 200, [TUE]: 300 }, frozenByDate: {} };
    expect(baseBoxes({ ...b, vacuum: false }).map((x) => boxLine(x))).toEqual(["Un seul pot pour lundi et mardi : 500 g, au frigo."]);
    expect(baseBoxes({ ...b, frozenByDate: { [FRI]: 250 }, vacuum: true }).map((x) => boxLine(x, true))).toEqual([
      "Pour lundi : 200 g, sous vide, au frigo.", "Pour mardi : le reste, sous vide, au frigo.", "Pour vendredi : 250 g, sous vide, au congélateur.",
    ]);
  });
  it("féculent : une boîte jusqu'au mercredi, puis un sachet par repas au congélateur", () => {
    const meal = (date: string, slot: StarchMeal["slot"], cookedG: number): StarchMeal => ({ starch: "riz_basmati", date, slot, cookedG });
    expect(starchBoxes([meal(FRI, "dejeuner", 90), meal(MON, "dejeuner", 180), meal(TUE, "diner", 160), meal(MON, "diner", 0)])).toEqual([
      { label: "lundi midi et mardi soir", amount: "340 g", day: "lundi", freezer: false },
      { label: "vendredi midi", amount: "90 g", day: "vendredi", freezer: true },
    ]);
  });
});

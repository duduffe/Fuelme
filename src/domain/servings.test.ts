import { describe, expect, it } from "vitest";
import type { MenuPick, WeekMenu } from "./menu";
import { RecipeSchema, type RecipeInput } from "./recipe.schema";
import { asideText, fractionText, keptText, mealShares, servingOf, shareText, weekServings } from "./servings";
import { DEFAULT_HOUSEHOLD, weekPreparations, type Preparation } from "./shopping";
import { MEAL_SLOTS, type MealSlot } from "./types";

const ing = (name: string, quantity: number, over: Partial<RecipeInput["ingredients"][number]> = {}): RecipeInput["ingredients"][number] => ({ name, quantity, unit: "g", store: "gms", scope: "famille", ...over });
const recipe = (over: Partial<RecipeInput>) => ({
  ...RecipeSchema.parse({
    slug: "crevettes", title: "Crevettes au brocoli", slots: ["diner", "dejeuner"], allowed_colors: ["vert"], protein_main: "crevettes", appliance: "wok_inox", prep_active_min: 10, temps_cuisson_autonome_min: 0,
    batch_cooking: false, yield_athlete_meals: 2,
    ingredients: [ing("crevettes", 680), ing("crevettes", 50, { scope: "athlete" }), ing("brocoli", 800), ing("sauce soja", 40, { unit: "ml" }), ing("ail", 2, { unit: "piece" }), ing("skyr (dessert de l'Athlète)", 100, { scope: "athlete" })],
    lego: { starch_options: ["riz_basmati"], instructions: "" }, macros_athlete: { protein_g: 38, carbs_g: 10, fat_g: 8 }, steps_md: "1. Cuire.", ...over,
  }),
  id: 1,
});
// Mercredi 6 et jeudi 7 janvier 2027 ; le conjoint déjeune dehors.
const [WED, THU] = ["2027-01-06", "2027-01-07"] as const;
const pick = (recipeId: number | null): MenuPick => ({ recipeId, relaxed: [] });
const menuOf = (...meals: readonly (readonly [string, MealSlot])[]): WeekMenu => {
  const out: WeekMenu = {};
  for (const [date, slot] of meals) {
    out[date] ??= Object.fromEntries(MEAL_SLOTS.map((s) => [s, pick(null)])) as WeekMenu[string];
    out[date]![slot] = pick(1);
  }
  return out;
};
const week = (r: ReturnType<typeof recipe>, meals: readonly (readonly [string, MealSlot])[], partner = true) =>
  weekServings(weekPreparations(menuOf(...meals), [r], { household: DEFAULT_HOUSEHOLD, partnerPresent: (_, slot) => partner && slot === "diner" }));

describe("ce qui se cuisine et se sert à un repas", () => {
  it("les quantités de ceux qui mangent, pas celles de la fiche ; sans le dessert, servi à part", () => {
    const s = week(recipe({}), [[WED, "diner"]]).get(`${WED}:diner`)!;
    // Trois portions de viande sur les cinq de la fiche, et son supplément ; 3,6 assiettes de légumes sur 4,6.
    expect(s.ingredients).toEqual([
      { name: "crevettes", quantity: 460, unit: "g" }, { name: "brocoli", quantity: 630, unit: "g" }, { name: "sauce soja", quantity: 30, unit: "ml" }, { name: "ail", quantity: 2, unit: "piece" },
    ]);
    // 136 g et 50 g de supplément, sur 458 g.
    expect(s.mine).toBeCloseTo(0.406, 2);
    expect(shareText(s)).toBe("un gros tiers du plat");
  });
  it("toute la fiche : ses quantités, au gramme près", () => {
    const r = recipe({ yield_athlete_meals: 1, ingredients: [ing("skyr", 305), ing("avoine", 33)] });
    expect(week(r, [[WED, "petit_dejeuner"]]).get(`${WED}:petit_dejeuner`)).toMatchObject({ ingredients: [{ quantity: 305 }, { quantity: 33 }], mine: null, aside: null });
  });
  it("repris le lendemain midi : une seule cuisson pour les deux, et la part à garder avant de servir", () => {
    const s = week(recipe({}), [[WED, "diner"], [THU, "dejeuner"]]);
    const dinner = s.get(`${WED}:diner`)!;
    expect(dinner.ingredients.slice(0, 2)).toEqual([{ name: "crevettes", quantity: 590, unit: "g" }, { name: "brocoli", quantity: 800, unit: "g" }]);
    expect(asideText(dinner.aside!, "ta boîte")).toBe("Avant de servir, mets un quart du plat de côté : c'est ta boîte de demain.");
    expect(`${shareText(dinner)}, ${keptText(dinner)}`).toBe("un gros tiers du reste, une fois un quart du plat gardé pour demain midi");
    expect(keptText(s.get(`${THU}:dejeuner`))).toBeNull();
    // Sa boîte : tout est pour elle.
    expect(shareText(s.get(`${THU}:dejeuner`))).toBeNull();
  });
  it("le dîner du dimanche fait la boîte du lundi : deux menus, une seule cuisson", () => {
    const [SUN, MON] = ["2027-01-10", "2027-01-11"] as const;
    const prep = (meal: readonly [string, MealSlot]) => weekPreparations(menuOf(meal), [recipe({})], { household: DEFAULT_HOUSEHOLD, partnerPresent: (_, slot) => slot === "diner" });
    const dinner = weekServings([...prep([SUN, "diner"]), ...prep([MON, "dejeuner"])]).get(`${SUN}:diner`)!;
    expect(dinner.ingredients[0]).toMatchObject({ name: "crevettes", quantity: 640 });
    expect(asideText(dinner.aside!, "ta boîte")).toMatch(/^Avant de servir, mets un quart du plat de côté/);
  });
  it("plat du batch : chaque repas a déjà sa boîte, rien à mettre de côté", () => {
    expect(week(recipe({ batch_cooking: true }), [[WED, "diner"], [THU, "dejeuner"]]).get(`${WED}:diner`)!.aside).toBeNull();
  });
  it("seule à table : tout est pour elle ; le conjoint absent, sa part grandit", () => {
    const home = week(recipe({}), [[WED, "diner"]], false).get(`${WED}:diner`)!;
    expect(shareText(home)).toBe("un peu plus de la moitié du plat");
    expect(week(recipe({}), [[THU, "dejeuner"]]).get(`${THU}:dejeuner`)!.mine).toBeNull();
  });
  it("plat complet : une part de tout le plat, celle de la fiche quand elle la dit ; les wraps se comptent", () => {
    const pizza = recipe({ yield_athlete_meals: 1, starch_included: true, ingredients: [ing("farine", 400), ing("skyr 0 %", 400), ing("garniture", 750), ing("jambon", 300), ing("jambon", 20, { scope: "athlete" })] });
    const part = (over: object) => shareText(week({ ...pizza, ...over }, [[WED, "diner"]]).get(`${WED}:diner`));
    expect(part({})).toBe("un quart du plat");
    expect(part({ steps_md: "4. Part Athlète : 1/5 des pizzas + jambon." })).toBe("un cinquième du plat");
    expect(part({ lego: { starch_options: [], instructions: "2 wraps garnis ; Jour Rouge : 3 wraps" } })).toBe("2 wraps");
  });
  it("Athlète absente : personne à servir de sa part", () => {
    const p = weekPreparations(menuOf([WED, "diner"]), [recipe({})], { household: DEFAULT_HOUSEHOLD, partnerPresent: () => true, athleteAway: () => true })[0]!;
    expect(servingOf(p, p.meals![0]!)).toMatchObject({ mine: null, ingredients: [{ quantity: 270 }, { quantity: 450 }, {}, {}] });
  });
});

describe("partage d'un plat", () => {
  const dish = (meals: NonNullable<Preparation["meals"]>): Preparation => ({
    recipe: recipe({ ingredients: [ing("dinde hachée", 600, { store: "ferme_collonges" }), ing("tomates", 600)] }), occurrences: meals.length, preparations: 1, meals,
  });
  it("la viande suit les portions de viande", () => {
    const shares = mealShares(dish([{ date: WED, slot: "diner", weight: 3, meat: 2, athlete: false }, { date: THU, slot: "dejeuner", weight: 1, meat: 2 }]));
    expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    // 600 g de viande à moitié, 600 g de sauce pour un quart : 450 g sur 1 200 g.
    expect(shares[1]).toBeCloseTo(0.375);
  });
  it("la fraction la plus proche, facile à couper", () => {
    expect([0.26, 0.31, 0.4, 0.5, 0.19, 0.7].map(fractionText)).toEqual(["un quart", "un tiers", "un gros tiers", "la moitié", "un cinquième", "deux tiers"]);
  });
});

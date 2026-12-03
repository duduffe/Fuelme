import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COOKED_STARCH_CARB_RATIO, DAILY_PLATE_CARBS, FAT, PROTEIN, STARCH_PER_MEAL } from "./constants";
import { generateWeekMenu, emptySlots, slotCarbTargets, type MenuDay } from "./menu";
import { lintRecipe } from "./recipe.lint";
import { RecipeFileSchema } from "./recipe.schema";
import { addDays } from "./time";
import type { DayColor, MealSlot } from "./types";

/** Catalogue de départ livré avec l'application : il doit suffire à une vraie semaine, dans les cibles. */
const catalog = RecipeFileSchema.parse(JSON.parse(readFileSync("seed_recipes.json", "utf8"))).map((r, i) => ({ ...r, id: i + 1 }));
const plain = catalog.filter((r) => !r.is_sos);
const byId = new Map(catalog.map((r) => [r.id, r]));
const WEEK = "2026-12-07";
const colors = (c: DayColor, dinner: DayColor = c): Record<MealSlot, DayColor> => ({ petit_dejeuner: c, dejeuner: c, collation: c, diner: dinner });
const week = (cs: DayColor[], office = [true, true, true, true, true, false, false]): MenuDay[] =>
  cs.map((c, i) => ({
    date: addDays(WEEK, i), isOffice: office[i]!, colors: colors(c), partnerPresent: { dejeuner: !office[i], diner: true },
    carbs: slotCarbTargets(DAILY_PLATE_CARBS[c], { dejeuner: STARCH_PER_MEAL[c].value, diner: STARCH_PER_MEAL[c].value }, COOKED_STARCH_CARB_RATIO),
  }));

describe("catalogue de départ (seed_recipes.json)", () => {
  it("valide, sans avertissement de protéines, assez fourni pour chaque type de repas", () => {
    expect(plain.length).toBeGreaterThanOrEqual(28);
    const count = (s: MealSlot) => plain.filter((r) => r.slots.includes(s)).length;
    expect(count("petit_dejeuner")).toBeGreaterThanOrEqual(6);
    expect(count("collation")).toBeGreaterThanOrEqual(5);
    expect(count("diner")).toBeGreaterThanOrEqual(14);
    expect(count("dejeuner")).toBeGreaterThanOrEqual(12);
    const proteinWarnings = plain.flatMap((r) => lintRecipe(r).filter((w) => w.path.join(".") === "macros_athlete.protein_g").map((w) => `${r.slug}: ${w.message}`));
    expect(proteinWarnings).toEqual([]);
    // Chaque couleur a des petits-déjeuners et des collations ; assez de plats pauvres en graisses avant une grosse séance.
    for (const c of ["vert", "jaune", "rouge"] as const) {
      expect(plain.filter((r) => r.slots.includes("petit_dejeuner") && r.allowed_colors.includes(c)).length, c).toBeGreaterThanOrEqual(3);
      expect(plain.filter((r) => r.slots.includes("collation") && r.allowed_colors.includes(c)).length, c).toBeGreaterThanOrEqual(3);
    }
    expect(plain.filter((r) => r.slots.includes("diner") && r.macros_athlete.fat_g <= FAT.lowFatMealMaxG).length).toBeGreaterThanOrEqual(8);
  });

  it("tous les plats de midi / soir sont partageables avec le conjoint (aucun œuf hors exceptions)", () => {
    expect(plain.filter((r) => (r.slots.includes("diner") || r.slots.includes("dejeuner")) && r.egg_status === "athlete_seule")).toEqual([]);
  });

  for (const [name, cs] of [
    ["semaine calme (verte)", ["vert", "vert", "vert", "vert", "vert", "vert", "vert"]],
    ["semaine type", ["vert", "jaune", "vert", "jaune", "vert", "rouge", "jaune"]],
    ["semaine chargée", ["jaune", "rouge", "jaune", "rouge", "jaune", "rouge", "rouge"]],
  ] as const) {
    it(`${name} : aucun repas vide, protéines et glucides du jour dans les cibles`, () => {
      const days = week([...cs]);
      const menu = generateWeekMenu({ weekStart: WEEK, days, recipes: plain, history: [] });
      expect(emptySlots(menu, days)).toEqual({ petit_dejeuner: 0, dejeuner: 0, collation: 0, diner: 0 });
      for (const day of days) {
        const picks = (["petit_dejeuner", "dejeuner", "collation", "diner"] as const).map((s) => byId.get(menu[day.date]![s].recipeId!)!);
        const color = day.colors.dejeuner;
        const protein = picks.reduce((t, r) => t + r.macros_athlete.protein_g, 0);
        const lego = picks.filter((r, i) => (i === 1 || i === 3) && !r.starch_included).length * STARCH_PER_MEAL[color].value * COOKED_STARCH_CARB_RATIO;
        const carbs = picks.reduce((t, r) => t + r.macros_athlete.carbs_g, 0) + lego;
        expect(protein, `${day.date} protéines`).toBeGreaterThanOrEqual(PROTEIN.dailyRange[0]);
        expect(protein, `${day.date} protéines`).toBeLessThanOrEqual(PROTEIN.dailyRange[1]);
        // Tolérance de ± 15 g autour de la fourchette d'assiette du jour.
        expect(carbs, `${day.date} glucides (${color})`).toBeGreaterThanOrEqual(DAILY_PLATE_CARBS[color][0] - 15);
        expect(carbs, `${day.date} glucides (${color})`).toBeLessThanOrEqual(DAILY_PLATE_CARBS[color][1] + 15);
      }
    });
  }
});

describe("cibles de glucides par prise", () => {
  it("milieu de la fourchette du jour, moins les féculents Lego, réparti entre les prises", () => {
    const vert = slotCarbTargets(DAILY_PLATE_CARBS.vert, { dejeuner: 90, diner: 90 }, COOKED_STARCH_CARB_RATIO);
    expect(vert.lego).toEqual({ petit_dejeuner: 0, dejeuner: 25, collation: 0, diner: 25 });
    expect(vert.target).toEqual({ petit_dejeuner: 37, dejeuner: 37, collation: 21, diner: 37 });
    const rouge = slotCarbTargets(DAILY_PLATE_CARBS.rouge, { dejeuner: 220, diner: 220 }, COOKED_STARCH_CARB_RATIO);
    expect(rouge.target.petit_dejeuner).toBeGreaterThan(60);
    expect(rouge.target.collation).toBeGreaterThan(30);
  });
  it("Jour Rouge : le petit-déjeuner et la collation les plus glucidiques passent devant", () => {
    const days = week(["rouge", "vert", "vert", "vert", "vert", "vert", "vert"]);
    const menu = generateWeekMenu({ weekStart: WEEK, days, recipes: plain, history: [] });
    expect(byId.get(menu[WEEK]!.petit_dejeuner.recipeId!)!.macros_athlete.carbs_g).toBeGreaterThanOrEqual(60);
    expect(byId.get(menu[WEEK]!.collation.recipeId!)!.macros_athlete.carbs_g).toBeGreaterThanOrEqual(35);
  });
});

import { describe, expect, it } from "vitest";
import { mealCourses, weekExtras } from "./courses";
import { cruditeFor } from "./crudites";
import { computeDayPlan } from "./dayPlan";
import { planInput, wo } from "./fixtures.test-utils";
import { buildShoppingList, freezeDay, freezeFrom } from "./shopping";

const DAIRY = { ingredients: [{ name: "skyr 0 % ou yaourt (dessert de l'Athlète)", quantity: 150 }], yield_athlete_meals: 3 };
const PLAIN = { ingredients: [{ name: "filets de poulet", quantity: 600 }], yield_athlete_meals: 3 };

describe("repas en deux temps au moins : entrée, dessert ou fromage (Athlète, 12 décembre 2026)", () => {
  it("entrée de crudités, laitage en dessert quand la fiche le prévoit ; sans entrée ni laitage : une compote", () => {
    const withEntree = { kind: "dejeuner" as const, starter: "carottes râpées" };
    const without = { kind: "diner" as const };
    expect(mealCourses(withEntree, PLAIN)).toEqual({ entree: true, dessert: null });
    expect(mealCourses(withEntree, DAIRY).dessert).toBe("50 g de skyr");
    expect(mealCourses(without, PLAIN)).toEqual({ entree: false, dessert: "1 compote sans sucres ajoutés" });
    expect(mealCourses(without, DAIRY)).toEqual({ entree: false, dessert: "50 g de skyr" });
    // Petit-déjeuner, collation, tampon : rien.
    expect(mealCourses({ kind: "collation" }, PLAIN)).toEqual({ entree: false, dessert: null });
    // Déjeuner de secours, acheté tout prêt : il est complet.
    expect(mealCourses(withEntree, { ...PLAIN, sos_kind: "secours_bureau" })).toEqual({ entree: false, dessert: null });
  });

  it("chaque déjeuner et chaque dîner d'une journée type a une entrée ou un dessert", () => {
    for (const today of [[], [wo({ discipline: "ride", durationMin: 180, startTime: "14:00" })], [wo({ discipline: "run", durationMin: 60, startTime: "18:00", title: "VO2max" })]]) {
      const plan = computeDayPlan(planInput({ workouts: { yesterday: [], today, tomorrow: [] } }));
      for (const i of plan.intakes.filter((x) => x.kind === "dejeuner" || x.kind === "diner")) {
        const c = mealCourses(i, PLAIN);
        expect(c.entree || c.dessert !== null, `${i.kind} ${i.time}`).toBe(true);
      }
    }
  });

  it("courses hors fiches : crudités des entrées, huile à cru, Clear Whey et compotes des tampons", () => {
    const date = "2026-12-03";
    const plan = computeDayPlan(planInput({ date, now: { date, time: "05:00" }, office: { yesterday: false, today: true, tomorrow: false }, workouts: { yesterday: [], today: [wo({ date, discipline: "strength", durationMin: 20, title: "HIIT" }), wo({ date, discipline: "swim", durationMin: 60, startTime: "18:00" })], tomorrow: [] } }));
    const extras = weekExtras([{ plan, recipes: { dejeuner: PLAIN, diner: DAIRY } }]);
    const get = (n: string) => extras.find((e) => e.name.startsWith(n));
    // Une crudité nommée par repas qui a une entrée, au poids de l'assiette.
    const starters = plan.intakes.flatMap((i) => (i.starter ? [cruditeFor(date, i.kind as "dejeuner" | "diner")] : []));
    expect(starters.length).toBeGreaterThan(0);
    for (const c of starters) expect(get(c.buy)).toMatchObject({ quantity: c.grams, unit: "g", store: "grand_frais" });
    expect(get("huile de colza")).toMatchObject({ quantity: 20, unit: "ml", pantry: true });
    // Le tampon n'a plus de protéines : seul le shaker de 40 g après la natation compte (49 g de poudre).
    expect(get("Clear Whey")?.quantity).toBe(49);
    expect(get("compote")?.quantity).toBe(1);
    expect(get("banane")?.quantity).toBe(1);
    // Jour de déplacement : rien à acheter pour ce jour-là.
    expect(weekExtras([{ plan: { ...plan, isTravelDay: true }, recipes: {} }])).toEqual([]);
    const groups = buildShoppingList({ preparations: [], starchCookedG: new Map(), extras });
    expect(groups.flatMap((g) => g.items.map((i) => i.name))).toContain("huile de colza vierge (à cru)");
  });

  it("cuisson du jour servie à partir du mercredi : viande à congeler à l'achat", () => {
    const meals = (date: string) => [{ date, slot: "diner" as const, weight: 1 }];
    expect(freezeDay({ recipe: { batch_cooking: false }, meals: meals("2026-12-20") })).toBe("dimanche 20");
    expect(freezeDay({ recipe: { batch_cooking: false }, meals: meals("2026-12-16") })).toBe("mercredi");
    expect(freezeDay({ recipe: { batch_cooking: false }, meals: meals("2026-12-15") })).toBeNull();
    expect(freezeDay({ recipe: { batch_cooking: true }, meals: meals("2026-12-20") })).toBeNull();
    // Retour de vacances, courses le lundi 14 : seule la viande de vendredi et après se congèle.
    const from = freezeFrom("2026-12-14");
    expect(["2026-12-17", "2026-12-18"].map((d) => freezeDay({ recipe: { batch_cooking: false }, meals: meals(d) }, from))).toEqual([null, "vendredi"]);
  });
});

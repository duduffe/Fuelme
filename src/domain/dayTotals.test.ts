import { describe, expect, it } from "vitest";
import { computeDayPlan } from "./dayPlan";
import { dayTotals } from "./dayTotals";
import { planInput, wo } from "./fixtures.test-utils";

const r = (protein_g: number, carbs_g: number) => ({ macros_athlete: { protein_g, carbs_g } });

describe("bilan du jour planifié", () => {
  it("somme des plats + féculents Lego × 0,28 ; protéines d'effort à part", () => {
    const late = wo({ discipline: "run", durationMin: 50, startTime: "14:00" });
    const plan = computeDayPlan(planInput({ workouts: { yesterday: [], today: [late], tomorrow: [] } }));
    const t = dayTotals(plan, { petit_dejeuner: r(40, 50), dejeuner: r(40, 20), collation: r(30, 25), diner: r(40, 20) });
    expect(t).toMatchObject({ complete: true, planned: 4, proteinG: 150, proteinTarget: [160, 175], effortProteinG: 40 });
    // 115 g des recettes + (180 + 180) × 0,28 = 100,8 (110 g, + 70 g d'appoint pour 50 min de course)
    expect(t.carbsG).toBe(216);
    // La cible monte d'autant : (70 + 70) × 0,28 = 39 g.
    expect(t.carbsTarget).toEqual([189, 219]);
  });
  it("menu incomplet : signalé (pas de faux déficit)", () => {
    const plan = computeDayPlan(planInput());
    expect(dayTotals(plan, { dejeuner: r(40, 20), diner: r(40, 20), collation: r(30, 20) })).toMatchObject({ complete: false, planned: 3 });
  });
});

describe("bilan du jour : plat complet", () => {
  it("aucun glucide Lego ajouté sur un créneau « plat complet »", () => {
    const plan = computeDayPlan(planInput());
    const t = dayTotals(plan, { petit_dejeuner: r(40, 50), dejeuner: r(40, 20), collation: r(30, 25), diner: { macros_athlete: { protein_g: 40, carbs_g: 70 }, starch_included: true } });
    expect(t.carbsG).toBe(Math.round(50 + 20 + 25 + 70 + 110 * 0.28));
  });
});

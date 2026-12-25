import { describe, expect, it } from "vitest";
import { DAY_ENERGY, plannedMealsKcal, servedMealsKcal, withEnergy, type EnergyRecipe } from "./dayEnergy";
import { computeDayPlan, conjointSignature, type DayPlan } from "./dayPlan";
import { withFats } from "./fatBudget";
import { planInput, wo } from "./fixtures.test-utils";
import { lightenForGuests } from "./guests";
import type { MealSlot } from "./types";

type Dishes = Record<MealSlot, EnergyRecipe>;
/** Quatre plats : `carbs` de glucides au petit-déjeuner et à la collation, 15 g dans chaque plat principal. */
const dishes = (carbs: number, over: Partial<Dishes> = {}): Dishes => {
  const main: EnergyRecipe = { macros_athlete: { protein_g: 40, carbs_g: 15, fat_g: 10 }, starch_included: false, lego: { starch_options: ["pates_semi_completes"] } };
  const small: EnergyRecipe = { macros_athlete: { protein_g: 40, carbs_g: carbs, fat_g: 10 } };
  return { petit_dejeuner: small, dejeuner: main, collation: small, diner: main, ...over };
};
const gap = (plan: DayPlan, d: Dishes) => Math.round(servedMealsKcal(plan, d)! - plannedMealsKcal(plan));
const starch = (plan: DayPlan) => (["dejeuner", "diner"] as const).map((k) => plan.intakes.find((i) => i.kind === k)!.starch!.value);
const gym = { yesterday: [], today: [wo({ discipline: "strength", durationMin: 45, startTime: "12:30" })], tomorrow: [] };

/** Avant (plats connus, féculents du plan) et après l'ajustement. */
function adjust(plan: DayPlan, d: Dishes) {
  const before = withFats(plan, d);
  const after = withEnergy(before, d);
  return { before, after, gaps: [gap(before, d), gap(after, d)] };
}

describe("les féculents suivent les plats du jour", () => {
  it("plats plus riches que prévu : moins de féculents, au plus 50 kcal au-dessus", () => {
    const { before, after, gaps } = adjust(computeDayPlan(planInput({ workouts: gym })), dishes(70));
    expect(gaps[0]).toBeGreaterThan(150);
    expect(gaps[1]).toBeGreaterThanOrEqual(0);
    expect(gaps[1]).toBeLessThanOrEqual(DAY_ENERGY.overKcal);
    expect(starch(before)).toEqual([200, 200]);
    // Réparti entre les deux repas ; le soir d'abord.
    const [lunch, dinner] = starch(after);
    expect(lunch! - dinner!).toBeGreaterThanOrEqual(0);
    expect(lunch! - dinner!).toBeLessThanOrEqual(10);
    expect(after.intakes.find((i) => i.kind === "diner")!.starch).toMatchObject({ dishesG: dinner! - 200, range: [180 + dinner! - 200, 220 + dinner! - 200] });
  });
  it("plats plus légers que prévu : plus de féculents, jamais sous l'énergie du plan", () => {
    const { after, gaps } = adjust(computeDayPlan(planInput()), dishes(15));
    expect(gaps[0]).toBeLessThan(-50);
    expect(gaps[1]).toBeGreaterThanOrEqual(0);
    expect(gaps[1]).toBeLessThan(20);
    expect(Math.min(...starch(after))).toBeGreaterThan(110);
  });
  it("écart de moins de 50 kcal : la portion habituelle ne change pas", () => {
    const { before, after, gaps } = adjust(computeDayPlan(planInput()), dishes(35));
    expect(gaps[0]).toBeGreaterThanOrEqual(0);
    expect(gaps[0]).toBeLessThanOrEqual(50);
    expect(after).toBe(before);
  });
  it("un plat complet : tout l'ajustement va à l'autre repas ; deux plats complets : rien à ajuster", () => {
    const complete: EnergyRecipe = { macros_athlete: { protein_g: 40, carbs_g: 45, fat_g: 10 }, starch_included: true };
    const plan = computeDayPlan(planInput());
    const one = adjust(plan, dishes(15, { diner: complete }));
    expect(starch(one.after)[1]).toBe(starch(one.before)[1]);
    expect(starch(one.after)[0]).toBeGreaterThan(starch(one.before)[0]!);
    expect(one.gaps[1]).toBeGreaterThanOrEqual(0);
    const two = adjust(plan, dishes(15, { dejeuner: complete, diner: complete }));
    expect(two.after).toBe(two.before);
  });
  it("bornes : 60 g au moins par repas, 120 g de plus au maximum, le bas de la plage de glucides tenu", () => {
    const rich = adjust(computeDayPlan(planInput({ workouts: gym })), dishes(140));
    expect(starch(rich.after)).toEqual([60, 60]);
    const tiny: EnergyRecipe = { macros_athlete: { protein_g: 10, carbs_g: 0, fat_g: 10 } };
    const poor = adjust(computeDayPlan(planInput()), dishes(0, { petit_dejeuner: tiny, collation: tiny }));
    expect(starch(poor.after)).toEqual([230, 230]);
    // Plats gras et pauvres en glucides : on garde les glucides de la journée.
    const fatty: EnergyRecipe = { macros_athlete: { protein_g: 40, carbs_g: 45, fat_g: 40 } };
    const plan = computeDayPlan(planInput());
    const kept = adjust(plan, dishes(45, { petit_dejeuner: fatty, collation: fatty }));
    const carbs = 45 + 45 + 15 + 15 + starch(kept.after).reduce((a, b) => a + b, 0) * 0.28;
    expect(kept.gaps[1]).toBeGreaterThan(DAY_ENERGY.overKcal);
    expect(carbs).toBeGreaterThanOrEqual(plan.targets.plateCarbsG[0]);
  });
  it("Jour Rouge et veille de grosse séance : on ajoute s'il le faut, on n'enlève jamais", () => {
    const long = wo({ discipline: "ride", durationMin: 150, tssPlanned: 140, startTime: "09:00" });
    const red = computeDayPlan(planInput({ workouts: { yesterday: [], today: [long], tomorrow: [] } }));
    const eve = computeDayPlan(planInput({ workouts: { yesterday: [], today: [], tomorrow: [{ ...long, date: "2026-12-02" }] } }));
    expect(red.classification.color).toBe("rouge");
    expect(eve.j1.active).toBe(true);
    for (const plan of [red, eve]) {
      const more = adjust(plan, dishes(140));
      expect(more.gaps[0]).toBeGreaterThan(50);
      expect(more.after).toBe(more.before);
      expect(adjust(plan, dishes(20)).gaps[1]).toBeGreaterThanOrEqual(0);
    }
  });
  it("menu incomplet, ou jour allégé pour un repas invités : rien ne bouge", () => {
    const plan = withFats(computeDayPlan(planInput()), dishes(20));
    expect(withEnergy(plan, { ...dishes(20), collation: null })).toBe(plan);
    const light = lightenForGuests(plan, { date: plan.date, slot: "diner", lighten: true } as Parameters<typeof lightenForGuests>[1]);
    expect(light).not.toEqual(plan);
    expect(withEnergy(light, dishes(20))).toBe(light);
  });
  it("le conjoint n'est pas alerté pour ces quelques dizaines de grammes", () => {
    const { before, after } = adjust(computeDayPlan(planInput({ workouts: gym })), dishes(70));
    expect(starch(after)).not.toEqual(starch(before));
    expect(conjointSignature(after)).toBe(conjointSignature(before));
  });
});

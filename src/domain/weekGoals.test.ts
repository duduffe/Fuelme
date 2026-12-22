import { describe, expect, it } from "vitest";
import { goalCount, WEEK_TARGETS, weekGoals } from "./weekGoals";

describe("objectifs de la semaine", () => {
  it("compte les journées à 4 prises et les pesées (un tour de taille seul n'est pas une pesée)", () => {
    const m = (date: string, weightKg: number | null) => ({ date, weightKg, waistCm: 88, hipsCm: null });
    const goals = weekGoals({
      days: [{ date: "2026-12-07", mealsOnPlan: 4 }, { date: "2026-12-08", mealsOnPlan: 3 }],
      measures: [m("2026-12-07", 74), m("2026-12-08", null), m("2026-12-09", 73.8), m("2026-12-10", 73.9)],
      targets: WEEK_TARGETS,
    });
    expect(goals.map((g) => [g.id, goalCount(g), g.reached])).toEqual([["completeDays", "1 sur 5", false], ["weighIns", "3 sur 3", true]]);
  });
});

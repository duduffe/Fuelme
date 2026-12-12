import { describe, expect, it } from "vitest";
import { computeDayPlan } from "@/domain/dayPlan";
import { planInput, wo } from "@/domain/fixtures.test-utils";
import type { ConjointCard } from "@/domain/conjoint";
import { preparationLines } from "./messages";

const card = { tomorrowMorning: [] } as unknown as ConjointCard;
const plan = (w: Parameters<typeof wo>[0]) => computeDayPlan(planInput({ date: "2026-12-12", now: { date: "2026-12-12", time: "05:00" }, workouts: { yesterday: [], today: [wo({ ...w, date: "2026-12-12" })], tomorrow: [] } }));

describe("« À préparer pour demain » : séance sans horaire", () => {
  it("séance de demain sans heure : alerte avec l'heure supposée (titre échappé)", () => {
    const lines = preparationLines(plan({ discipline: "ride", durationMin: 60, tssPlanned: 60, title: "Standing & Climbing [3]" }), card, {});
    const alert = lines.find((l) => l.startsWith("⏰"));
    expect(alert).toContain("« Standing &amp; Climbing [3] »");
    expect(alert).toContain("10 h 30");
    expect(alert).toContain("intervals.icu");
  });
  it("séance avec un horaire ou un moment choisi : pas d'alerte", () => {
    expect(preparationLines(plan({ discipline: "ride", durationMin: 60, tssPlanned: 60, startTime: "09:00" }), card, {}).some((l) => l.startsWith("⏰"))).toBe(false);
    expect(preparationLines(plan({ discipline: "ride", durationMin: 60, tssPlanned: 60, timingOverride: "soir" }), card, {}).some((l) => l.startsWith("⏰"))).toBe(false);
  });
});

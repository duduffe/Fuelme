import { describe, expect, it } from "vitest";
import { wo } from "./fixtures.test-utils";
import { computeJ1ForToday } from "./j1";
import type { Workout } from "./types";

const TODAY = "2026-12-01";
const tomorrow = (p: Partial<Workout> & Pick<Workout, "discipline" | "durationMin">) =>
  wo({ date: "2026-12-02", ...p });
const j1 = (ws: Workout[], office = false) => computeJ1ForToday(ws, office, TODAY);

describe("règle d'anticipation J-1", () => {
  it("séance intense avant 10h00 → active", () => {
    expect(j1([tomorrow({ discipline: "ride", durationMin: 60, startTime: "06:00", title: "VO2 5x4" })]).active).toBe(true);
  });
  it("séance intense à 10h00 ou plus tard → inactive", () => {
    expect(j1([tomorrow({ discipline: "ride", durationMin: 60, startTime: "10:00", title: "VO2 5x4" })]).active).toBe(false);
  });
  it("séance intense sans heure → heure inconnue, dîner anticipé par prudence, même un jour de Bureau", () => {
    expect(j1([tomorrow({ discipline: "ride", durationMin: 60, title: "Seuil 3x10" })], true).active).toBe(true);
  });
  it("séance intense sans heure basculée en « soir » → inactive", () => {
    expect(
      j1([tomorrow({ discipline: "ride", durationMin: 60, title: "Seuil 3x10", timingOverride: "soir" })]).active,
    ).toBe(false);
  });
  it("sortie cardio > 1h30 à n'importe quelle heure → active", () => {
    expect(j1([tomorrow({ discipline: "ride", durationMin: 91, startTime: "17:00" })]).active).toBe(true);
    expect(j1([tomorrow({ discipline: "ride", durationMin: 90, startTime: "17:00" })]).active).toBe(false);
  });
  it("musculation ou vélotaf ne déclenchent rien", () => {
    expect(j1([tomorrow({ discipline: "strength", durationMin: 120, startTime: "07:00", title: "Z5" })]).active).toBe(false);
    expect(j1([tomorrow({ discipline: "ride", durationMin: 95, title: "Vélotaf", startTime: "07:15" })], true).active).toBe(false);
  });
  it("zap de la séance de demain avant 19h00 → annule l'anticipation", () => {
    const w = tomorrow({
      discipline: "ride", durationMin: 60, startTime: "06:00", title: "VO2",
      status: "skipped", skippedAt: { date: TODAY, time: "18:59" },
    });
    expect(j1([w]).active).toBe(false);
  });
  it("zap à 19h00 ou après → le dîner reste anticipé", () => {
    const base = { discipline: "ride" as const, durationMin: 60, startTime: "06:00", title: "VO2", status: "skipped" as const };
    expect(j1([tomorrow({ ...base, skippedAt: { date: TODAY, time: "19:00" } })]).active).toBe(true);
    expect(j1([tomorrow({ ...base, skippedAt: { date: "2026-12-02", time: "05:30" } })]).active).toBe(true);
  });
  it("donne la raison et la séance déclencheuse", () => {
    const r = j1([tomorrow({ id: "x", discipline: "run", durationMin: 100, startTime: "09:00", title: "Sortie longue" })]);
    expect(r.triggerWorkoutId).toBe("x");
    expect(r.reason).toContain("100 min");
  });
});

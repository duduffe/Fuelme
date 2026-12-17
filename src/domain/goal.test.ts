import { describe, expect, it } from "vitest";
import { computeDayPlan } from "./dayPlan";
import { planInput, wo } from "./fixtures.test-utils";
import { goalPhase, nextMaintenanceWeek, weekIndex } from "./goal";

const affiner = { mode: "affiner" as const, since: "2026-12-14" };

describe("objectif « m'affiner » : phase et pauses automatiques", () => {
  it("phase calme : déficit ; réglage « entretien ou grosse charge » : pas de déficit", () => {
    expect(goalPhase({ setting: affiner, date: "2026-12-16" })).toEqual({ phase: "affiner", reasons: [] });
    expect(goalPhase({ setting: { ...affiner, mode: "entretien" }, date: "2026-12-16" })).toEqual({ phase: "entretien", reasons: ["reglage"] });
  });
  it("une semaine d'entretien toutes les 8 semaines (la 8ᵉ)", () => {
    expect(weekIndex("2026-12-14", "2026-12-20")).toBe(0);
    expect(weekIndex("2026-12-14", "2026-12-21")).toBe(1);
    expect(goalPhase({ setting: affiner, date: "2027-01-31" }).phase).toBe("affiner");
    expect(goalPhase({ setting: affiner, date: "2027-02-01" })).toEqual({ phase: "entretien", reasons: ["semaine_entretien"] });
    expect(goalPhase({ setting: affiner, date: "2027-02-07" }).phase).toBe("entretien");
    expect(goalPhase({ setting: affiner, date: "2027-02-08" }).phase).toBe("affiner");
    expect(nextMaintenanceWeek("2026-12-14", "2026-12-17")).toBe("2027-02-01");
    expect(nextMaintenanceWeek("2026-12-14", "2027-02-03")).toBe("2027-02-01");
    expect(nextMaintenanceWeek("2026-12-14", "2027-02-08")).toBe("2027-03-29");
  });
  it("pauses : compétition dans les 7 jours, garde-fou récupération, énergie basse, perte > 0,5 %/semaine", () => {
    const d = "2026-12-16";
    expect(goalPhase({ setting: affiner, date: d, raceSoon: true }).reasons).toEqual(["course"]);
    expect(goalPhase({ setting: affiner, date: d, recoveryTriggered: true }).reasons).toEqual(["recuperation"]);
    expect(goalPhase({ setting: affiner, date: d, eaStatus: "basse" }).reasons).toEqual(["energie_basse"]);
    expect(goalPhase({ setting: affiner, date: d, eaStatus: "moderee" }).phase).toBe("affiner");
    expect(goalPhase({ setting: affiner, date: d, weightTrendPctPerWeek: -0.6 }).reasons).toEqual(["perte_rapide"]);
    expect(goalPhase({ setting: affiner, date: d, weightTrendPctPerWeek: -0.5 }).phase).toBe("affiner");
    expect(goalPhase({ setting: affiner, date: d, weightTrendPctPerWeek: null }).phase).toBe("affiner");
  });
});

describe("entretien dans le plan du jour", () => {
  const goal = (mode: "affiner" | "entretien") => ({ goal: { setting: { mode, since: "2026-11-30" } } });
  it("Jour Vert en entretien : +20 g de glucides (+40 g de féculents par repas), aucun déficit", () => {
    const a = computeDayPlan(planInput({ options: goal("affiner") }));
    const e = computeDayPlan(planInput({ options: goal("entretien") }));
    expect(a.targets.energy).toMatchObject({ deficitKcal: [450, 450], goal: { phase: "affiner" } });
    expect(e.targets.energy).toMatchObject({ deficitKcal: [0, 0], goal: { phase: "entretien", reasons: ["reglage"] } });
    expect(e.intakes.find((i) => i.kind === "dejeuner")?.starch?.value).toBe(150);
    expect(e.targets.plateCarbsG).toEqual([170, 200]);
  });
  it("Jaune en entretien : +30 g (+50 g par repas) ; Rouge inchangé", () => {
    const gym = wo({ discipline: "strength", durationMin: 45, startTime: "12:30" });
    const e = computeDayPlan(planInput({ workouts: { yesterday: [], today: [gym], tomorrow: [] }, options: goal("entretien") }));
    expect(e.intakes.find((i) => i.kind === "dejeuner")?.starch?.value).toBe(250);
    expect(e.targets.plateCarbsG).toEqual([230, 270]);
    const long = wo({ discipline: "ride", durationMin: 150, tssPlanned: 140, startTime: "09:00" });
    const r = computeDayPlan(planInput({ workouts: { yesterday: [], today: [long], tomorrow: [] }, options: goal("entretien") }));
    expect(r.intakes.find((i) => i.kind === "dejeuner")?.starch?.value).toBe(300);
  });
  it("sans réglage : phase « m'affiner », sans pause", () => {
    expect(computeDayPlan(planInput()).targets.energy.goal).toEqual({ phase: "affiner", reasons: [] });
  });
});

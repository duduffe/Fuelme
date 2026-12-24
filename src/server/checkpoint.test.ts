import { describe, expect, it } from "vitest";
import { DEFAULT_SEASON } from "@/domain/season";
import { addDays, type IsoDate } from "@/domain/time";
import { openDb, runMigrations } from "./db/client";
import { getSetting, setSetting } from "./db/settings";
import { loadDayPlan } from "./plan";
import { saveMeasure } from "./services/body";
import { answerCheckpoint, autoRemoveAfterMeasure, loadCheckpoint, removeCheckpointStep } from "./services/checkpoint";

const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  // Le plan de saison ajoute son propre cran : testé à part (`services/motivation.test.ts`).
  setSetting(h.db, "season_plan", { ...DEFAULT_SEASON, enabled: false });
  return h.db;
};
const D: IsoDate = "2027-01-17";
const NOW = { date: D, time: "08:00" };
const weigh = (db: ReturnType<typeof fresh>, to: IsoDate, days: number, kg: (i: number) => number) => {
  for (let i = 0; i < days; i++) saveMeasure(db, { date: addDays(to, i - days + 1), weightKg: kg(i), waistCm: null, hipsCm: null });
};
const starch = (db: ReturnType<typeof fresh>, date: IsoDate) => loadDayPlan(db, date, NOW).intakes.find((i) => i.kind === "dejeuner")?.starch?.value;

describe("point des 4 semaines depuis SQLite", () => {
  it("stagnation sur 4 semaines : questions, puis un cran appliqué dès le lendemain (pas sur les jours passés)", () => {
    const db = fresh();
    setSetting(db, "body_goal", { mode: "affiner", since: "2026-12-14" });
    expect(answerCheckpoint(db, NOW, { hungry: false, tired: false, sessionsOk: true })).toMatchObject({ ok: false });
    weigh(db, D, 35, () => 80);
    expect(loadCheckpoint(db, D).view.due).toBe(true);
    const tomorrow = addDays(D, 1);
    const before = starch(db, tomorrow)!;
    expect(answerCheckpoint(db, NOW, { hungry: false, tired: false, sessionsOk: true })).toMatchObject({ ok: true, outcome: "cran" });
    expect(getSetting(db, "deficit_checkpoint")).toMatchObject({ steps: 1, nextFrom: addDays(D, 28) });
    expect(starch(db, tomorrow)).toBe(before - 40);
    expect(loadDayPlan(db, addDays(D, -3), NOW).intakes.every((i) => !i.starch?.cutG)).toBe(true);
    expect(loadCheckpoint(db, tomorrow)).toMatchObject({ view: { due: false } });
    expect(loadCheckpoint(db, tomorrow).lines[0]).toContain("1 cran");
    // Une réponse déjà donnée : pas de deuxième cran le même jour.
    expect(answerCheckpoint(db, NOW, { hungry: false, tired: false, sessionsOk: true })).toMatchObject({ ok: false });
    expect(removeCheckpointStep(db, tomorrow)).toBe(true);
    expect(getSetting(db, "deficit_checkpoint").steps).toBe(0);
  });

  it("plan de saison actif : kilos pris pendant les fêtes, pas de fausse stagnation avant 4 semaines de perte", () => {
    const db = fresh();
    setSetting(db, "season_plan", DEFAULT_SEASON);
    setSetting(db, "body_goal", { mode: "affiner", since: "2026-12-14" });
    // 80 kg avant les fêtes, 81 au lancement, puis −50 g par jour.
    weigh(db, "2027-02-01", 60, (i) => (i < 32 ? 80 + i / 32 : 81 - (i - 32) * 0.05));
    for (const d of ["2027-01-11", "2027-01-17", "2027-01-31"]) expect(loadCheckpoint(db, d).view).toMatchObject({ open: false, due: false });
    expect(loadCheckpoint(db, "2027-02-01").view).toMatchObject({ open: true, due: false, progress: { status: "perte" } });
  });

  it("fatiguée : semaine d'entretien, sans déficit ni cran", () => {
    const db = fresh();
    setSetting(db, "body_goal", { mode: "affiner", since: "2026-12-14" });
    weigh(db, D, 35, () => 80);
    expect(answerCheckpoint(db, NOW, { hungry: false, tired: true, sessionsOk: true })).toMatchObject({ ok: true, outcome: "entretien" });
    const plan = loadDayPlan(db, addDays(D, 2), NOW);
    expect(plan.targets.energy.deficitKcal).toEqual([0, 0]);
    expect(plan.targets.energy.goal.reasons).toContain("point_fatigue");
    expect(loadDayPlan(db, addDays(D, 8), NOW).targets.energy.goal.reasons).not.toContain("point_fatigue");
  });

  it("perte trop rapide après un cran : le cran se retire à la pesée", () => {
    const db = fresh();
    setSetting(db, "deficit_checkpoint", { steps: 1, nextFrom: addDays(D, 28), pauseUntil: null, last: null, autoRemovedOn: null, log: [{ date: addDays(D, -20), steps: 1 }] });
    weigh(db, D, 14, (i) => (i < 7 ? 80 : 79.4));
    expect(autoRemoveAfterMeasure(db, D)).toBe(true);
    expect(getSetting(db, "deficit_checkpoint")).toMatchObject({ steps: 0, autoRemovedOn: D });
    expect(autoRemoveAfterMeasure(db, D)).toBe(false);
  });
});

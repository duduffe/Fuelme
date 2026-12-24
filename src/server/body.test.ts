import { describe, expect, it } from "vitest";
import { addDays } from "@/domain/time";
import { openDb, runMigrations } from "./db/client";
import { workouts } from "./db/schema";
import { setSetting } from "./db/settings";
import { goalFor, loadDayPlan } from "./plan";
import { listMeasures, saveMeasure } from "./services/body";
import { briefFrom, dayDetails, morningBrief, weeklySummaryMessage } from "./telegram/messages";
import { loadContext } from "./telegram/context";

const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  return h.db;
};
const NOW = { date: "2026-12-16", time: "05:00" };

describe("suivi « m'affiner » depuis SQLite", () => {
  it("mesures : enregistrées par jour, un champ vide ne remplace pas une valeur déjà saisie, valeurs bornées", () => {
    const db = fresh();
    expect(saveMeasure(db, { date: "2026-12-16", weightKg: 79.4, waistCm: null, hipsCm: null })).toEqual({ ok: true });
    expect(saveMeasure(db, { date: "2026-12-16", weightKg: null, waistCm: 90.5, hipsCm: null })).toEqual({ ok: true });
    expect(listMeasures(db, "2026-12-01", "2026-12-31")).toEqual([{ date: "2026-12-16", weightKg: 79.4, waistCm: 90.5, hipsCm: null }]);
    expect(saveMeasure(db, { date: "2026-12-16", weightKg: 12, waistCm: null, hipsCm: null })).toMatchObject({ ok: false });
    expect(saveMeasure(db, { date: "2026-12-16", weightKg: null, waistCm: null, hipsCm: null })).toEqual({ ok: false, error: "Aucune mesure saisie" });
  });

  it("cuisse et bras : enregistrés avec le reste, gardés si le champ est vide ensuite, valeurs bornées", () => {
    const db = fresh();
    expect(saveMeasure(db, { date: "2026-12-26", weightKg: null, waistCm: 90, hipsCm: 104, thighCm: 60.5, armCm: 31 })).toEqual({ ok: true });
    expect(saveMeasure(db, { date: "2026-12-26", weightKg: 80, waistCm: null, hipsCm: null })).toEqual({ ok: true });
    expect(listMeasures(db, "2026-12-26", "2026-12-26")).toEqual([{ date: "2026-12-26", weightKg: 80, waistCm: 90, hipsCm: 104, thighCm: 60.5, armCm: 31 }]);
    expect(saveMeasure(db, { date: "2026-12-26", weightKg: null, waistCm: null, hipsCm: null, armCm: 310 })).toEqual({ ok: false, error: "Tour de bras entre 15 et 70 cm" });
    expect(saveMeasure(db, { date: "2026-12-27", weightKg: null, waistCm: null, hipsCm: null, armCm: 31 })).toEqual({ ok: true });
  });

  it("brief du matin : mensurations le jour prévu seulement, plus rien une fois notées", () => {
    const db = fresh();
    const brief = (date: string) => briefFrom(loadContext(db, date, { date, time: "06:15" })).text;
    expect(brief("2026-12-25")).not.toContain("Mensurations");
    expect(brief("2026-12-26")).toContain("Mensurations ce matin");
    expect(brief("2026-12-27")).not.toContain("Mensurations");
    saveMeasure(db, { date: "2026-12-26", weightKg: null, waistCm: 90, hipsCm: null });
    expect(brief("2026-12-26")).not.toContain("Mensurations");
  });

  it("rétention d'eau : la mesure est gardée mais marquée, et la case se décoche", () => {
    const db = fresh();
    saveMeasure(db, { date: "2026-12-16", weightKg: 81, waistCm: null, hipsCm: null, retention: true });
    expect(listMeasures(db, "2026-12-01", "2026-12-31")).toEqual([{ date: "2026-12-16", weightKg: 81, waistCm: null, hipsCm: null, retention: true }]);
    saveMeasure(db, { date: "2026-12-16", weightKg: 81, waistCm: null, hipsCm: null });
    expect(listMeasures(db, "2026-12-01", "2026-12-31")[0]).not.toHaveProperty("retention");
  });

  it("perte de plus de 0,5 % par semaine : déficit en pause, glucides d'entretien", () => {
    const db = fresh();
    const before = loadDayPlan(db, NOW.date, NOW);
    expect(before.targets.energy).toMatchObject({ deficitKcal: [450, 450], goal: { phase: "affiner" } });
    for (let i = 0; i < 14; i++) saveMeasure(db, { date: addDays("2026-12-03", i), weightKg: i < 7 ? 80 : 79.4, waistCm: null, hipsCm: null });
    expect(goalFor(db, NOW.date, NOW).weightTrendPctPerWeek).toBe(-0.8);
    const after = loadDayPlan(db, NOW.date, NOW);
    expect(after.targets.energy).toMatchObject({ deficitKcal: [0, 0], goal: { phase: "entretien", reasons: ["perte_rapide"] } });
    expect(after.intakes.find((i) => i.kind === "dejeuner")?.starch?.value).toBeGreaterThan(before.intakes.find((i) => i.kind === "dejeuner")!.starch!.value);
    expect(dayDetails(after, {}).text).toContain("Pas de déficit : perte de poids plus rapide que 0,5 % par semaine");
  });

  it("compétition A dans les 7 jours, ou réglage « entretien » : pas de déficit", () => {
    const db = fresh();
    db.insert(workouts).values({ eventId: "race", date: "2026-12-20", startTime: "09:00", title: "10 km", discipline: "run", durationMin: 50, tssPlanned: 70, isRace: true, raceCategory: "A" }).run();
    expect(loadDayPlan(db, NOW.date, NOW).targets.energy.goal.reasons).toEqual(["course"]);
    const db2 = fresh();
    setSetting(db2, "body_goal", { mode: "entretien", since: "2026-12-14" });
    expect(loadDayPlan(db2, NOW.date, NOW).targets.energy).toMatchObject({ deficitKcal: [0, 0], goal: { reasons: ["reglage"] } });
  });

  it("rappel de créatine dans le brief du matin (facultatif) ; suivi dans le bilan du dimanche", () => {
    const db = fresh();
    const ctx = loadContext(db, NOW.date, NOW);
    expect(ctx.creatineG).toBeNull();
    setSetting(db, "creatine_reminder", { enabled: true, doseG: 3 });
    const on = loadContext(db, NOW.date, NOW);
    expect(morningBrief(on.plan, on.recipes, false, { creatineG: on.creatineG }).text).toContain("💊 Créatine : 3 g");
    const summary = { days: 6, proteinDays: 5, postEffortDays: 3, postEffortHeldDays: 3, goals: [], ea: { status: "moderee" as const, average: 36, previousAverage: 35 } };
    const msg = weeklySummaryMessage(summary, true, [], ["Tour de taille : 90,5 cm"]).text;
    expect(msg).toContain("📏 <b>Suivi</b>");
    expect(msg).toContain("Tour de taille : 90,5 cm");
  });
});

describe("case « Rétention d'eau » précochée", () => {
  it("phase lutéale ou règles lues dans intervals.icu ; rien sans donnée de cycle", async () => {
    const { wellness } = await import("./db/schema");
    const { retentionLikely } = await import("./plan");
    const db = fresh();
    db.insert(wellness).values([
      { date: "2026-12-14", menstrualPhase: "LUTEAL" },
      { date: "2026-12-15", menstrualPhase: "PERIOD" },
      { date: "2026-12-16", menstrualPhase: "FOLLICULAR", menstrualPhasePredicted: "PERIOD" },
      { date: "2026-12-17", menstrualPhasePredicted: "PERIOD" },
    ]).run();
    expect(["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"].map((d) => retentionLikely(db, d))).toEqual([true, true, false, true, false]);
  });
});

import { describe, expect, it } from "vitest";
import { eaForDay, eaTrend, estimatedFueling, fuelingKcal, intakeKcal, oilKcal, type EaDayInput, type LoggedIntake } from "./ea";
import { wo } from "./fixtures.test-utils";
import { addDays } from "./time";

const FFM = 50.4;
const meal = (kind: LoggedIntake["kind"], p: Partial<LoggedIntake> = {}): LoggedIntake => ({
  kind, status: "valide", macros: { protein_g: 40, carbs_g: 10, fat_g: 15 }, starch: null, starchCookedG: 0, ...p,
});

describe("apport d'une prise validée", () => {
  it("macros 4/4/9 + féculents Lego cuits", () => {
    expect(intakeKcal(meal("dejeuner", { starch: "riz_basmati", starchCookedG: 160 }))).toEqual({ kcal: 335 + 237, estimated: false });
  });
  it("kcal explicites de la recette prioritaires", () => {
    expect(intakeKcal(meal("diner", { macros: { protein_g: 40, carbs_g: 10, fat_g: 15, kcal: 400 } })).kcal).toBe(400);
  });
  it("Portion + / − : ±20 %", () => {
    expect(intakeKcal(meal("diner", { status: "portion_plus" })).kcal).toBe(Math.round(335 * 1.2));
    expect(intakeKcal(meal("diner", { status: "portion_moins" })).kcal).toBe(Math.round(335 * 0.8));
  });
  it("Hors-plan ou sans recette : estimation forfaitaire signalée", () => {
    expect(intakeKcal(meal("collation", { status: "hors_plan" }))).toEqual({ kcal: 280, estimated: true });
    expect(intakeKcal(meal("diner", { status: "hors_plan", macros: null, starch: "riz_basmati", starchCookedG: 160 }))).toEqual({ kcal: 650, estimated: true });
    expect(intakeKcal(meal("diner", { macros: null, starch: "pates_semi_completes", starchCookedG: 100 }))).toEqual({ kcal: 800, estimated: true });
  });
});

describe("EA journalière et tendance 7 jours", () => {
  const fullDay = (date: string, exerciseKcal: number): EaDayInput => ({
    date,
    logged: [meal("petit_dejeuner"), meal("dejeuner"), meal("collation"), meal("diner")],
    exercise: [{ kcal: exerciseKcal, durationMin: 60 }],
  });

  it("EA = (apport − dépense d'exercice) / masse maigre", () => {
    expect(eaForDay(fullDay("2026-12-01", 0), FFM)).toMatchObject({ intakeKcal: 1340, exerciseKcal: 0, ea: 26.6 });
  });

  it("journée incomplète (moins de 3 prises validées) → ignorée", () => {
    expect(eaForDay({ date: "2026-12-01", logged: [meal("dejeuner"), meal("diner")], exercise: [] }, FFM).ea).toBeNull();
  });

  it("dépense estimée à 7 kcal/min si l'activité n'a pas de calories", () => {
    expect(eaForDay({ date: "d", logged: [], exercise: [{ kcal: null, durationMin: 30 }] }, FFM).exerciseKcal).toBe(210);
    // Course sans calories : 11 kcal/min, marche/course 9.
    const run = (title: string) => eaForDay({ date: "d", logged: [], exercise: [{ kcal: null, durationMin: 30, discipline: "run", title }] }, FFM).exerciseKcal;
    expect([run("Footing"), run("Marche/course")]).toEqual([330, 270]);
  });

  it("tendance : moyenne des jours complets, statut et comparaison à la semaine précédente", () => {
    const end = "2026-12-14";
    const days = Array.from({ length: 14 }, (_, i) => fullDay(addDays(end, -i), i < 7 ? 0 : 600));
    const t = eaTrend(days.map((d) => ({ ...d, logged: [...d.logged, meal("diner", { kind: "shaker", macros: null })] })), end, FFM);
    expect(t.completeDays).toBe(7);
    expect(t.average).toBe(29); // (1340 + 120) / 50,4
    expect(t.status).toBe("basse");
    expect(t.previousAverage).toBeLessThan(t.average!);
    expect(t.days.map((d) => d.date)).toEqual(Array.from({ length: 7 }, (_, i) => addDays(end, i - 6)));
  });

  it("moins de 3 jours complets → statut « insuffisant » (pas d'alerte sur 1 jour Vert de déficit)", () => {
    const t = eaTrend([fullDay("2026-12-14", 1500), fullDay("2026-12-13", 1500)], "2026-12-14", FFM);
    expect(t.status).toBe("insuffisant");
    expect(t.average).toBeLessThan(0);
  });

  it("seuils : < 30 basse, 30–45 modérée, ≥ 45 optimale", () => {
    const big = (date: string) => ({ ...fullDay(date, 0), logged: [...fullDay(date, 0).logged, meal("dejeuner", { macros: { protein_g: 0, carbs_g: 150, fat_g: 0 } })] });
    const t = eaTrend(["2026-12-12", "2026-12-13", "2026-12-14"].map(big), "2026-12-14", FFM);
    expect(t.status).toBe("moderee");
  });
});

describe("fueling intra-effort estimé dans l'EA (40 g/h)", () => {
  const done = (p: Parameters<typeof wo>[0]) => wo({ status: "completed", ...p });
  it("sortie réalisée de 3 h → 120 g → +480 kcal", () => {
    const f = estimatedFueling([done({ discipline: "ride", durationMin: 180, startTime: "09:00", tssActual: 150 })], false);
    expect(f).toMatchObject([{ carbsG: 120, kcal: 480, chained: false }]);
  });
  it("séance zappée ou seulement planifiée → 0", () => {
    expect(estimatedFueling([wo({ discipline: "ride", durationMin: 180, status: "skipped" }), wo({ discipline: "run", durationMin: 90 })], false)).toEqual([]);
  });
  it("séance facile de 60 min → 0 ; intense de 45 min → comptée ; intense de 40 min → 0", () => {
    expect(estimatedFueling([done({ discipline: "run", durationMin: 60, startTime: "07:00" })], false)).toEqual([]);
    expect(estimatedFueling([done({ discipline: "run", durationMin: 45, startTime: "07:00", title: "VMA 10x400" })], false)).toMatchObject([{ carbsG: 30 }]);
    expect(estimatedFueling([done({ discipline: "run", durationMin: 40, startTime: "07:00", title: "VMA" })], false)).toEqual([]);
  });
  it("musculation, vélotaf et mouvement → 0", () => {
    expect(estimatedFueling([
      done({ discipline: "strength", durationMin: 75, startTime: "12:00" }),
      done({ discipline: "ride", durationMin: 25, startTime: "07:15", title: "Vélotaf" }),
      done({ discipline: "walk", durationMin: 40, startTime: "13:00" }),
    ], true)).toEqual([]);
  });
  it("vélo 45 min enchaîné avec une natation → compté, remplacé par le pont validé", () => {
    const f = estimatedFueling([
      done({ discipline: "ride", durationMin: 45, startTime: "17:00" }),
      done({ discipline: "swim", durationMin: 45, startTime: "18:00" }),
    ], false);
    expect(f).toMatchObject([{ carbsG: 30, chained: true }]);
    expect(fuelingKcal(f, [])).toBe(120);
    expect(fuelingKcal(f, [meal("pont", { macros: null })])).toBe(0);
  });
  it("le fueling s'ajoute à l'apport de la journée", () => {
    const logged = (["petit_dejeuner", "dejeuner", "diner"] as const).map((k) => meal(k));
    const base = eaForDay({ date: "2026-12-01", logged, exercise: [] }, FFM);
    const withF = eaForDay({ date: "2026-12-01", logged, exercise: [], fueling: [{ workoutId: "x", title: "x", carbsG: 120, kcal: 480, chained: false }] }, FFM);
    expect(withF.intakeKcal - base.intakeKcal).toBe(480);
    expect(withF.fuelingKcal).toBe(480);
  });
  it("tampon et shaker validés : protéines + glucides figés (4 kcal/g)", () => {
    expect(intakeKcal(meal("tampon", { macros: null, effort: { protein_g: 15, carbs_g: 30 } }))).toEqual({ kcal: 180, estimated: false });
    expect(intakeKcal(meal("shaker", { macros: null, effort: { protein_g: 40, carbs_g: 0 } }))).toEqual({ kcal: 160, estimated: false });
    expect(intakeKcal(meal("shaker", { macros: null }))).toEqual({ kcal: 120, estimated: true });
  });
});

describe("huile crue conseillée comptée dans l'apport", () => {
  it("9 kcal/g sur un repas validé, ±20 % en Portion +/−, rien en Hors-plan ni sans consigne", () => {
    expect(oilKcal(meal("dejeuner", { oilG: 15 }))).toBe(135);
    expect(oilKcal(meal("dejeuner", { oilG: 15, status: "portion_plus" }))).toBe(162);
    expect(oilKcal(meal("dejeuner", { oilG: 15, status: "hors_plan" }))).toBe(0);
    expect(oilKcal(meal("dejeuner"))).toBe(0);
  });

  it("l'EA du jour inclut l'huile et l'expose à part", () => {
    const logged = [meal("petit_dejeuner"), meal("dejeuner", { oilG: 15 }), meal("diner", { oilG: 15 })];
    const sans = eaForDay({ date: "2026-07-06", logged: logged.map((l) => ({ ...l, oilG: 0 })), exercise: [] }, FFM);
    const avec = eaForDay({ date: "2026-07-06", logged, exercise: [] }, FFM);
    expect(avec.oilKcal).toBe(270);
    expect(avec.intakeKcal - sans.intakeKcal).toBe(270);
    expect(avec.ea! - sans.ea!).toBeCloseTo(270 / FFM, 0);
  });
});

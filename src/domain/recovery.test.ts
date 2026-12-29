import { describe, expect, it } from "vitest";
import { computeDayPlan, dinnerSignature } from "./dayPlan";
import { planInput, wo } from "./fixtures.test-utils";
import { lutealState } from "./luteal";
import { recoveryStatus, rhrIsHigh, sleepIsPoor } from "./recovery";
import { addDays } from "./time";
import type { WellnessPoint } from "./types";

const D = "2026-12-01";
/** 7 jours stables (VFC 60 ± 2, FC repos 50), puis le jour J. */
const series = (today: Partial<WellnessPoint>): WellnessPoint[] => [
  ...Array.from({ length: 7 }, (_, i) => ({ date: addDays(D, -(i + 1)), hrv: i % 2 ? 58 : 62, restingHr: 50, sleepSecs: 7 * 3600 })),
  { date: D, hrv: 60, restingHr: 50, sleepSecs: 7.5 * 3600, ...today },
];
const intake = (p: ReturnType<typeof computeDayPlan>, k: string) => p.intakes.find((i) => i.kind === k);

describe("garde-fou récupération : signaux", () => {
  it("sommeil < 6 h ou score < 60 ; absent → ignoré", () => {
    expect(sleepIsPoor({ date: D, hrv: null, sleepSecs: 5.5 * 3600 })).toBe(true);
    expect(sleepIsPoor({ date: D, hrv: null, sleepSecs: 7 * 3600, sleepScore: 55 })).toBe(true);
    expect(sleepIsPoor({ date: D, hrv: null, sleepSecs: 7 * 3600, sleepScore: 80 })).toBe(false);
    expect(sleepIsPoor({ date: D, hrv: null })).toBeNull();
  });
  it("FC au repos ≥ moyenne 7 j + 5 bpm, au moins 4 points", () => {
    expect(rhrIsHigh(series({ restingHr: 55 }), D)).toBe(true);
    expect(rhrIsHigh(series({ restingHr: 54 }), D)).toBe(false);
    expect(rhrIsHigh([{ date: D, hrv: null, restingHr: 70 }, { date: addDays(D, -1), hrv: null, restingHr: 50 }], D)).toBeNull();
  });
  it("2 signaux dégradés sur 3 → entretien ; 1 seul → non", () => {
    expect(recoveryStatus(series({ sleepSecs: 5 * 3600, restingHr: 56 }), D)).toMatchObject({ maintenance: true, available: 3 });
    expect(recoveryStatus(series({ sleepSecs: 5 * 3600, hrv: 50 }), D).maintenance).toBe(true);
    expect(recoveryStatus(series({ sleepSecs: 5 * 3600 }), D).maintenance).toBe(false);
    expect(recoveryStatus([{ date: D, hrv: null, sleepSecs: 4 * 3600 }], D)).toMatchObject({ maintenance: false, available: 1 });
  });
});

describe("garde-fou récupération dans le plan du jour", () => {
  const tired = series({ sleepSecs: 5 * 3600, restingHr: 57 });
  it("Jour Vert → « Vert entretien » : dîner à 160 g, déjeuner inchangé, glucides d'assiette +14 g", () => {
    const p = computeDayPlan(planInput({ hrvSeries: tired, options: { recoveryGuard: true } }));
    expect(p.classification.color).toBe("vert");
    expect(p.recovery.maintenance).toBe(true);
    expect(intake(p, "diner")?.starch).toMatchObject({ value: 160, color: "vert", bonusG: 50 });
    expect(intake(p, "dejeuner")?.starch?.value).toBe(110);
    expect(p.targets.plateCarbsG).toEqual([164, 194]);
  });
  it("empreinte du dîner (alerte Conjoint) inchangée par le bonus", () => {
    const a = computeDayPlan(planInput({ hrvSeries: tired, options: { recoveryGuard: true } }));
    const b = computeDayPlan(planInput({ hrvSeries: tired }));
    expect(dinnerSignature(a)).toBe(dinnerSignature(b));
    expect(b.recovery.maintenance).toBe(false);
  });
  it("jamais sur un Jour Jaune / Rouge, ni sur un dîner déjà monté en Jaune (J-1)", () => {
    const jaune = wo({ discipline: "ride", durationMin: 75, startTime: "17:00", tssPlanned: 70 });
    const pj = computeDayPlan(planInput({ hrvSeries: tired, options: { recoveryGuard: true }, workouts: { yesterday: [], today: [jaune], tomorrow: [] } }));
    expect(pj.recovery.maintenance).toBe(false);
    expect(intake(pj, "diner")?.starch?.value).toBe(280);
    const tomorrowVma = wo({ date: "2026-12-02", discipline: "run", durationMin: 50, startTime: "07:00", title: "VMA", tssPlanned: 70 });
    const pd = computeDayPlan(planInput({ hrvSeries: tired, options: { recoveryGuard: true }, workouts: { yesterday: [], today: [], tomorrow: [tomorrowVma] } }));
    expect(pd.recovery.maintenance).toBe(true);
    expect(intake(pd, "diner")?.starch).toMatchObject({ value: 280, color: "jaune" });
    expect(intake(pd, "diner")?.starch?.bonusG).toBeUndefined();
  });
});

describe("phase lutéale", () => {
  it("bascule manuelle prioritaire ; « Forcer actif » expire après 14 jours ; réelle avant prédite", () => {
    expect(lutealState({ date: D, mode: "auto", forcedAt: null, phase: "LUTEAL", predicted: null })).toMatchObject({ active: true, source: "intervals" });
    expect(lutealState({ date: D, mode: "auto", forcedAt: null, phase: null, predicted: "LUTEAL" }).active).toBe(true);
    expect(lutealState({ date: D, mode: "auto", forcedAt: null, phase: "FOLLICULAR", predicted: "LUTEAL" }).active).toBe(false);
    expect(lutealState({ date: D, mode: "off", forcedAt: null, phase: "LUTEAL", predicted: null }).active).toBe(false);
    expect(lutealState({ date: D, mode: "on", forcedAt: addDays(D, -13), phase: null, predicted: null })).toMatchObject({ active: true, mode: "on" });
    expect(lutealState({ date: D, mode: "on", forcedAt: addDays(D, -14), phase: null, predicted: null })).toMatchObject({ active: false, mode: "auto" });
    // Stérilet hormonal : champ absent, vide ou inconnu → Auto inactif, sans erreur.
    for (const v of [null, undefined, "", "NONE", "   "]) expect(lutealState({ date: D, mode: "auto", forcedAt: null, phase: v, predicted: v })).toEqual({ active: false, source: null, mode: "auto" });
  });

  const ht = wo({ discipline: "ride", durationMin: 90, startTime: "06:00", tssPlanned: 60 });
  const strength = wo({ discipline: "strength", durationMin: 45, startTime: "06:30" });
  it("tampon +10 g de glucides (40 g, sans protéines) ; sodium 700–1000 ; rappel hydratation", () => {
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [ht], tomorrow: [] }, options: { luteal: true } }));
    expect(intake(p, "tampon")).toMatchObject({ protein: { value: 0 }, carbsG: 40 });
    expect(p.intraFueling[0]?.sodiumMgPerL).toEqual([700, 1000]);
    expect(p.luteal).toMatchObject({ active: true, applied: true });
    expect(p.luteal.notes[0]).toContain("500 ml");
    const m = computeDayPlan(planInput({ workouts: { yesterday: [], today: [strength], tomorrow: [] }, options: { luteal: true } }));
    // Musculation facile de 45 min avant le petit-déjeuner : tampon aussi (jamais à jeun, 29 décembre 2026).
    expect(intake(m, "tampon")).toMatchObject({ protein: { value: 0 }, carbsG: 40 });
  });
  it("shaker : +5 g seulement sous 40 g, plafond 40 g", () => {
    const late = wo({ discipline: "run", durationMin: 50, startTime: "14:00" });
    const shaker = (g: number, luteal: boolean) =>
      intake(computeDayPlan(planInput({ workouts: { yesterday: [], today: [late], tomorrow: [] }, options: { shakerProteinG: g, luteal } })), "shaker")?.protein.value;
    expect(shaker(40, true)).toBe(40);
    expect(shaker(30, true)).toBe(35);
    expect(shaker(37, true)).toBe(40);
    expect(shaker(30, false)).toBe(30);
  });
  it("jour sans séance (ou vélotaf seul) : rien n'est appliqué, la couleur ne change jamais", () => {
    const p = computeDayPlan(planInput({ office: { yesterday: false, today: true, tomorrow: false }, options: { luteal: true } }));
    expect(p.luteal).toMatchObject({ active: true, applied: false, notes: [] });
    expect(intake(p, "tampon")).toBeUndefined();
    expect(p.classification.color).toBe("vert");
  });
  it("non-cumul : garde-fou (dîner) + phase lutéale (prises d'effort) le même jour, plafonds respectés", () => {
    const tired = series({ sleepSecs: 5 * 3600, restingHr: 57 });
    const easy = wo({ discipline: "ride", durationMin: 40, startTime: "06:00", tssPlanned: 30 });
    const p = computeDayPlan(planInput({ hrvSeries: tired, workouts: { yesterday: [], today: [easy], tomorrow: [] }, options: { recoveryGuard: true, luteal: true, shakerProteinG: 40 } }));
    expect(intake(p, "diner")?.starch?.value).toBe(160);
    expect(intake(p, "tampon")).toMatchObject({ protein: { value: 0 }, carbsG: 40 });
    expect(p.intakes.filter((i) => i.kind === "shaker").every((i) => i.protein.value <= 40)).toBe(true);
    expect(p.classification.color).toBe("vert");
  });
});

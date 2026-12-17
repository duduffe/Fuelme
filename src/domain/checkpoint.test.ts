import { describe, expect, it } from "vitest";
import type { BodyMeasure } from "./bodyTrend";
import {
  autoRemoveStep, checkpointLines, checkpointView, CHECKPOINT_INITIAL, decideCheckpoint, fourWeekProgress, removeStep, stepCutG, stepsOn,
} from "./checkpoint";
import { computeDayPlan } from "./dayPlan";
import { planInput, wo } from "./fixtures.test-utils";
import { goalPhase } from "./goal";
import { addDays, type IsoDate } from "./time";

const D: IsoDate = "2027-01-17";
const SINCE: IsoDate = "2026-12-14";
/** Pesées quotidiennes sur 5 semaines, de `from` kg à `to` kg (linéaire). */
const weights = (from: number, to: number): BodyMeasure[] =>
  Array.from({ length: 35 }, (_, i) => ({ date: addDays(D, i - 34), weightKg: from + ((to - from) * i) / 34, waistCm: null, hipsCm: null }));
const waist = (date: IsoDate, cm: number): BodyMeasure => ({ date, weightKg: null, waistCm: cm, hipsCm: null });
const OK = { hungry: false, tired: false, sessionsOk: true };
const CALM = { recoveryTriggered: false, energyLow: false };
const setting = { mode: "affiner" as const, since: SINCE };

describe("point des 4 semaines : tendance réelle", () => {
  it("perte d'au moins 0,25 % par semaine, ou 1 cm de taille en moins : pas de stagnation", () => {
    expect(fourWeekProgress(weights(80, 79), D)).toMatchObject({ status: "perte" });
    expect(fourWeekProgress(weights(80, 79.9), D)).toMatchObject({ status: "stagnation" });
    // Poids stable mais tour de taille en baisse : la taille bouge en premier.
    expect(fourWeekProgress([...weights(80, 80), waist(addDays(D, -29), 92), waist(addDays(D, -1), 90.5)], D)).toMatchObject({ status: "perte", waistDeltaCm: -1.5 });
    expect(fourWeekProgress([waist(addDays(D, -29), 92), waist(addDays(D, -1), 91.5)], D)).toMatchObject({ status: "stagnation", weightPctPerWeek: null });
  });
  it("moins de 3 pesées par semaine et pas de tour de taille comparable : données insuffisantes, aucune question", () => {
    expect(fourWeekProgress(weights(80, 80).slice(-10), D).status).toBe("donnees_insuffisantes");
    const v = checkpointView({ setting, state: CHECKPOINT_INITIAL, measures: [], date: D });
    expect(v).toMatchObject({ open: true, due: false });
    expect(checkpointLines(v, CHECKPOINT_INITIAL)[0]).toContain("pas assez de mesures");
  });
  it("questions seulement après 4 semaines de phase « m'affiner », en cas de stagnation", () => {
    const m = weights(80, 80);
    expect(checkpointView({ setting, state: CHECKPOINT_INITIAL, measures: m, date: D }).due).toBe(true);
    expect(checkpointView({ setting: { ...setting, since: addDays(D, -27) }, state: CHECKPOINT_INITIAL, measures: m, date: D }).due).toBe(false);
    expect(checkpointView({ setting: { ...setting, mode: "entretien" }, state: CHECKPOINT_INITIAL, measures: m, date: D }).due).toBe(false);
    expect(checkpointView({ setting, state: CHECKPOINT_INITIAL, measures: weights(80, 79), date: D }).due).toBe(false);
    expect(checkpointLines(checkpointView({ setting, state: CHECKPOINT_INITIAL, measures: weights(80, 79), date: D }), CHECKPOINT_INITIAL)[0]).toContain("tu perds");
  });
});

describe("point des 4 semaines : cycle et rétention d'eau", () => {
  const swollen = (m: BodyMeasure[], lastDays: number, extraKg: number): BodyMeasure[] =>
    m.map((x) => (x.date > addDays(D, -lastDays) ? { ...x, weightKg: x.weightKg! + extraKg, retention: true } : x));
  it("semaine de rétention : pesées écartées, point reporté, aucune question", () => {
    const m = swollen(weights(80, 79), 7, 1.5);
    expect(fourWeekProgress(m, D)).toEqual({ status: "retention", weightPctPerWeek: null, waistDeltaCm: null });
    const v = checkpointView({ setting, state: CHECKPOINT_INITIAL, measures: m, date: D });
    expect(v.due).toBe(false);
    expect(checkpointLines(v, CHECKPOINT_INITIAL)[0]).toContain("reporté : rétention d'eau");
  });
  it("quelques jours de rétention seulement : la tendance se lit sur les pesées hors rétention", () => {
    // 3 jours gonflés de 1,5 kg : sans la case, la perte passerait pour une stagnation.
    const m = swollen(weights(80, 79), 3, 1.5);
    expect(fourWeekProgress(m.map((x) => ({ ...x, retention: false })), D).status).toBe("stagnation");
    expect(fourWeekProgress(m, D).status).toBe("perte");
  });
  it("tour de taille mesuré en rétention : ignoré", () => {
    const m = [waist(addDays(D, -29), 92), waist(addDays(D, -8), 90.5), { ...waist(addDays(D, -1), 93), retention: true }];
    // La dernière mesure hors rétention (il y a 8 jours) compte ; la mesure gonflée ne masque pas la baisse.
    expect(fourWeekProgress(m, D)).toMatchObject({ status: "perte", waistDeltaCm: -1.5 });
    // Plus de mesure propre assez récente : point reporté.
    expect(fourWeekProgress(m, addDays(D, 3))).toMatchObject({ status: "retention" });
  });
});

describe("point des 4 semaines : décision", () => {
  it("tout va bien : un cran à partir de demain, prochain point dans 4 semaines", () => {
    const r = decideCheckpoint(CHECKPOINT_INITIAL, OK, CALM, D);
    expect(r.outcome).toBe("cran");
    expect(r.state).toMatchObject({ steps: 1, nextFrom: addDays(D, 28), last: { date: D, outcome: "cran" } });
    expect([stepsOn(r.state, D), stepsOn(r.state, addDays(D, 1))]).toEqual([0, 1]);
    expect(checkpointView({ setting, state: r.state, measures: weights(80, 80), date: addDays(D, 1) }).due).toBe(false);
  });
  it("faim, fatigue ou séances difficiles : pas de cran, une semaine d'entretien", () => {
    for (const a of [{ ...OK, hungry: true }, { ...OK, tired: true }, { ...OK, sessionsOk: false }]) {
      const r = decideCheckpoint(CHECKPOINT_INITIAL, a, CALM, D);
      expect(r.outcome).toBe("entretien");
      expect(r.state).toMatchObject({ steps: 0, pauseUntil: addDays(D, 6) });
      expect(goalPhase({ setting, date: addDays(D, 6), checkpointPauseUntil: r.state.pauseUntil }).reasons).toContain("point_fatigue");
      expect(goalPhase({ setting, date: addDays(D, 7), checkpointPauseUntil: r.state.pauseUntil }).reasons).not.toContain("point_fatigue");
    }
  });
  it("récupération dégradée ou énergie basse : pas de cran, on repose la question dans une semaine", () => {
    for (const s of [{ ...CALM, recoveryTriggered: true }, { ...CALM, energyLow: true }]) {
      const r = decideCheckpoint(CHECKPOINT_INITIAL, OK, s, D);
      expect(r).toMatchObject({ outcome: "garde_fou", state: { steps: 0, nextFrom: addDays(D, 7) } });
    }
  });
  it("jamais plus de 2 crans", () => {
    const one = decideCheckpoint(CHECKPOINT_INITIAL, OK, CALM, D).state;
    const two = decideCheckpoint(one, OK, CALM, addDays(D, 28)).state;
    expect(two.steps).toBe(2);
    expect(decideCheckpoint(two, OK, CALM, addDays(D, 56))).toMatchObject({ outcome: "plafond", state: { steps: 2 } });
  });
  it("perte de plus de 0,5 % par semaine : un cran se retire, au plus un toutes les 2 semaines ; retrait manuel", () => {
    const one = decideCheckpoint(CHECKPOINT_INITIAL, OK, CALM, D).state;
    expect(autoRemoveStep(one, -0.4, addDays(D, 10))).toBeNull();
    expect(autoRemoveStep(CHECKPOINT_INITIAL, -0.8, D)).toBeNull();
    const back = autoRemoveStep(one, -0.6, addDays(D, 10))!;
    expect(back).toMatchObject({ steps: 0, autoRemovedOn: addDays(D, 10) });
    expect([stepsOn(back, addDays(D, 10)), stepsOn(back, addDays(D, 11))]).toEqual([1, 0]);
    const two = { ...decideCheckpoint(one, OK, CALM, addDays(D, 28)).state, autoRemovedOn: addDays(D, 30) };
    expect(autoRemoveStep(two, -0.6, addDays(D, 40))).toBeNull();
    expect(autoRemoveStep(two, -0.6, addDays(D, 44))?.steps).toBe(1);
    expect(removeStep(one, addDays(D, 3)).steps).toBe(0);
    expect(removeStep(CHECKPOINT_INITIAL, D)).toBe(CHECKPOINT_INITIAL);
  });
});

describe("effet d'un cran sur le plan du jour", () => {
  const plan = (steps: number, today = [] as ReturnType<typeof wo>[], extra = {}) =>
    computeDayPlan(planInput({ workouts: { yesterday: [], today, tomorrow: [] }, options: { goal: { setting: { mode: "affiner", since: "2026-11-30" }, deficitSteps: steps, ...extra } } }));
  const starch = (p: ReturnType<typeof plan>) => p.intakes.filter((i) => i.starch).map((i) => i.starch!.value);
  const gym = wo({ discipline: "strength", durationMin: 45, startTime: "12:30" });
  const ride = wo({ discipline: "ride", durationMin: 75, tssPlanned: 70, startTime: "10:00" });

  it("−40 g de féculents par repas et par cran, jamais sous 60 g", () => {
    expect([stepCutG(110, 1), stepCutG(110, 2), stepCutG(200, 2), stepCutG(50, 1), stepCutG(200, 5)]).toEqual([40, 50, 80, 0, 80]);
  });
  it("Jour Vert : 110 g → 70 g → 60 g, déficit et glucides d'assiette suivent", () => {
    const [p0, p1, p2] = [plan(0), plan(1), plan(2)];
    expect([starch(p0), starch(p1), starch(p2)]).toEqual([[110, 110], [70, 70], [60, 60]]);
    expect(p1.targets.energy.deficitKcal).toEqual([p0.targets.energy.deficitKcal[0] + 90, p0.targets.energy.deficitKcal[1] + 90]);
    expect(p1.targets.plateCarbsG).toEqual([p0.targets.plateCarbsG[0] - 22, p0.targets.plateCarbsG[1] - 22]);
    expect(p1.intakes.some((i) => i.notes.some((n) => n.includes("point des 4 semaines")))).toBe(true);
  });
  it("jour de musculation : 200 g → 160 g → 120 g ; jour d'endurance : inchangé", () => {
    expect([starch(plan(0, [gym])), starch(plan(1, [gym])), starch(plan(2, [gym]))]).toEqual([[200, 200], [160, 160], [120, 120]]);
    expect(starch(plan(2, [ride]))).toEqual(starch(plan(0, [ride])));
    expect(plan(2, [ride]).targets.energy.deficitKcal).toEqual([0, 0]);
  });
  it("jamais sous 30 kcal/kg : le plancher baisse de 1 par cran et l'appoint de féculents joue toujours", () => {
    const run = wo({ discipline: "run", durationMin: 60, tssPlanned: 45, startTime: "17:30" });
    for (const s of [0, 1, 2]) expect(plan(s, [run]).targets.energy.plannedEa).toBeGreaterThanOrEqual(32 - s);
    for (const s of [1, 2]) for (const w of [[], [gym]]) expect(plan(s, w).targets.energy.plannedEa).toBeGreaterThanOrEqual(30);
  });
  it("pas de cran pendant une pause du déficit (semaine d'entretien du point)", () => {
    const p = plan(2, [], { checkpointPauseUntil: "2099-01-01" });
    expect(p.targets.energy.deficitKcal).toEqual([0, 0]);
    expect(p.intakes.every((i) => !i.starch?.cutG)).toBe(true);
  });
});

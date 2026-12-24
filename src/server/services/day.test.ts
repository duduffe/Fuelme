import { describe, expect, it } from "vitest";
import { openDb, runMigrations } from "../db/client";
import { workouts } from "../db/schema";
import { loadDayPlan } from "../plan";
import {
  clearMealLog, logMeal, mealLogsFor, setMovementStatus, setOfficeDay,
  setWorkoutTiming, unzapWorkout, zapWorkout,
} from "./day";

const TODAY = "2026-12-01";
const NOW = { date: TODAY, time: "06:00" };
const setup = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  const db = h.db;
  const add = (p: Partial<typeof workouts.$inferInsert> = {}) =>
    db.insert(workouts).values({ date: TODAY, title: "Sweet spot", discipline: "ride", durationMin: 60, tssPlanned: 65, startTime: "17:00", ...p }).returning().get().id;
  return { db, add };
};

describe("zapper une séance", () => {
  it("Jaune → Vert puis annulation du zap", () => {
    const { db, add } = setup();
    const id = add();
    expect(zapWorkout(db, id, NOW)).toEqual({ ok: true });
    expect(loadDayPlan(db, TODAY, NOW).classification.color).toBe("vert");
    expect(unzapWorkout(db, id)).toEqual({ ok: true });
    expect(loadDayPlan(db, TODAY, NOW).classification.color).toBe("jaune");
  });
  it("demain matin autorisé ; hier, après-demain ou séance réalisée refusés", () => {
    const { db, add } = setup();
    expect(zapWorkout(db, add({ date: "2026-12-02" }), NOW).ok).toBe(true);
    expect(zapWorkout(db, add({ date: "2026-11-30" }), NOW).ok).toBe(false);
    expect(zapWorkout(db, add({ date: "2026-12-03" }), NOW).ok).toBe(false);
    expect(zapWorkout(db, add({ status: "completed" }), NOW)).toEqual({ ok: false, error: "Séance déjà réalisée" });
    expect(zapWorkout(db, 999, NOW).ok).toBe(false);
  });
  it("un second zap est refusé (il ne doit pas déplacer l'heure du zap)", () => {
    const { db, add } = setup();
    const id = add({ date: "2026-12-02", startTime: "06:00", title: "VO2 5x4" });
    expect(zapWorkout(db, id, { date: TODAY, time: "18:00" }).ok).toBe(true);
    expect(zapWorkout(db, id, { date: TODAY, time: "19:30" })).toEqual({ ok: false, error: "Séance déjà zappée" });
    expect(loadDayPlan(db, TODAY, { date: TODAY, time: "19:31" }).j1.active).toBe(false);
  });

  it("le zap mémorise l'heure (règle J-1 des 19h00)", () => {
    const { db, add } = setup();
    const id = add({ date: "2026-12-02", startTime: "06:00", title: "VO2 5x4" });
    zapWorkout(db, id, { date: TODAY, time: "19:30" });
    expect(loadDayPlan(db, TODAY, { date: TODAY, time: "19:31" }).j1.active).toBe(true);
    unzapWorkout(db, id);
    zapWorkout(db, id, { date: TODAY, time: "18:30" });
    expect(loadDayPlan(db, TODAY, { date: TODAY, time: "18:31" }).j1.active).toBe(false);
  });
});

describe("moment d'une séance sans heure", () => {
  it("Midi : plus de tampon, déjeuner après la séance ; refusé si la séance a une heure", () => {
    const { db, add } = setup();
    setOfficeDay(db, TODAY, false);
    const id = add({ startTime: null, discipline: "strength", title: "Muscu", tssPlanned: null, durationMin: 45 });
    // Sans moment choisi : supposée à 10h30, pas de tampon à l'aube.
    expect(loadDayPlan(db, TODAY, NOW).intakes.some((i) => i.kind === "tampon")).toBe(false);
    expect(setWorkoutTiming(db, id, "matin").ok).toBe(true);
    expect(loadDayPlan(db, TODAY, NOW).intakes.some((i) => i.kind === "tampon")).toBe(true);
    expect(setWorkoutTiming(db, id, "midi").ok).toBe(true);
    const plan = loadDayPlan(db, TODAY, NOW);
    expect(plan.intakes.some((i) => i.kind === "tampon")).toBe(false);
    expect(plan.intakes.find((i) => i.kind === "dejeuner")?.time).toBe("13:00");
    expect(setWorkoutTiming(db, add(), "soir").ok).toBe(false);
  });
});

describe("jour et mouvement", () => {
  it("bascule Bureau / Télétravail et retour au réglage par défaut", () => {
    const { db } = setup();
    expect(loadDayPlan(db, TODAY, NOW).isOfficeDay).toBe(true);
    setOfficeDay(db, TODAY, false);
    expect(loadDayPlan(db, TODAY, NOW).isOfficeDay).toBe(false);
    setOfficeDay(db, TODAY, null);
    expect(loadDayPlan(db, TODAY, NOW).isOfficeDay).toBe(true);
  });
  it("marche du jour sans séance ni vélotaf, marquée faite", () => {
    const { db } = setup();
    expect(loadDayPlan(db, TODAY, NOW).movement).toMatchObject({ mode: "covered", start: null });
    setOfficeDay(db, TODAY, false);
    setMovementStatus(db, TODAY, "done");
    expect(loadDayPlan(db, TODAY, NOW).movement).toMatchObject({ mode: "walk", start: "11:00", status: "done" });
  });
});

describe("validation des repas 1-tap", () => {
  it("enregistre, remplace et annule avec un snapshot des cibles", () => {
    const { db } = setup();
    expect(logMeal(db, TODAY, "dejeuner", "valide", NOW)).toEqual({ ok: true });
    logMeal(db, TODAY, "dejeuner", "portion_plus", NOW);
    expect(mealLogsFor(db, TODAY).get("dejeuner")).toBe("portion_plus");
    expect(logMeal(db, TODAY, "shaker", "valide", NOW).ok).toBe(false);
    clearMealLog(db, TODAY, "dejeuner");
    expect(mealLogsFor(db, TODAY).size).toBe(0);
  });

  it("deux shakers le même jour : chacun se valide séparément (clés « shaker » et « shaker#2 »)", () => {
    const { db, add } = setup();
    // Musculation tôt le matin (shaker : petit-déjeuner à plus de 2 h) + séance du soir (shaker avant le dîner décalé).
    add({ title: "Renforcement", discipline: "strength", durationMin: 45, tssPlanned: 0, startTime: "05:30" });
    add({ title: "Home-Trainer", startTime: "18:00" });
    setOfficeDay(db, TODAY, true);
    const plan = loadDayPlan(db, TODAY, NOW);
    const shakers = plan.intakes.filter((i) => i.kind === "shaker");
    expect(shakers).toHaveLength(2);
    expect(logMeal(db, TODAY, "shaker", "valide", NOW)).toEqual({ ok: true });
    const logs = mealLogsFor(db, TODAY);
    expect(logs.get("shaker")).toBe("valide");
    expect(logs.has("shaker#2")).toBe(false);
    expect(logMeal(db, TODAY, "shaker#2", "valide", NOW)).toEqual({ ok: true });
    expect(mealLogsFor(db, TODAY).size).toBe(2);
    expect(logMeal(db, TODAY, "shaker#3", "valide", NOW).ok).toBe(false);
  });
});

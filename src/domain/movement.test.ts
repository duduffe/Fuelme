import { describe, expect, it } from "vitest";
import { wo } from "./fixtures.test-utils";
import { hrvIsLow, movementDetected, movementStatus, proposeMovement } from "./movement";
import { evaluateSessions } from "./sessions";
import { addDays } from "./time";

const D = "2026-12-08";
const series = (values: (number | null)[], today: number | null) => [
  ...values.map((hrv, i) => ({ date: addDays(D, -(i + 1)), hrv })),
  { date: D, hrv: today },
];

describe("VFC en baisse", () => {
  const week = [60, 62, 58, 61, 59, 63, 57]; // moyenne 60, écart-type 2
  it("VFC < moyenne 7 j − 1 écart-type → basse", () => {
    expect(hrvIsLow(series(week, 57), D)).toBe(true);
  });
  it("VFC dans la norme → pas basse", () => {
    expect(hrvIsLow(series(week, 58.5), D)).toBe(false);
  });
  it("VFC du jour absente → règle ignorée", () => {
    expect(hrvIsLow(series(week, null), D)).toBeNull();
  });
  it("VFC exactement au seuil → pas basse (inégalité stricte)", () => {
    expect(hrvIsLow(series(week, 58), D)).toBe(false);
  });
  it("historique insuffisant → règle ignorée", () => {
    expect(hrvIsLow(series([60, null, null, 61, null, null, null], 40), D)).toBeNull();
  });
});

describe("mode de mouvement du jour", () => {
  const run = (p = {}) => wo({ discipline: "run", durationMin: 50, startTime: "07:00", ...p });
  const ev = (ws: ReturnType<typeof wo>[]) => evaluateSessions(ws, false);
  const base = { todayEvals: ev([]), yesterdayEvals: ev([]), hrvLow: null, tendonStiffness: false };

  it("par défaut : Course/Marche ≤ 140 bpm", () => {
    expect(proposeMovement(base).mode).toBe("run_walk");
  });
  it("séance CAP ou Brick aujourd'hui → couvert", () => {
    expect(proposeMovement({ ...base, todayEvals: ev([run()]) }).mode).toBe("covered");
    expect(proposeMovement({ ...base, todayEvals: ev([wo({ discipline: "brick", durationMin: 90 })]) }).reasons).toEqual([
      "Couvert par ta séance CAP/Brick",
    ]);
  });
  it("le mouvement quotidien lui-même ne « couvre » pas le défi", () => {
    expect(proposeMovement({ ...base, todayEvals: ev([run({ durationMin: 18 })]) }).mode).toBe("run_walk");
  });
  it("CAP zappée aujourd'hui → pas couvert", () => {
    expect(proposeMovement({ ...base, todayEvals: ev([run({ status: "skipped" })]) }).mode).toBe("run_walk");
  });
  it("lendemain de CAP/Brick → marche rapide GLUT4", () => {
    expect(proposeMovement({ ...base, yesterdayEvals: ev([run({ durationMin: 75 })]) }).mode).toBe("fast_walk");
  });
  it("VFC basse ou raideur → marche rapide", () => {
    expect(proposeMovement({ ...base, hrvLow: true }).mode).toBe("fast_walk");
    expect(proposeMovement({ ...base, tendonStiffness: true }).mode).toBe("fast_walk");
  });
});

describe("validation du mouvement", () => {
  it("détecte une activité Run/Walk réalisée ≥ 12 min", () => {
    expect(movementDetected([wo({ discipline: "walk", durationMin: 12, status: "completed" })])).toBe(true);
    expect(movementDetected([wo({ discipline: "walk", durationMin: 11, status: "completed" })])).toBe(false);
    expect(movementDetected([wo({ discipline: "walk", durationMin: 20, status: "planned" })])).toBe(false);
    expect(movementDetected([wo({ discipline: "ride", durationMin: 30, status: "completed" })])).toBe(false);
  });
  it("le choix manuel prime, couvert = fait", () => {
    expect(movementStatus("skipped", [wo({ discipline: "walk", durationMin: 20, status: "completed" })], "run_walk")).toBe("skipped");
    expect(movementStatus("pending", [wo({ discipline: "walk", durationMin: 20, status: "completed" })], "run_walk")).toBe("done");
    expect(movementStatus("pending", [], "covered")).toBe("pending");
    expect(movementStatus("pending", [wo({ discipline: "brick", durationMin: 90, status: "completed" })], "covered")).toBe("done");
  });
});

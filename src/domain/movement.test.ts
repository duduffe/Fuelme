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

describe("bouger : une séance ou le vélotaf suffit, sinon 30 min de marche", () => {
  const propose = (ws: ReturnType<typeof wo>[], bike = false) => proposeMovement(evaluateSessions(ws, bike), bike);

  it("jour sans séance ni vélotaf → la marche", () => {
    expect(propose([])).toEqual({ mode: "walk", reason: "Pas de séance ni de vélo aujourd'hui" });
  });
  it("séance du jour, quelle qu'elle soit (musculation, marche prévue) → rien en plus", () => {
    for (const w of [wo({ discipline: "strength", durationMin: 40 }), wo({ discipline: "swim", durationMin: 40 }), wo({ discipline: "walk", durationMin: 40 })])
      expect(propose([w])).toEqual({ mode: "covered", reason: "Ta séance du jour suffit" });
  });
  it("vélotaf → il suffit", () => {
    expect(propose([], true)).toEqual({ mode: "covered", reason: "Ton vélo du travail suffit" });
  });
  it("séance pas faite : pas de marche ajoutée à la place", () => {
    expect(propose([wo({ discipline: "run", durationMin: 50, status: "skipped" })]).mode).toBe("covered");
  });
});

describe("validation du mouvement", () => {
  it("détecte une activité Run/Walk réalisée ≥ 12 min", () => {
    expect(movementDetected([wo({ discipline: "walk", durationMin: 12, status: "completed" })])).toBe(true);
    expect(movementDetected([wo({ discipline: "walk", durationMin: 11, status: "completed" })])).toBe(false);
    expect(movementDetected([wo({ discipline: "walk", durationMin: 20, status: "planned" })])).toBe(false);
    expect(movementDetected([wo({ discipline: "ride", durationMin: 30, status: "completed" })])).toBe(false);
  });
  it("le choix manuel prime ; sinon une activité faite suffit", () => {
    expect(movementStatus("skipped", [wo({ discipline: "walk", durationMin: 20, status: "completed" })])).toBe("skipped");
    expect(movementStatus("pending", [wo({ discipline: "walk", durationMin: 20, status: "completed" })])).toBe("done");
    expect(movementStatus("pending", [])).toBe("pending");
    expect(movementStatus("pending", [wo({ discipline: "brick", durationMin: 90, status: "completed" })])).toBe("done");
  });
});

import { describe, expect, it } from "vitest";
import { classifyDay, upgradeColor } from "./color";
import { wo } from "./fixtures.test-utils";
import { evaluateSessions } from "./sessions";
import type { Workout } from "./types";

const classify = (ws: Workout[], office = false) => classifyDay(evaluateSessions(ws, office));
const ride = (tss: number, durationMin = 60, extra: Partial<Workout> = {}) =>
  wo({ discipline: "ride", durationMin, tssPlanned: tss, startTime: "10:00", ...extra });

describe("classification Vert / Jaune / Rouge", () => {
  it("journée sans séance = Vert", () => {
    expect(classify([]).color).toBe("vert");
  });
  it.each([
    [49, 45, "vert"],
    [50, 45, "jaune"],
    // Sport facile : 55 TSS/h au plus, 90 min et 75 TSS au plus (voir `easyDay.test.ts`).
    [55, 60, "vert"],
    [56, 60, "jaune"],
    [115, 60, "jaune"],
    [116, 60, "rouge"],
  ] as const)("TSS %i en %i min → %s", (tss, durationMin, color) => {
    expect(classify([ride(tss, durationMin)]).color).toBe(color);
  });
  it("seuils appliqués sans arrondi : 49,6 → Vert, 115,4 → Rouge", () => {
    expect(classify([ride(49.6)]).color).toBe("vert");
    expect(classify([ride(115.4)]).color).toBe("rouge");
  });
  it("additionne plusieurs séances cardio", () => {
    expect(classify([ride(50), wo({ discipline: "swim", durationMin: 40, tssPlanned: 30 })]).color).toBe("jaune");
  });
  it("plus de 2 h de cardio cumulé = Rouge même à faible TSS", () => {
    expect(classify([ride(100, 120)]).color).toBe("jaune");
    expect(classify([ride(100, 121)]).color).toBe("rouge");
  });
  it("une intensité suffit à passer en Jaune", () => {
    expect(classify([ride(30, 45, { title: "Sweet spot 2x10" })]).color).toBe("jaune");
  });
  it("musculation : TSS exclu, mais 30 min ou plus font un Jour Jaune (jamais Rouge)", () => {
    const c = classify([wo({ discipline: "strength", durationMin: 75, tssPlanned: 180 })]);
    expect(c.color).toBe("jaune");
    expect(c.cardioTss).toBe(0);
    expect(c.reasons).toContain("Musculation 75 min");
    expect(classify([wo({ discipline: "strength", durationMin: 30 })]).color).toBe("jaune");
    expect(classify([wo({ discipline: "strength", durationMin: 25, tssPlanned: 80 })]).color).toBe("vert");
    expect(classify([wo({ discipline: "strength", durationMin: 45, status: "skipped" })]).color).toBe("vert");
  });
  it("exclut le vélotaf, même cumulé", () => {
    const commute = [
      ride(15, 25, { startTime: "07:15" }),
      ride(20, 30, { startTime: "18:30" }),
    ];
    expect(classify(commute, true).cardioTss).toBe(0);
    expect(classify([...commute, ride(40, 45)], true).color).toBe("vert");
  });
  it("exclut le mouvement quotidien", () => {
    expect(classify([ride(45), wo({ discipline: "run", durationMin: 20, tssPlanned: 15 })]).color).toBe("vert");
  });
  it("exclut une séance zappée", () => {
    expect(classify([ride(80, 60, { status: "skipped" })]).color).toBe("vert");
  });
  it("ignore les mots-clés d'intensité sur la musculation", () => {
    expect(classify([wo({ discipline: "strength", durationMin: 20, title: "Circuit Z5" })]).color).toBe("vert");
  });
  it("signale un TSS estimé", () => {
    const c = classify([wo({ discipline: "swim", durationMin: 60 })]);
    expect(c.cardioTss).toBe(50);
    expect(c.anyTssEstimated).toBe(true);
    expect(c.color).toBe("vert");
  });
  it("monte d'un cran avec plafond Rouge", () => {
    expect(upgradeColor("vert")).toBe("jaune");
    expect(upgradeColor("jaune")).toBe("rouge");
    expect(upgradeColor("rouge")).toBe("rouge");
  });
});

describe("semaine légère : la musculation sans vélotaf reste en Vert (29 décembre 2026)", () => {
  const strength = (durationMin = 35) => wo({ discipline: "strength", durationMin, startTime: "10:30" });
  const light = (ws: Workout[], afterLongRide = false) => classifyDay(evaluateSessions(ws, false), afterLongRide, true);
  it("musculation seule → Vert ; hors semaine légère → Jaune", () => {
    expect(light([strength()])).toMatchObject({ color: "vert", kind: "vert", reasons: ["Semaine légère : musculation 35 min, sans vélotaf"] });
    expect(light([strength()]).light).toBeUndefined();
    expect(classify([strength()]).kind).toBe("jaune_force");
  });
  it("toute autre raison garde sa couleur : cardio, HIIT, course, lendemain de long vélo, Rouge", () => {
    expect(light([strength(), ride(80)]).kind).toBe("jaune_endurance");
    expect(light([strength(), ride(20, 20, { title: "HIIT" })]).kind).toBe("jaune_force");
    expect(light([strength(), wo({ discipline: "run", durationMin: 40, tssPlanned: 30, startTime: "16:00" })]).color).toBe("jaune");
    expect(light([strength()], true).kind).toBe("jaune_force");
    expect(light([strength(), ride(150, 180)]).color).toBe("rouge");
  });
});

import { describe, expect, it } from "vitest";
import { computeDayPlan } from "./dayPlan";
import { planInput } from "./fixtures.test-utils";
import { dueNotifications, movementStart, toSend } from "./notifications";

const TIMES = { morning: "06:15", evening: "18:00", conjoint: "17:30" };
const D = "2026-12-01";

describe("notifications du jour", () => {
  it("06h15, 17h30, 18h00 ; rappel mouvement 30 min avant le créneau choisi", () => {
    const plan = computeDayPlan(planInput({ movementSlot: "apres_dejeuner" }));
    expect(movementStart(plan)).toBe("13:00");
    expect(dueNotifications(plan, TIMES).map((n) => [n.type, n.due])).toEqual([
      ["athlete_morning", "06:15"],
      ["athlete_movement", "12:30"],
      ["conjoint_evening", "17:30"],
      ["athlete_evening", "18:00"],
    ]);
  });

  it("pas de rappel mouvement sans créneau, si déjà fait ou couvert par une séance", () => {
    expect(dueNotifications(computeDayPlan(planInput()), TIMES).some((n) => n.type === "athlete_movement")).toBe(false);
    const done = computeDayPlan(planInput({ movementSlot: "matin", movementManualStatus: "done" }));
    expect(dueNotifications(done, TIMES).some((n) => n.type === "athlete_movement")).toBe(false);
  });

  it("créneau matin en télétravail : rappel avant le petit-déjeuner", () => {
    const plan = computeDayPlan(planInput({ movementSlot: "matin" }));
    expect(movementStart(plan)).toBe("07:00");
    expect(dueNotifications(plan, TIMES).find((n) => n.type === "athlete_movement")?.due).toBe("06:30");
  });

  it("créneau matin un jour de Bureau : rappel à 06h30, avant le départ en vélotaf (pas à 07h40)", () => {
    const plan = computeDayPlan(planInput({ movementSlot: "matin", office: { yesterday: false, today: true, tomorrow: false } }));
    expect(dueNotifications(plan, TIMES).find((n) => n.type === "athlete_movement")).toMatchObject({ due: "06:30", expires: "06:40" });
    // Le tampon anti-cortisol précède le mouvement, pas seulement le vélotaf.
    expect(plan.intakes.find((i) => i.kind === "tampon")?.time).toBe("06:25");
  });

  it("créneau « Avant déjeuner » : rappel 45 min avant le déjeuner (course vers 12h15)", () => {
    const plan = computeDayPlan(planInput({ movementSlot: "avant_dejeuner" }));
    expect(movementStart(plan)).toBe("12:15");
    expect(dueNotifications(plan, TIMES).find((n) => n.type === "athlete_movement")?.due).toBe("11:45");
  });
});

describe("envoi et rattrapage (plafond 2 h)", () => {
  const due = dueNotifications(computeDayPlan(planInput()), TIMES);
  const at = (time: string) => ({ date: D, time });

  it("rien avant l'heure, envoi à l'heure", () => {
    expect(toSend(due, D, at("06:14"), new Set())).toEqual([]);
    expect(toSend(due, D, at("06:15"), new Set()).map((n) => n.type)).toEqual(["athlete_morning"]);
  });
  it("jamais deux fois", () => {
    expect(toSend(due, D, at("06:20"), new Set(["athlete_morning"]))).toEqual([]);
  });
  it("rattrapage après coupure si moins de 2 h de retard", () => {
    expect(toSend(due, D, at("08:15"), new Set()).map((n) => n.type)).toEqual(["athlete_morning"]);
    expect(toSend(due, D, at("08:16"), new Set())).toEqual([]);
  });
  it("redémarrage à 18h30 : 17h30 et 18h00 rattrapées, pas le brief du matin", () => {
    expect(toSend(due, D, at("18:30"), new Set()).map((n) => n.type)).toEqual(["conjoint_evening", "athlete_evening"]);
  });
  it("autre jour : rien", () => {
    expect(toSend(due, D, { date: "2026-12-02", time: "06:20" }, new Set())).toEqual([]);
  });

  it("rappel mouvement : jamais après le début du créneau ; renvoyé si le créneau change", () => {
    const plan = computeDayPlan(planInput({ movementSlot: "apres_dejeuner" }));
    const d = dueNotifications(plan, TIMES);
    expect(toSend(d, D, at("13:00"), new Set()).map((n) => n.type)).toEqual([]);
    expect(toSend(d, D, at("12:59"), new Set()).map((n) => n.type)).toEqual(["athlete_movement"]);
    const evening = dueNotifications(computeDayPlan(planInput({ movementSlot: "apres_diner" })), TIMES);
    const sent = new Map([["athlete_movement" as const, "apres_dejeuner"]]);
    const mv = (xs: { type: string }[]) => xs.filter((n) => n.type === "athlete_movement").length;
    expect(mv(toSend(evening, D, at("19:45"), sent))).toBe(1);
    expect(mv(toSend(evening, D, at("19:45"), new Map([["athlete_movement" as const, "apres_diner"]])))).toBe(0);
  });
});

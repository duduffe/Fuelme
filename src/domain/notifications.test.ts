import { describe, expect, it } from "vitest";
import { computeDayPlan } from "./dayPlan";
import { planInput } from "./fixtures.test-utils";
import { dueNotifications, toSend } from "./notifications";

const TIMES = { morning: "06:15", evening: "18:00", conjoint: "17:30" };
const D = "2026-12-01";

describe("notifications du jour", () => {
  it("06h15, 17h30, 18h00 ; marche à 11 h les jours sans séance", () => {
    expect(dueNotifications(computeDayPlan(planInput()), TIMES).map((n) => [n.type, n.due])).toEqual([
      ["athlete_morning", "06:15"],
      ["athlete_movement", "11:00"],
      ["conjoint_evening", "17:30"],
      ["athlete_evening", "18:00"],
    ]);
  });

  it("pas de rappel de marche si elle est faite, ou quand le vélotaf suffit", () => {
    const has = (over: Parameters<typeof planInput>[0]) => dueNotifications(computeDayPlan(planInput(over)), TIMES).some((n) => n.type === "athlete_movement");
    expect(has({ movementManualStatus: "done" })).toBe(false);
    expect(has({ office: { yesterday: false, today: true, tomorrow: false } })).toBe(false);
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
});

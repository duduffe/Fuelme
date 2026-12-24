import { describe, expect, it } from "vitest";
import { dueNotifications, toSend, type DueNotification } from "./notifications";

const D = "2026-12-01"; // mardi
const SUNDAY = "2026-12-06";
const TIMES = { conjoint: "17:30", weekly: { weekday: 7, time: "14:30" } };

describe("à côté des consignes de l'Athlète", () => {
  it("la carte du conjoint tous les jours, le bilan le dimanche", () => {
    expect(dueNotifications(D, TIMES).map((n) => [n.type, n.role, n.due])).toEqual([["conjoint_evening", "conjoint", "17:30"]]);
    expect(dueNotifications(SUNDAY, TIMES).map((n) => [n.type, n.role, n.due])).toEqual([["weekly_summary", "athlete", "14:30"], ["conjoint_evening", "conjoint", "17:30"]]);
  });
});

describe("envoi et rattrapage (plafond 2 h)", () => {
  // Vacances : un mot le premier matin, un autre le dernier soir.
  const due: DueNotification[] = [{ type: "athlete_morning", role: "athlete", due: "06:15" }, { type: "conjoint_evening", role: "conjoint", due: "17:30" }, { type: "athlete_evening", role: "athlete", due: "18:00" }];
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
  it("redémarrage à 18h30 : 17h30 et 18h00 rattrapées, pas le message du matin", () => {
    expect(toSend(due, D, at("18:30"), new Set()).map((n) => n.type)).toEqual(["conjoint_evening", "athlete_evening"]);
  });
  it("autre jour : rien", () => {
    expect(toSend(due, D, { date: "2026-12-02", time: "06:20" }, new Set())).toEqual([]);
  });
});

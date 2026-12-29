import { describe, expect, it } from "vitest";
import { MEAL_SCHEDULE } from "./constants";
import { leaveSchedule, withLeaveTimes } from "./leave";
import type { Workout } from "./types";

const w = (id: string, startTime: string | null, durationMin = 30, over: Partial<Workout> = {}): Workout => ({
  id, date: "2026-12-28", startTime, title: id, discipline: "strength", durationMin, tssPlanned: null, tssActual: null, status: "planned", ...over,
});
const times = (day: Workout[], breakfast = "09:30") => withLeaveTimes(day, breakfast).map((x) => `${x.id} ${x.startTime ?? "?"}`);

describe("séances d'un jour de congés", () => {
  it("la muscu de 7 h passe à 10 h 30, une heure après le petit-déjeuner", () => {
    expect(times([w("renfo", "07:00")])).toEqual(["renfo 10:30"]);
    expect(times([w("renfo", "07:00")], "08:30")).toEqual(["renfo 09:30"]);
  });
  it("à l'heure du petit-déjeuner ou dans l'heure qui suit : elle le laisse passer (29 décembre 2026)", () => {
    expect(times([w("renfo", "09:30", 35)])).toEqual(["renfo 10:30"]);
    expect(times([w("renfo", "10:15", 35)])).toEqual(["renfo 10:30"]);
  });
  it("une heure après le petit-déjeuner, sans heure ou à midi : rien ne bouge", () => {
    expect(times([w("a", "10:30"), w("b", "12:30")])).toEqual(["a 10:30", "b 12:30"]);
    expect(times([w("c", null)])).toEqual(["c ?"]);
  });
  it("compétition, séance faite, heure ou moment choisis par l'Athlète : gardés", () => {
    expect(times([w("course", "08:00", 60, { isRace: true })])).toEqual(["course 08:00"]);
    expect(times([w("faite", "07:00", 30, { status: "completed" })])).toEqual(["faite 07:00"]);
    expect(times([w("choisie", "07:00", 30, { movedFrom: "12:30" })])).toEqual(["choisie 07:00"]);
    expect(times([w("matin", null, 30, { timingOverride: "matin" })], "11:00")).toEqual(["matin ?"]);
  });
  it("créneau pris : juste après la séance qui l'occupe ; deux séances tôt ne se chevauchent jamais", () => {
    expect(times([w("tot", "07:00", 45), w("velo", "11:00", 90)])).toEqual(["tot 12:30", "velo 11:00"]);
    expect(times([w("a", "06:00", 30), w("b", "08:00", 30)])).toEqual(["a 10:30", "b 11:00"]);
  });
  it("vélo puis course enchaînés : ils reculent ensemble", () => {
    expect(times([w("velo", "07:00", 120), w("course", "09:10", 30)])).toEqual(["velo 10:30", "course 12:40"]);
    expect(times([w("velo", "08:00", 120), w("course", "10:00", 30)])).toEqual(["velo 10:30", "course 12:30"]);
  });
  it("trop longue pour finir avant 21 h : elle garde son heure", () => {
    expect(times([w("tresLong", "06:00", 660)])).toEqual(["tresLong 06:00"]);
  });
});

describe("repas d'un jour de congés", () => {
  it("petit-déjeuner à l'heure choisie, déjeuner 3 h après au plus tôt", () => {
    expect(leaveSchedule(MEAL_SCHEDULE.remote, "09:30")).toEqual({ ...MEAL_SCHEDULE.remote, petit_dejeuner: "09:30" });
    expect(leaveSchedule(MEAL_SCHEDULE.remote, "10:30").dejeuner).toBe("13:30");
  });
});

import { describe, expect, it } from "vitest";
import { dedupe, mapIntervalsType, type SyncActivity, type SyncEvent } from "./intervals";

const ev = (p: Partial<SyncEvent> & Pick<SyncEvent, "id">): SyncEvent => ({
  date: "2026-12-01", startTime: null, title: "Séance", description: null, discipline: "ride", durationMin: 60, load: 60, ...p,
});
const act = (p: Partial<SyncActivity> & Pick<SyncActivity, "id">): SyncActivity => ({
  date: "2026-12-01", startTime: "06:05", title: "Morning Ride", description: null, discipline: "ride", durationMin: 58,
  load: 52, kcal: 600, commute: false, pairedEventId: null, ...p,
});

describe("mapIntervalsType", () => {
  it.each([
    ["Ride", "ride"], ["VirtualRide", "ride"], ["GravelRide", "ride"], ["Run", "run"], ["TrailRun", "run"],
    ["Swim", "swim"], ["OpenWaterSwim", "swim"], ["Walk", "walk"], ["Hike", "walk"], ["WeightTraining", "strength"],
    ["Yoga", "other"], [null, "other"],
  ] as const)("%s → %s", (type, d) => {
    expect(mapIntervalsType(type, "Séance")).toBe(d);
  });
  it("titre Brick / Enchaînement → brick seulement si le type n'est ni vélo ni course", () => {
    expect(mapIntervalsType("Ride", "Brick vélo")).toBe("ride");
    expect(mapIntervalsType("Run", "Enchaînement 2h + 20'")).toBe("run");
    expect(mapIntervalsType("Other", "Brick 1h + 20'")).toBe("brick");
    expect(mapIntervalsType(null, "Enchainement")).toBe("brick");
  });
});

describe("déduplication events / activities", () => {
  it("l'activité réalisée fusionne et écrase l'event du même jour et de la même discipline", () => {
    const [m, ...rest] = dedupe([ev({ id: "e1", title: "VO2 5x4", description: "5x4' Z5" })], [act({ id: "a1", description: "Bonnes jambes" })]);
    expect(rest).toHaveLength(0);
    expect(m).toEqual({
      eventId: "e1", activityId: "a1", date: "2026-12-01", startTime: "06:05", title: "VO2 5x4",
      description: "5x4' Z5\nBonnes jambes", discipline: "ride", durationMin: 58, elapsedMin: null, isRace: false, raceCategory: null, tssPlanned: 60, tssActual: 52,
      kcalActive: 600, commuteFlag: false, status: "completed",
    });
  });

  it("utilise en priorité le paired_event_id d'intervals.icu", () => {
    const out = dedupe(
      [ev({ id: "e1", startTime: "06:00" }), ev({ id: "e2", startTime: "18:00" })],
      [act({ id: "a1", startTime: "06:10", pairedEventId: "e2" })],
    );
    expect(out).toHaveLength(2);
    expect(out.find((m) => m.activityId === "a1")?.eventId).toBe("e2");
    expect(out.find((m) => m.eventId === "e1")?.status).toBe("planned");
  });

  it("deux séances de la même discipline le même jour → appariement à l'heure la plus proche", () => {
    const out = dedupe(
      [ev({ id: "matin", startTime: "06:00" }), ev({ id: "soir", startTime: "18:00" })],
      [act({ id: "a-soir", startTime: "18:20" }), act({ id: "a-matin", startTime: "06:30" })],
    );
    expect(Object.fromEntries(out.map((m) => [m.eventId, m.activityId]))).toEqual({ matin: "a-matin", soir: "a-soir" });
  });

  it("disciplines différentes, autre jour → pas de fusion", () => {
    const out = dedupe([ev({ id: "e1", discipline: "swim" }), ev({ id: "e2", date: "2026-12-02" })], [act({ id: "a1" })]);
    expect(out).toHaveLength(3);
    expect(out.filter((m) => m.status === "completed").map((m) => [m.eventId, m.activityId])).toEqual([[null, "a1"]]);
  });

  it("activité non planifiée conservée, event non réalisé reste planifié", () => {
    const out = dedupe([ev({ id: "e1", discipline: "run" })], [act({ id: "a1", discipline: "walk", title: "Marche", durationMin: 18 })]);
    expect(out.map((m) => m.status).sort()).toEqual(["completed", "planned"]);
  });

  it("une activité déjà appariée explicitement n'est pas réutilisée", () => {
    const out = dedupe([ev({ id: "e1" }), ev({ id: "e2" })], [act({ id: "a1", pairedEventId: "e1" })]);
    expect(out.find((m) => m.eventId === "e2")?.status).toBe("planned");
  });

  it("event Brick planifié réalisé en deux activités : le vélo fusionne, la course reste à part", () => {
    const out = dedupe(
      [ev({ id: "b", discipline: "brick", title: "Brick 1h + 20'", startTime: "09:00" })],
      [act({ id: "bike", startTime: "09:02" }), act({ id: "run", discipline: "run", startTime: "10:05", durationMin: 20 })],
    );
    expect(out.map((m) => [m.eventId, m.activityId, m.discipline])).toEqual([
      ["b", "bike", "ride"],
      [null, "run", "run"],
    ]);
  });

  it("event sans heure : apparié à l'activité de durée la plus proche, jamais au vélotaf", () => {
    const out = dedupe(
      [ev({ id: "ss", title: "Sweet spot 2x20", durationMin: 75 })],
      [
        act({ id: "taf", startTime: "07:15", durationMin: 22, commute: true }),
        act({ id: "taf2", startTime: "18:30", durationMin: 70, title: "Vélotaf retour" }),
        act({ id: "zwift", startTime: "12:00", durationMin: 76, title: "Zwift" }),
      ],
    );
    expect(out.find((m) => m.eventId === "ss")).toMatchObject({ activityId: "zwift", title: "Sweet spot 2x20" });
  });

  it("compétition (RACE) conservée comme telle", () => {
    expect(dedupe([ev({ id: "r", isRace: true })], [])[0]?.isRace).toBe(true);
  });

  it("déterministe quelle que soit l'ordre d'entrée", () => {
    const events = [ev({ id: "x", startTime: "06:00" }), ev({ id: "y", startTime: "06:00" })];
    const acts = [act({ id: "a", startTime: "06:00" }), act({ id: "b", startTime: "06:00" })];
    expect(dedupe(events, acts)).toEqual(dedupe([...events].reverse(), [...acts].reverse()));
  });
});

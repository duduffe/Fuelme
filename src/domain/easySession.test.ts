import { describe, expect, it } from "vitest";
import { easyOrder, easySession, easyText } from "./easySession";
import { wo } from "./fixtures.test-utils";

const day = { date: "2027-01-07" };

describe("la version facile après une mauvaise nuit", () => {
  it("HIIT et séance dure : 20 min de marche ; plus aucune charge à nourrir", () => {
    const hiit = easySession(wo({ ...day, discipline: "strength", title: "HIIT", durationMin: 20, tssPlanned: 20, startTime: "07:45" }))!;
    expect(hiit).toMatchObject({ title: "Marche", discipline: "walk", durationMin: 20, tssPlanned: null, startTime: "07:45", eased: { title: "HIIT", durationMin: 20 } });
    expect(easyText(hiit)).toBe("20 min de marche à la place de « HIIT »");
    expect(easyOrder(hiit)).toBe("À la place de « HIIT » : tu as mal récupéré cette nuit. Rien à rattraper.");
    expect(easySession(wo({ ...day, discipline: "ride", title: "VO2 5x4", durationMin: 60, tssPlanned: 70 }))).toMatchObject({ discipline: "walk", durationMin: 20 });
  });
  it("muscu et endurance : même heure, plus courtes, charge au prorata", () => {
    const muscu = easySession(wo({ ...day, discipline: "strength", title: "Musculation", durationMin: 40, tssPlanned: 24 }))!;
    expect(muscu).toMatchObject({ title: "Musculation", discipline: "strength", durationMin: 25, tssPlanned: 15 });
    expect(easyText(muscu)).toBe("« Musculation » : 25 min au lieu de 40, charges légères, moitié des séries");
    const velo = easySession(wo({ ...day, discipline: "ride", title: "Vélo", durationMin: 75, tssPlanned: 50 }))!;
    expect(velo).toMatchObject({ durationMin: 30, tssPlanned: 20 });
    expect(easyText(velo)).toBe("« Vélo » : 30 min tranquilles au lieu de 75");
  });
  it("marche, séance déjà courte, compétition, séance faite ou annulée : rien ne change", () => {
    expect(easySession(wo({ ...day, discipline: "walk", title: "Marche", durationMin: 60 }))).toBeNull();
    expect(easySession(wo({ ...day, discipline: "strength", title: "Musculation", durationMin: 20 }))).toBeNull();
    expect(easySession(wo({ ...day, discipline: "ride", title: "VO2 5x4", durationMin: 60, isRace: true }))).toBeNull();
    for (const status of ["completed", "skipped"] as const) expect(easySession(wo({ ...day, discipline: "strength", title: "HIIT", durationMin: 20, status }))).toBeNull();
  });
});

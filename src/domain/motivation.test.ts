import { describe, expect, it } from "vitest";
import {
  computeStreaks, MANTRAS, mantraThemes, milestoneLines, parseCustomMantras, pickMantra, remindersToSend, sessionReminders, streakLine,
  type StreakDay,
} from "./motivation";
import { addDays } from "./time";
import { evaluateSessions } from "./sessions";
import { wo } from "./fixtures.test-utils";

const OFFICE = { isOfficeDay: true, hasSession: true };
const HOME = { isOfficeDay: false, hasSession: false };

describe("mantras", () => {
  it("liste fournie : chaque thème est servi, textes uniques, le mantra de l'Athlète y figure", () => {
    for (const t of ["travail", "seance", "poids", "nutrition", "recuperation", "ironman"] as const)
      expect(MANTRAS.filter((m) => m.theme === t).length).toBeGreaterThanOrEqual(4);
    expect(new Set(MANTRAS.map((m) => m.text)).size).toBe(MANTRAS.length);
    expect(MANTRAS.some((m) => m.text === "Mon travail me permet de m'entraîner pour un Ironman.")).toBe(true);
  });

  it("thème « poids » : jamais de restriction alimentaire (priorité à la disponibilité énergétique)", () => {
    for (const m of MANTRAS.filter((x) => x.theme === "poids")) expect(m.text).not.toMatch(/manger moins|priv(e|é)-toi|sauter un repas|calories? en moins|régime/i);
  });

  it("déterministe : même date et même moment → même mantra ; deux jours de suite → mantras différents", () => {
    expect(pickMantra("2026-12-02", "matin", OFFICE)).toEqual(pickMantra("2026-12-02", "matin", OFFICE));
    for (let i = 0; i < 60; i++) {
      const d = addDays("2026-12-01", i);
      for (const moment of ["matin", "seance", "soir"] as const)
        expect(pickMantra(d, moment, OFFICE).text).not.toBe(pickMantra(addDays(d, 1), moment, OFFICE).text);
    }
  });

  it("le thème suit le contexte : boulot un jour de Bureau, séance / poids avant une séance, nutrition / récupération le soir", () => {
    expect(mantraThemes("matin", OFFICE)).toContain("travail");
    expect(mantraThemes("matin", HOME)).not.toContain("travail");
    expect(mantraThemes("seance", OFFICE)).toEqual(expect.arrayContaining(["seance", "poids"]));
    expect(mantraThemes("soir", OFFICE)).toEqual(["nutrition", "recuperation"]);
    const seen = new Set(Array.from({ length: 30 }, (_, i) => pickMantra(addDays("2026-12-01", i), "seance", OFFICE).theme));
    expect([...seen].sort()).toEqual(["poids", "seance", "travail"]);
  });

  it("mantras personnels : un jour sur deux le matin et avant les séances, jamais le soir", () => {
    const perso = ["Mon mantra à moi", "Un autre"];
    const picks = Array.from({ length: 8 }, (_, i) => pickMantra(addDays("2026-12-01", i), "matin", OFFICE, perso));
    expect(picks.filter((m) => m.theme === "perso")).toHaveLength(4);
    expect(new Set(picks.filter((m) => m.theme === "perso").map((m) => m.text)).size).toBe(2);
    for (let i = 0; i < 8; i++) expect(pickMantra(addDays("2026-12-01", i), "soir", OFFICE, perso).theme).not.toBe("perso");
  });

  it("saisie des mantras personnels : une ligne = un mantra, sans doublon ni ligne vide, bornée", () => {
    expect(parseCustomMantras("  Je   fonce \n\nJe fonce\nab\nMon boulot paie mon dossard\r\n")).toEqual(["Je fonce", "Mon boulot paie mon dossard"]);
    expect(parseCustomMantras(Array.from({ length: 60 }, (_, i) => `mantra ${i}`).join("\n"))).toHaveLength(40);
    expect(parseCustomMantras("x".repeat(500))[0]).toHaveLength(200);
  });
});

const TODAY = "2026-12-10";
const day = (offset: number, p: Partial<StreakDay> = {}): StreakDay => ({
  date: addDays(TODAY, offset), mealsOnPlan: 4, sessionsPlanned: 1, sessionsDone: 1, movementDone: true, ...p,
});
const get = (days: StreakDay[], id: string) => computeStreaks(days, TODAY).find((s) => s.id === id)!;

describe("séries de réussites", () => {
  it("compte les jours consécutifs ; un jour passé raté remet à zéro", () => {
    const days = [day(-4, { mealsOnPlan: 2 }), day(-3), day(-2), day(-1), day(0)];
    expect(get(days, "prises")).toMatchObject({ current: 4, best: 4, todayDone: true, unit: "jour" });
    expect(get([day(-3), day(-2), day(-1, { mealsOnPlan: 3 }), day(0)], "prises")).toMatchObject({ current: 1, best: 2 });
  });

  it("aujourd'hui ne casse jamais la série tant que la journée n'est pas finie", () => {
    const s = get([day(-2), day(-1), day(0, { mealsOnPlan: 1, movementDone: false, sessionsDone: 0 })], "prises");
    expect(s).toMatchObject({ current: 2, todayDone: false, milestone: null });
    expect(get([day(-2), day(-1), day(0, { movementDone: false })], "mouvement")).toMatchObject({ current: 2, todayDone: false });
  });

  it("séances : comptées en séances, jour sans séance neutre, séance manquée ou zappée → zéro", () => {
    const days = [day(-4, { sessionsPlanned: 2, sessionsDone: 2 }), day(-3, { sessionsPlanned: 0, sessionsDone: 0 }), day(-2), day(-1), day(0, { sessionsPlanned: 2, sessionsDone: 1 })];
    expect(get(days, "seances")).toMatchObject({ current: 5, unit: "séance", todayDone: false, milestone: 5 });
    expect(get([day(-2), day(-1, { sessionsPlanned: 2, sessionsDone: 1 }), day(0)], "seances")).toMatchObject({ current: 1, best: 1 });
    expect(get([day(-1), day(0, { sessionsPlanned: 0, sessionsDone: 0 })], "seances")).toMatchObject({ current: 1, todayDone: false });
  });

  it("paliers : signalés le jour où ils sont atteints, pas le lendemain", () => {
    const three = [day(-2), day(-1), day(0)];
    expect(get(three, "prises").milestone).toBe(3);
    expect(milestoneLines(computeStreaks(three, TODAY))).toContain("4 prises à 40 g : 3 jours d'affilée !");
    expect(get([day(-3), day(-2), day(-1), day(0, { mealsOnPlan: 0 })], "prises").milestone).toBeNull();
    expect(get([day(-3), day(-2), day(-1), day(0)], "prises").milestone).toBeNull();
  });

  it("ligne de résumé : seulement les séries d'au moins 2", () => {
    expect(streakLine(computeStreaks([day(-1), day(0)], TODAY))).toBe("4 prises à 40 g : 2 jours · Séances faites : 2 séances · Mouvement du jour : 2 jours");
    expect(streakLine(computeStreaks([day(0, { mealsOnPlan: 0, sessionsDone: 0, movementDone: false })], TODAY))).toBeNull();
  });
});

describe("rappels de séance", () => {
  const sessions = evaluateSessions([
    wo({ id: "a", title: "Natation seuils", discipline: "swim", startTime: "18:00", durationMin: 60 }),
    wo({ id: "b", title: "Renforcement", discipline: "strength", startTime: "06:30", durationMin: 45, status: "completed" }),
    wo({ id: "c", title: "Footing", discipline: "run", startTime: null, durationMin: 40, timingOverride: "midi" }),
    wo({ id: "d", title: "Sortie zappée", discipline: "ride", startTime: "20:00", durationMin: 60, status: "skipped" }),
  ], false);

  it("une heure avant chaque séance encore à faire ; rien pour les séances réalisées ou zappées ; 0 = désactivé", () => {
    const r = sessionReminders({ sessions }, 60);
    expect(r.map((x) => x.title)).toEqual(expect.arrayContaining(["Natation seuils", "Footing"]));
    expect(r).toHaveLength(2);
    expect(r.find((x) => x.title === "Natation seuils")).toMatchObject({ due: "17:00", start: "18:00", timed: true });
    expect(r.find((x) => x.title === "Footing")!.timed).toBe(false);
    expect(sessionReminders({ sessions }, 0)).toEqual([]);
  });

  it("envoi : à partir de l'heure du rappel, jamais après le début, une seule fois", () => {
    const r = sessionReminders({ sessions }, 60).filter((x) => x.title === "Natation seuils");
    const at = (time: string) => remindersToSend(r, TODAY, { date: TODAY, time }, new Set()).length;
    expect([at("16:59"), at("17:00"), at("17:45"), at("18:00")]).toEqual([0, 1, 1, 0]);
    expect(remindersToSend(r, TODAY, { date: TODAY, time: "17:10" }, new Set([r[0]!.workoutId]))).toEqual([]);
    expect(remindersToSend(r, TODAY, { date: addDays(TODAY, 1), time: "17:10" }, new Set())).toEqual([]);
  });
});

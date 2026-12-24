import { describe, expect, it } from "vitest";
import { wo } from "./fixtures.test-utils";
import { categorize, effectiveStart, estimateTss, hasIntensity, isCommute, sessionTss } from "./sessions";

describe("détection d'intensité (regex)", () => {
  it.each([
    ["Fractionné VO2max 6x3'", true],
    ["vo2 max 5x4", true],
    ["Séance SEUIL 3x10", true],
    ["VMA courte 10x30/30", true],
    ["PMA 5x5", true],
    ["Tempo 20'", true],
    ["Sweet spot 2x20", true],
    ["Sweetspot 3x15", true],
    ["Bloc Z4", true],
    ["z5 sprints", true],
    ["Endurance fondamentale Z2", false],
    ["Sortie temporaire", false],
    ["Z45 n'est pas une zone", false],
    ["Sweet-Spot 3x12", true],
    ["Seuils 3x10", true],
    ["Endurance sans Z4", false],
    ["Footing, pas de VMA", false],
  ])("%s → %s", (title, expected) => {
    expect(hasIntensity({ title, description: null })).toBe(expected);
  });

  it("lit aussi la description", () => {
    expect(hasIntensity({ title: "Vélo", description: "3x10' au seuil" })).toBe(true);
  });
});

describe("vélotaf", () => {
  it("détecte le flag commute de l'API", () => {
    expect(isCommute(wo({ discipline: "ride", durationMin: 60, commuteFlag: true }), false)).toBe(true);
  });
  it("détecte le titre « Vélotaf »", () => {
    expect(isCommute(wo({ discipline: "ride", durationMin: 25, title: "Vélotaf retour" }), false)).toBe(true);
  });
  it("détecte un vélo court au créneau habituel un jour de Bureau", () => {
    expect(isCommute(wo({ discipline: "ride", durationMin: 20, startTime: "07:20" }), true)).toBe(true);
    expect(isCommute(wo({ discipline: "ride", durationMin: 25, startTime: "18:40" }), true)).toBe(true);
  });
  it("un Home-Trainer intense au créneau du vélotaf n'est pas un vélotaf", () => {
    expect(isCommute(wo({ discipline: "ride", durationMin: 30, startTime: "06:20", title: "HT VO2 30/30" }), true)).toBe(false);
  });
  it("ne prend pas un vélo court en télétravail ni hors créneau", () => {
    expect(isCommute(wo({ discipline: "ride", durationMin: 20, startTime: "07:20" }), false)).toBe(false);
    expect(isCommute(wo({ discipline: "ride", durationMin: 20, startTime: "12:30" }), true)).toBe(false);
    expect(isCommute(wo({ discipline: "ride", durationMin: 50, startTime: "07:15" }), true)).toBe(false);
  });
  it("hors jour de Bureau (Déplacement…) : un trajet réalisé sans séance planifiée reste un vélotaf, pas une séance", () => {
    const trip = wo({ discipline: "ride", durationMin: 22, startTime: "07:25", title: "Villefranche-sur-Saône Cyclisme", status: "completed", unplanned: true });
    expect(isCommute(trip, false)).toBe(true);
    expect(categorize(trip, false)).toBe("commute");
    // Sortie courte planifiée puis réalisée un jour de télétravail : c'est une séance.
    expect(categorize(wo({ discipline: "ride", durationMin: 30, startTime: "18:00", title: "Récup vélo", status: "completed" }), false)).toBe("cardio");
    // Sortie non planifiée hors créneau ou longue : une séance.
    expect(categorize({ ...trip, startTime: "11:00" }, false)).toBe("cardio");
    expect(categorize({ ...trip, durationMin: 60 }, false)).toBe("cardio");
  });
  it("ne concerne que le vélo", () => {
    expect(isCommute(wo({ discipline: "run", durationMin: 20, startTime: "07:15", title: "commute" }), true)).toBe(false);
  });
});

describe("catégorisation", () => {
  it("musculation, mouvement, zappée, cardio", () => {
    expect(categorize(wo({ discipline: "strength", durationMin: 60 }), false)).toBe("strength");
    expect(categorize(wo({ discipline: "walk", durationMin: 20 }), false)).toBe("movement");
    expect(categorize(wo({ discipline: "run", durationMin: 20 }), false)).toBe("movement");
    expect(categorize(wo({ discipline: "run", durationMin: 20, title: "VMA 10x30/30" }), false)).toBe("cardio");
    expect(categorize(wo({ discipline: "run", durationMin: 45 }), false)).toBe("cardio");
    expect(categorize(wo({ discipline: "walk", durationMin: 90 }), false)).toBe("cardio");
    expect(categorize(wo({ discipline: "swim", durationMin: 45, status: "skipped" }), false)).toBe("skipped");
  });
});

describe("TSS", () => {
  it("estime 50 TSS/h en endurance et 65 TSS/h avec intensité", () => {
    expect(estimateTss(wo({ discipline: "swim", durationMin: 60 }))).toBe(50);
    expect(estimateTss(wo({ discipline: "swim", durationMin: 90 }))).toBe(75);
    expect(estimateTss(wo({ discipline: "swim", durationMin: 60, title: "Seuil 10x100" }))).toBe(65);
  });
  it("marche : 25 TSS/h ; une randonnée reste à 50", () => {
    expect(estimateTss(wo({ discipline: "walk", durationMin: 60, title: "Marche" }))).toBe(25);
    expect(estimateTss(wo({ discipline: "walk", durationMin: 60, title: "Randonnée" }))).toBe(50);
  });
  it("vélo annoncé facile : 40 TSS/h ; sans indication 50, avec intensité 65", () => {
    for (const title of ["Home trainer facile", "HT récup", "Vélo Z2", "Endurance Z1-Z2"])
      expect(estimateTss(wo({ discipline: "ride", durationMin: 60, title }))).toBe(40);
    expect(estimateTss(wo({ discipline: "ride", durationMin: 60, title: "Home trainer" }))).toBe(50);
    expect(estimateTss(wo({ discipline: "ride", durationMin: 60, title: "Z2 puis 3x10 seuil" }))).toBe(65);
    // Un TSS connu l'emporte toujours.
    expect(sessionTss(wo({ discipline: "ride", durationMin: 60, title: "HT facile", tssPlanned: 55 })).tss).toBe(55);
  });
  it("utilise le TSS prévu, puis le réel une fois réalisée", () => {
    expect(sessionTss(wo({ discipline: "ride", durationMin: 60, tssPlanned: 55 }))).toEqual({ tss: 55, estimated: false });
    expect(
      sessionTss(wo({ discipline: "ride", durationMin: 60, tssPlanned: 55, tssActual: 48, status: "completed" })),
    ).toEqual({ tss: 48, estimated: false });
  });
  it("TSS à 0 sur une séance non vide = non renseigné → estimé", () => {
    expect(sessionTss(wo({ discipline: "ride", durationMin: 90, tssPlanned: 0 }))).toEqual({ tss: 75, estimated: true });
  });
  it("signale un TSS estimé quand il manque", () => {
    expect(sessionTss(wo({ discipline: "swim", durationMin: 60 }))).toEqual({ tss: 50, estimated: true });
  });
});

describe("heure effective", () => {
  it("séance sans heure = 10h30 par défaut (jamais 6h00), basculable en matin / midi / soir", () => {
    expect(effectiveStart({ startTime: null })).toBe("10:30");
    expect(effectiveStart({ startTime: null, timingOverride: null })).toBe("10:30");
    expect(effectiveStart({ startTime: null, timingOverride: "matin" })).toBe("06:00");
    expect(effectiveStart({ startTime: null, timingOverride: "soir" })).toBe("18:00");
    expect(effectiveStart({ startTime: null, timingOverride: "midi" })).toBe("12:15");
    expect(effectiveStart({ startTime: "12:15", timingOverride: "soir" })).toBe("12:15");
  });
});

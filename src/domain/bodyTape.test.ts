import { describe, expect, it } from "vitest";
import { tapeReminder } from "./bodyTape";
import type { BodyMeasure } from "./bodyTrend";
import { DEFAULT_SEASON } from "./season";
import { addDays } from "./time";

const waist = (date: string, extra: Partial<BodyMeasure> = {}): BodyMeasure => ({ date, weightKg: null, waistCm: 90, hipsCm: null, ...extra });
const S = DEFAULT_SEASON;

describe("rappel des mensurations", () => {
  it("dates : 26 décembre, puis toutes les 2 semaines depuis le lancement (4 et 18 janvier, 1er février)", () => {
    expect(tapeReminder([], S, "2026-12-24")).toEqual({ due: false, slot: null, next: "2026-12-26" });
    const due = Array.from({ length: 40 }, (_, i) => addDays("2026-12-24", i)).filter((d) => tapeReminder([], S, d).slot === d);
    expect(due).toEqual(["2026-12-26", "2027-01-04", "2027-01-18", "2027-02-01"]);
  });
  it("tient jusqu'à la mesure du tour de taille, puis annonce la prochaine", () => {
    expect(tapeReminder([waist("2026-12-26")], S, "2026-12-28")).toEqual({ due: false, slot: "2026-12-26", next: "2027-01-04" });
    expect(tapeReminder([waist("2026-12-26")], S, "2027-01-07")).toMatchObject({ due: true, slot: "2027-01-04" });
    expect(tapeReminder([waist("2027-01-18", { waistCm: null, armCm: 31 })], S, "2027-01-18").due).toBe(true);
  });
  it("mesure un peu en avance : compte pour la date prévue ; en rétention d'eau : à refaire", () => {
    expect(tapeReminder([waist("2027-01-16")], S, "2027-01-16")).toEqual({ due: false, slot: "2027-01-04", next: "2027-02-01" });
    expect(tapeReminder([waist("2027-01-16")], S, "2027-01-18").due).toBe(false);
    expect(tapeReminder([waist("2027-01-18", { retention: true })], S, "2027-01-19").due).toBe(true);
  });
  it("rien pendant la course et la récupération : après le 10 mai, reprise le 7 juin", () => {
    expect(tapeReminder([waist("2027-05-10")], S, "2027-05-25")).toEqual({ due: false, slot: "2027-05-10", next: "2027-06-07" });
  });
  it("plan de saison désactivé : 14 jours après la dernière mesure", () => {
    const off = { ...S, enabled: false };
    expect(tapeReminder([], off, "2026-12-24")).toMatchObject({ due: true });
    expect(tapeReminder([waist("2026-12-10")], off, "2026-12-23")).toEqual({ due: false, slot: "2026-12-10", next: "2026-12-24" });
    expect(tapeReminder([waist("2026-12-10")], off, "2026-12-24")).toEqual({ due: true, slot: "2026-12-24", next: null });
  });
});

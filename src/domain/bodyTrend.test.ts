import { describe, expect, it } from "vitest";
import { bodyTrendLines, waistTrend, weightTrend, type BodyMeasure } from "./bodyTrend";
import { addDays } from "./time";

const m = (date: string, weightKg: number | null, waistCm: number | null = null): BodyMeasure => ({ date, weightKg, waistCm, hipsCm: null });

describe("suivi du poids (moyenne sur 7 jours) et du tour de taille", () => {
  it("poids : moyenne des 7 derniers jours comparée aux 7 précédents, en % par semaine", () => {
    const days = Array.from({ length: 14 }, (_, i) => m(addDays("2026-12-01", i), i < 7 ? 80 : 79.4));
    expect(weightTrend(days, "2026-12-14")).toEqual({ averageKg: 79.4, previousKg: 80, pctPerWeek: -0.8 });
  });
  it("moins de 3 pesées dans la semaine : pas de tendance ; pas de semaine précédente : moyenne seule", () => {
    expect(weightTrend([m("2026-12-13", 80), m("2026-12-14", 79)], "2026-12-14")).toBeNull();
    expect(weightTrend([m("2026-12-12", 80), m("2026-12-13", 80), m("2026-12-14", 79)], "2026-12-14")).toEqual({ averageKg: 79.7, previousKg: null, pctPerWeek: null });
  });
  it("tour de taille : écart avec la mesure d'environ 4 semaines plus tôt", () => {
    const w = [m("2026-11-16", null, 92), m("2026-11-23", null, 91.5), m("2026-12-14", null, 90.5)];
    expect(waistTrend(w, "2026-12-14")).toEqual({ lastCm: 90.5, lastDate: "2026-12-14", deltaCm: -1, sinceStartCm: -1.5 });
    expect(waistTrend([m("2026-12-14", null, 90)], "2026-12-15")).toMatchObject({ deltaCm: null, sinceStartCm: null });
  });
  it("lignes affichées : tendances seulement, jamais de cible", () => {
    const days = Array.from({ length: 14 }, (_, i) => m(addDays("2026-12-01", i), i < 7 ? 80 : 79.4, i === 13 ? 90.5 : null));
    const lines = bodyTrendLines([...days, m("2026-11-10", null, 92)], "2026-12-14", false);
    expect(lines).toEqual(["Poids moyen sur 7 jours : 79,4 kg (−0,8 % en une semaine)", "Tour de taille : 90,5 cm, −1,5 cm en 4 semaines environ"]);
    expect(bodyTrendLines([], "2026-12-14", true)).toEqual(["À mesurer le matin : taille, hanches, cuisse et bras"]);
    expect(bodyTrendLines([{ ...m("2026-12-14", null, 90), hipsCm: 104, thighCm: 60.5, armCm: 31 }], "2026-12-14", false)).toEqual(["Tour de taille : 90 cm", "Tour de hanches : 104 cm", "Tour de cuisse : 60,5 cm", "Tour de bras : 31 cm"]);
  });
});

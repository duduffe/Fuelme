import { describe, expect, it } from "vitest";
import { bodyTrendLines, lossPctPerWeek, waistTrend, weightTrend, type BodyMeasure } from "./bodyTrend";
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
  it("rythme de la perte : jugé à 3 semaines d'écart, 2 au début, avec 2 pesées par semaine", () => {
    const weeks = (kg: readonly number[]) => kg.flatMap((w, k) => [0, 2, 4].map((d) => m(addDays("2027-01-18", 7 * k + d), w)));
    const four = weeks([80, 79.8, 79.6, 78.8]);
    // Une semaine à −1 % (l'eau) sur trois semaines à −0,5 % : pas de quoi s'arrêter.
    expect(lossPctPerWeek(four, "2027-02-14")).toBe(-0.5);
    expect(weightTrend(four, "2027-02-14")!.pctPerWeek).toBe(-1);
    expect(lossPctPerWeek(four, "2027-02-07")).toBe(-0.25);
    expect(lossPctPerWeek(four, "2027-01-31")).toBeNull();
    // Rien avant la date donnée : la première semaine ne sert plus, et deux semaines suffisent.
    expect(lossPctPerWeek(four, "2027-02-14", "2027-01-19")).toBe(-0.63);
    expect(lossPctPerWeek(four, "2027-02-14", "2027-02-01")).toBeNull();
    // Pesées en rétention d'eau écartées : la semaine d'il y a 3 semaines laisse la place à celle d'avant.
    const five = [m("2027-01-11", 80.4), m("2027-01-13", 80.4), ...four.map((x) => (x.date < "2027-01-25" ? { ...x, retention: true } : x))];
    expect(lossPctPerWeek(five, "2027-02-14")).toBe(-0.5);
    expect(lossPctPerWeek(four.slice(0, 10), "2027-02-14")).toBeNull();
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

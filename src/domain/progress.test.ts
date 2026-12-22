import { describe, expect, it } from "vitest";
import type { BodyMeasure } from "./bodyTrend";
import type { Progress } from "./checkpoint";
import { nextGarmentCheck, pace, victories, weightSeries } from "./progress";

const m = (date: string, p: Partial<BodyMeasure>): BodyMeasure => ({ date, weightKg: null, waistCm: null, retention: false, ...p }) as BodyMeasure;
const progress = (p: Partial<Progress>) => ({ status: "inconnu", weightPctPerWeek: null, ...p }) as Progress;

describe("courbe du poids", () => {
  it("moyenne sur 7 jours dès 3 pesées, sans les jours de rétention d'eau", () => {
    const s = weightSeries(
      [m("2026-12-01", { weightKg: 70 }), m("2026-12-02", { weightKg: 71 }), m("2026-12-03", { weightKg: 75, retention: true }), m("2026-12-04", { weightKg: 69 })],
      "2026-12-02", "2026-12-08",
    );
    expect(s).toHaveLength(7);
    expect(s.map((x) => x.weightKg)).toEqual([71, null, 69, null, null, null, null]);
    expect(s[1]!.averageKg).toBeNull();
    expect(s[2]!.averageKg).toBe(70);
    expect(s.at(-1)!.averageKg).toBeNull(); // la pesée du 1er est sortie de la fenêtre
  });
});

describe("rythme", () => {
  it("jamais de jugement en entretien ; trop rapide signalé même quand la perte est régulière", () => {
    expect(pace(progress({ status: "perte", weightPctPerWeek: -0.8 }), "entretien").label).toBe("Entretien");
    expect(pace(progress({ status: "perte", weightPctPerWeek: -0.8 }), "affiner")).toMatchObject({ label: "Trop rapide", tone: "warn" });
    expect(pace(progress({ status: "perte", weightPctPerWeek: -0.4 }), "affiner")).toMatchObject({ label: "Dans le rythme", tone: "ok" });
    expect(pace(progress({ status: "stagnation", weightPctPerWeek: -0.1 }), "affiner").label).toBe("Plus lent que prévu");
  });
});

describe("vêtement repère", () => {
  it("un essai toutes les 4 semaines", () => {
    expect(nextGarmentCheck([], "2026-12-22")).toEqual({ due: true, on: "2026-12-22" });
    expect(nextGarmentCheck([{ date: "2026-12-01", fit: "ne_ferme_pas" }], "2026-12-22")).toEqual({ due: false, on: "2026-12-29" });
    expect(nextGarmentCheck([{ date: "2026-12-01", fit: "ne_ferme_pas" }], "2026-12-29").due).toBe(true);
  });
});

describe("victoires hors balance", () => {
  const none = { measures: [], streaks: [], garment: { label: "Pantalon en 42", checks: [] } };

  it("tour de taille tous les 2 cm, une seule fois par palier, hors rétention", () => {
    const measures = [m("2026-10-01", { waistCm: 92 }), m("2026-10-15", { waistCm: 89.9 }), m("2026-10-22", { waistCm: 91 }), m("2026-10-29", { waistCm: 90 }), m("2026-11-05", { waistCm: 87, retention: true }), m("2026-11-20", { waistCm: 88 })];
    expect(victories({ ...none, measures }).map((v) => [v.date, v.text])).toEqual([["2026-11-20", "Tour de taille : −4 cm"], ["2026-10-15", "Tour de taille : −2 cm"]]);
  });

  it("série et vêtement : datés du jour où ils sont acquis, plus récents d'abord ; jamais de poids", () => {
    const v = victories({
      measures: [m("2026-10-01", { weightKg: 80 }), m("2026-12-01", { weightKg: 70 })], streaks: [{ date: "2026-12-07", at: 7 }],
      garment: { label: "Pantalon en 42", checks: [{ date: "2026-11-01", fit: "ne_ferme_pas" }, { date: "2026-12-06", fit: "ferme_serre" }] },
    });
    expect(v.map((x) => x.text)).toEqual(["Série repas : 7 jours", "Pantalon en 42 : il ferme !"]);
  });
});

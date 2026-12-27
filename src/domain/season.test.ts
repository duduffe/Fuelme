import { describe, expect, it } from "vitest";
import { goalPhase, nextMaintenanceWeek } from "./goal";
import { coveredFreeMeals, DEFAULT_SEASON, launchDay, launchReview, launchReviewLines, nextSeasonMaintenance, seasonGoal, seasonPhaseOn, seasonPhases, steadyFrom, validateSeason, waterLossOn } from "./season";
import { addDays } from "./time";

const S = DEFAULT_SEASON;

describe("plan de saison", () => {
  it("étapes qui se suivent sans trou, de la mise en route à la reprise", () => {
    const p = seasonPhases(S);
    expect(p.map((x) => [x.id, x.from, x.to])).toEqual([
      ["demarrage", "2026-12-26", "2027-01-03"],
      ["lancement", "2027-01-04", "2027-01-17"],
      ["perte", "2027-01-18", "2027-01-31"],
      ["perte", "2027-02-01", "2027-03-28"],
      ["prepa", "2027-03-29", "2027-05-09"],
      ["affutage", "2027-05-10", "2027-05-21"],
      ["course", "2027-05-22", "2027-05-23"],
      ["recuperation", "2027-05-24", "2027-06-06"],
      ["reprise", "2027-06-07", null],
    ]);
    for (let i = 1; i < p.length; i++) expect(p[i]!.from).toBe(addDays(p[i - 1]!.to!, 1));
  });
  it("point des 4 semaines et semaines d'entretien comptés depuis le lancement, puis la reprise", () => {
    const goal = { mode: "affiner" as const, since: "2026-12-14" };
    const since = (date: string) => seasonGoal(S, goal, date).since;
    expect([since("2026-12-24"), since("2027-03-28"), since("2027-03-29"), since("2027-09-01")]).toEqual(["2027-01-04", "2027-01-04", "2027-06-07", "2027-06-07"]);
    expect(nextMaintenanceWeek(since("2026-12-24"), "2026-12-24")).toBe("2027-02-22");
    expect(nextMaintenanceWeek(since("2027-03-01"), "2027-03-01")).toBe("2027-04-19");
    // Après celle du 22 février, plus de déficit dès le 29 mars : la suivante est celle de la reprise.
    expect(["2026-12-24", "2027-02-28", "2027-03-01", "2027-03-28", "2027-04-19"].map((d) => nextSeasonMaintenance(S, goal, d))).toEqual(["2027-02-22", "2027-02-22", "2027-07-26", "2027-07-26", "2027-07-26"]);
    expect(nextMaintenanceWeek(since("2027-05-01"), "2027-05-01")).toBe("2027-07-26");
    const paused = (date: string) => goalPhase({ setting: seasonGoal(S, goal, date), date }).reasons;
    expect(paused("2027-02-01")).toEqual([]);
    expect(paused("2027-02-22")).toEqual(["semaine_entretien"]);
    // Lancement en milieu de semaine : le lundi de cette semaine-là. Phase relancée plus tard, ou plan désactivé : inchangé.
    expect(seasonGoal({ ...S, launch: "2027-01-06" }, goal, "2027-01-10").since).toBe("2027-01-04");
    expect(seasonGoal(S, { ...goal, since: "2027-02-08" }, "2027-03-01").since).toBe("2027-02-08");
    expect(seasonGoal({ ...S, enabled: false }, goal, "2027-03-01")).toBe(goal);
  });
  it("hors du plan, ou désactivé : rien", () => {
    expect(seasonPhaseOn(S, "2026-12-25")).toBeNull();
    expect(seasonPhaseOn({ ...S, enabled: false }, "2027-01-05")).toBeNull();
    expect(launchDay(S, "2027-01-17")).toBe(14);
    expect(launchDay(S, "2027-01-18")).toBeNull();
  });
  it("dates incohérentes refusées", () => {
    expect(validateSeason(S)).toBeNull();
    expect(validateSeason({ ...S, start: "2027-01-05" })).toContain("lancement");
    expect(validateSeason({ ...S, lossUntil: "2027-01-20" })).toContain("4 semaines");
    expect(validateSeason({ ...S, lossUntil: "2027-05-10" })).toContain("13 jours");
  });
  it("lancement : la baisse d'eau ne met pas le déficit en pause, les autres protections si", () => {
    const input = { setting: { mode: "affiner" as const, since: "2026-12-14" }, date: "2027-01-12", lossPctPerWeek: -1.2, waterLoss: waterLossOn(S, "2027-01-12") };
    expect(goalPhase(input).reasons).toEqual([]);
    expect(goalPhase({ ...input, eaStatus: "basse", feelingPause: true }).reasons).toEqual(["energie_basse", "faim_energie"]);
    expect(waterLossOn(S, "2027-01-25")).toBe(false);
  });
});

describe("premier jour où la balance montre la perte elle-même", () => {
  it("après les 14 jours du lancement, puis à la reprise qui suit la course", () => {
    expect(steadyFrom(S, "2026-12-30")).toBeNull();
    expect(steadyFrom(S, "2027-02-10")).toBe("2027-01-18");
    expect(steadyFrom(S, "2027-06-06")).toBe("2027-01-18");
    expect(steadyFrom(S, "2027-06-07")).toBe("2027-06-07");
    expect(steadyFrom({ ...S, enabled: false }, "2027-02-10")).toBeNull();
  });
});

describe("repas libres", () => {
  const m = (date: string, order: number, copieux = false) => ({ date, order, copieux });
  it("dans l'ordre des repas, un copieux au plus, dans la limite de la semaine", () => {
    const list = [m("2027-01-20", 3), m("2027-01-18", 3, true), m("2027-01-19", 1, true), m("2027-01-21", 1)];
    expect(coveredFreeMeals(list, 2)).toEqual([list[1], list[0]]);
    expect(coveredFreeMeals(list, 0)).toEqual([]);
  });
});

describe("bilan du lancement", () => {
  it("poids seulement avec 6 pesées, tour de taille avec 2 mesures", () => {
    const days = [{ complete: true, active: true }, { complete: false, active: true }];
    expect(launchReviewLines(launchReview({ days, weightsKg: [82, 81], waistsCm: [90] }))).toEqual(["Journées à 4 prises : 1 sur 2", "Jours où tu as bougé : 2 sur 2"]);
    expect(launchReviewLines(launchReview({ days, weightsKg: [80, 80, 80, 80.5, 80.5, 80.5], waistsCm: [90, 88.5] })).slice(2)).toEqual(["Poids moyen : +0,5 kg", "Tour de taille : −1,5 cm"]);
  });
});

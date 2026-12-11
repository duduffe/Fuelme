import { describe, expect, it } from "vitest";
import { computeDayPlan } from "./dayPlan";
import { daySummary, dayTimeline, officeBag } from "./daySummary";
import { planInput, wo } from "./fixtures.test-utils";

const day = (date: string, office: boolean, today: Parameters<typeof wo>[0][], tomorrow: Parameters<typeof wo>[0][] = []) =>
  computeDayPlan(planInput({
    date, now: { date, time: "05:00" }, office: { yesterday: false, today: office, tomorrow: false },
    workouts: { yesterday: [], today: today.map((w) => wo({ ...w, date })), tomorrow: tomorrow.map((w) => wo({ ...w, date: "2099-01-01" })) },
  }));

describe("résumé de la journée", () => {
  it("samedi, séance sans heure : heure, supposition signalée, repas et shaker comptés", () => {
    const s = daySummary(day("2026-12-12", false, [{ discipline: "ride", durationMin: 60, tssPlanned: 60, title: "Standing and Climbing [3]" }]));
    expect(s[0]).toBe("Séance à 10 h 30 : « Standing and Climbing [3] » (1 h) · horaire supposé");
    expect(s).toContain("À manger : 3 repas et 1 collation, plus 1 shaker après la séance");
    expect(s.join(" ")).not.toMatch(/hydrat|électrolyte/i);
  });
  it("jour sans séance : dit qu'il n'y en a pas, 3 repas et 1 collation", () => {
    expect(daySummary(day("2026-12-12", false, []))).toEqual(["Pas de séance aujourd'hui", "À manger : 3 repas et 1 collation"]);
  });
  it("sortie longue : glucides à prendre pendant ; ce qu'il faut sortir ce soir", () => {
    const s = daySummary(day("2026-12-13", false, [{ discipline: "ride", durationMin: 180, tssPlanned: 150, startTime: "09:00", title: "Sortie longue" }]), { thawTonight: ["Sortir le chili du congélateur"] });
    expect(s[0]).toBe("Séance à 09 h 00 : « Sortie longue » (3 h)");
    expect(s.some((l) => /^Pendant « Sortie longue » : \d+–\d+ g de glucides$/.test(l))).toBe(true);
    expect(s.at(-1)).toBe("Sortir le chili du congélateur");
  });
  it("veille d'une séance intense matinale : le dîner renforcé est annoncé", () => {
    const s = daySummary(day("2026-12-12", false, [], [{ discipline: "ride", durationMin: 60, startTime: "07:00", title: "VO2 5x4" }]));
    expect(s.some((l) => l.startsWith("Ce soir : dîner de Jour"))).toBe(true);
  });
  it("séance zappée : ne compte plus", () => {
    expect(daySummary(day("2026-12-12", false, [{ discipline: "ride", durationMin: 60, status: "skipped" }]))[0]).toBe("Pas de séance aujourd'hui");
  });
});

describe("chronologie du jour", () => {
  it("la séance est rangée à son heure, entre les prises ; à heure égale la prise passe avant", () => {
    const p = day("2026-12-12", false, [{ discipline: "ride", durationMin: 60, tssPlanned: 60 }]);
    const t = dayTimeline(p).map((x) => (x.session ? `${x.time} SÉANCE` : `${x.time} ${p.intakes[x.k]!.kind}`));
    expect(t).toEqual(["09:30 petit_dejeuner", "10:30 SÉANCE", "11:45 shaker", "12:30 dejeuner", "16:30 collation", "19:30 diner"]);
    const evening = day("2026-12-15", false, [{ discipline: "run", durationMin: 50, tssPlanned: 45, startTime: "18:00" }]);
    const order = dayTimeline(evening).map((x) => (x.session ? "SÉANCE" : evening.intakes[x.k]!.kind));
    expect(order.indexOf("SÉANCE")).toBeGreaterThan(order.indexOf("collation"));
    expect(order.indexOf("SÉANCE")).toBeLessThan(order.indexOf("diner"));
    // Toutes les prises et toutes les séances y sont, une fois.
    expect(dayTimeline(evening).length).toBe(evening.intakes.length + evening.sessions.length);
  });
});

describe("dans mon sac (Bureau)", () => {
  const recipes = {
    petit_dejeuner: { title: "Overnight oats" },
    dejeuner: { title: "Chili de dinde", lego: { starch_options: ["riz_basmati" as const] } },
    collation: { title: "Skyr et compote" },
  };
  it("hors Bureau : rien", () => {
    expect(officeBag(day("2026-12-12", false, []), recipes)).toEqual([]);
  });
  it("Bureau sans séance : repas à emporter et électrolytes, toujours ; pas de rappel d'eau", () => {
    const bag = officeBag(day("2026-12-16", true, []), recipes);
    expect(bag).toContain("Petit-déjeuner : Overnight oats");
    expect(bag.some((l) => /^Boîte du déjeuner : Chili de dinde \+ \d+ g de riz basmati \(poids cuit\)$/.test(l))).toBe(true);
    expect(bag).toContain("Collation : Skyr et compote");
    expect(bag.at(-1)).toBe("Électrolytes");
    expect(bag.join(" ")).not.toMatch(/gourde|eau\b/i);
  });
  it("Bureau avec séance : glucides de la séance et shaker d'après séance dans le sac", () => {
    const bag = officeBag(day("2026-12-15", true, [{ discipline: "ride", durationMin: 120, tssPlanned: 110, title: "Home-Trainer" }]), recipes);
    expect(bag.some((l) => /^Pour « Home-Trainer » : \d+–\d+ g de glucides/.test(l))).toBe(true);
    // Séance du soir loin d'un repas : le shaker d'après séance part dans le sac.
    const evening = officeBag(day("2026-12-15", true, [{ discipline: "run", durationMin: 50, tssPlanned: 45, startTime: "18:00" }]), recipes);
    expect(evening.some((l) => l.startsWith("Shaker vide + "))).toBe(true);
  });
  it("plat complet : pas de féculent à peser ; aucun plat : c'est dit", () => {
    expect(officeBag(day("2026-12-16", true, []), { dejeuner: { title: "Salade de lentilles", starch_included: true } })).toContain("Boîte du déjeuner : Salade de lentilles (plat complet)");
    expect(officeBag(day("2026-12-16", true, []), {})).toContain("Déjeuner : aucun plat prévu au menu");
  });
});

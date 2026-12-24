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
  it("samedi, séance sans heure : une ligne pour la séance, une pour les repas ; rien sur l'eau", () => {
    const s = daySummary(day("2026-12-12", false, [{ discipline: "ride", durationMin: 60, tssPlanned: 60, title: "Standing and Climbing [3]" }]));
    expect(s).toEqual(["Séance : 10 h 30 Standing and Climbing [3] (1 h)", "3 repas et 1 collation"]);
    expect(s.join(" ")).not.toMatch(/hydrat|électrolyte/i);
  });
  it("jour sans séance : dit qu'il n'y en a pas, sans prise « avant l'effort »", () => {
    expect(daySummary(day("2026-12-12", false, []))).toEqual(["Pas de séance aujourd'hui", "3 repas et 1 collation"]);
    // Vendredi de Bureau sans séance (tampon du vélotaf) : le résumé ne parle pas d'effort.
    expect(daySummary(day("2026-12-18", true, []))).toEqual(["Pas de séance aujourd'hui"]);
  });
  it("jour de Bureau : pas de rappel des repas ni des collations (le sac le dit)", () => {
    const s = daySummary(day("2026-12-14", true, [{ discipline: "ride", durationMin: 90, tssPlanned: 80, title: "Home-Trainer" }]));
    expect(s).toEqual(["Séance : 12 h 30 Home-Trainer (1 h 30)"]);
  });
  it("plat à sortir ce matin : affiché en premier ; trois lignes au plus", () => {
    const s = daySummary(
      day("2026-12-12", false, [{ discipline: "ride", durationMin: 60, tssPlanned: 60, startTime: "09:00", title: "Vélo" }], [{ discipline: "ride", durationMin: 60, startTime: "07:00", title: "VO2 5x4" }]),
      { thawMorning: ["Ce matin : sortir « Chili » du congélateur"] },
    );
    expect(s.length).toBe(3);
    expect(s[1]).toBe("Ce matin : sortir « Chili » du congélateur");
    expect(s[2]).toMatch(/^Ce soir : dîner de Jour/);
  });
  it("deux séances : sur une seule ligne", () => {
    const s = daySummary(day("2026-12-15", true, [{ discipline: "swim", durationMin: 60, startTime: "07:00", title: "Natation" }, { discipline: "run", durationMin: 45, startTime: "18:00", title: "Footing" }]));
    expect(s[0]).toBe("Séances : 07 h 00 Natation (1 h) · 18 h 00 Footing (45 min)");
  });
  it("séance zappée : ne compte plus", () => {
    expect(daySummary(day("2026-12-12", false, [{ discipline: "ride", durationMin: 60, status: "skipped" }]))[0]).toBe("Pas de séance aujourd'hui");
  });
});

describe("chronologie du jour", () => {
  it("la séance est rangée à son heure, entre les prises ; à heure égale la prise passe avant", () => {
    const p = day("2026-12-12", false, [{ discipline: "ride", durationMin: 60, tssPlanned: 60 }]);
    const t = dayTimeline(p).map((x) => (x.session ? `${x.time} SÉANCE` : `${x.time} ${p.intakes[x.k]!.kind}`));
    expect(t).toEqual(["09:30 petit_dejeuner", "10:30 SÉANCE", "12:30 dejeuner", "16:30 collation", "19:30 diner"]);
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
  it("Bureau avec séance : la gourde, avec sa recette, et le shaker d'après séance dans le sac", () => {
    const bag = officeBag(day("2026-12-15", true, [{ discipline: "ride", durationMin: 120, tssPlanned: 110, title: "Home-Trainer" }]), recipes);
    expect(bag).toContain("Pour « Home-Trainer », tes 2 gourdes, dans chacune : 500 ml d'eau, 4 c. à soupe de sirop de citron et 2 pincées de sel");
    // Séance du soir loin d'un repas : le shaker d'après séance part dans le sac.
    const evening = officeBag(day("2026-12-15", true, [{ discipline: "run", durationMin: 50, tssPlanned: 45, startTime: "18:00" }]), recipes);
    expect(evening.some((l) => l.startsWith("Shaker vide + "))).toBe(true);
  });
  it("plat complet : pas de féculent à peser ; aucun plat : c'est dit", () => {
    expect(officeBag(day("2026-12-16", true, []), { dejeuner: { title: "Salade de lentilles", starch_included: true } })).toContain("Boîte du déjeuner : Salade de lentilles (plat complet)");
    expect(officeBag(day("2026-12-16", true, []), {})).toContain("Déjeuner : aucun plat prévu au menu");
  });
});

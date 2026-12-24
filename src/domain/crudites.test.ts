import { describe, expect, it } from "vitest";
import { CRUDITES_BY_SEASON, cruditeFor, cruditeText } from "./crudites";
import { addDays } from "./time";

describe("crudité de l'entrée, nommée d'avance", () => {
  it("la même toute la semaine, une autre la semaine suivante, puis retour", () => {
    const week = (monday: string) => Array.from({ length: 7 }, (_, k) => cruditeFor(addDays(monday, k), "dejeuner").name);
    expect(new Set(week("2027-01-04")).size).toBe(1);
    expect(week("2027-01-11")[0]).not.toBe(week("2027-01-04")[0]);
    expect(week("2027-01-18")[0]).toBe(week("2027-01-04")[0]);
  });

  it("semaine du 4 janvier : carottes râpées à midi, endives le soir, pesées", () => {
    expect(cruditeText(cruditeFor("2027-01-04", "dejeuner"))).toBe("100 g de carottes râpées");
    expect(cruditeText(cruditeFor("2027-01-10", "diner"))).toBe("80 g d'endives");
  });

  it("de saison, et jamais la même à midi et le soir", () => {
    const names = (s: keyof typeof CRUDITES_BY_SEASON) => Object.values(CRUDITES_BY_SEASON[s]).flat().map((c) => c.name);
    for (let k = 0; k < 53; k++) {
      const date = addDays("2027-01-04", 7 * k);
      const [midi, soir] = [cruditeFor(date, "dejeuner").name, cruditeFor(date, "diner").name];
      expect(midi, date).not.toBe(soir);
      const season = (["hiver", "printemps", "ete", "automne"] as const)[Math.floor((Number(date.slice(5, 7)) % 12) / 3)]!;
      expect(names(season), date).toEqual(expect.arrayContaining([midi, soir]));
    }
    expect(names("hiver")).not.toContain("tomates");
  });

  it("semaine à cheval sur deux saisons : celle du lundi", () => {
    // Lundi 1er mars 2027 : printemps. Lundi 22 février 2027 : hiver jusqu'au dimanche 28.
    expect(cruditeFor("2027-02-28", "diner").name).toBe(cruditeFor("2027-02-22", "diner").name);
  });
});

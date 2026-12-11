import { describe, expect, it } from "vitest";
import { dayName, weekName, weekOffset, weekSteps } from "./weekNav";

const WEEK = "2026-12-14";

describe("quand : nom de la semaine et du jour", () => {
  it("cette semaine, la prochaine, la dernière, au-delà", () => {
    expect(weekName("2026-12-07", "2026-12-10")).toBe("Cette semaine");
    expect(weekName(WEEK, "2026-12-10")).toBe("Semaine prochaine");
    expect(weekName("2026-11-30", "2026-12-13")).toBe("Semaine dernière");
    expect(weekName("2026-12-28", "2026-12-10")).toBe("Dans 3 semaines");
    expect(weekName("2026-11-16", "2026-12-10")).toBe("Il y a 3 semaines");
    expect(weekOffset("2027-01-04", "2026-12-31")).toBe(1); // changement d'année
  });
  it("aujourd'hui, demain, hier", () => {
    expect(dayName("2026-12-10", "2026-12-10")).toBe("Aujourd'hui");
    expect(dayName("2026-12-11", "2026-12-10")).toBe("Demain");
    expect(dayName("2026-12-09", "2026-12-10")).toBe("Hier");
    expect(dayName("2026-12-14", "2026-12-10")).toBeNull();
  });
});

describe("quoi faire : étapes de la semaine", () => {
  const states = (p: Parameters<typeof weekSteps>[0], today: string) => weekSteps(p, WEEK, today).steps.map((s) => s.state);
  it("pas de menu : seule l'étape Menu est à faire", () => {
    const r = weekSteps({ hasMenu: false, toBuy: 0 }, WEEK, "2026-12-11");
    expect(r.steps.map((s) => s.state)).toEqual(["todo", "later", "later"]);
    expect(r.hint).toMatch(/générer le menu/);
  });
  it("menu généré : les courses, puis le batch la veille du lundi", () => {
    expect(states({ hasMenu: true, toBuy: 12 }, "2026-12-11")).toEqual(["done", "todo", "later"]);
    expect(weekSteps({ hasMenu: true, toBuy: 1 }, WEEK, "2026-12-11").hint).toMatch(/1 article à acheter/);
    expect(states({ hasMenu: true, toBuy: 0 }, "2026-12-12")).toEqual(["done", "done", "todo"]);
  });
  it("dimanche avec des courses restantes : courses et batch à faire", () => {
    expect(states({ hasMenu: true, toBuy: 3 }, "2026-12-13")).toEqual(["done", "todo", "todo"]);
  });
  it("semaine commencée : tout est derrière, on suit le quotidien", () => {
    const r = weekSteps({ hasMenu: true, toBuy: 4 }, WEEK, "2026-12-15");
    expect(r.steps.map((s) => s.state)).toEqual(["done", "done", "done"]);
    expect(r.hint).toMatch(/onglet Jour/);
  });
  it("rien à cuire au batch : étape faite d'office", () => {
    expect(states({ hasMenu: true, toBuy: 0, batchEmpty: true }, "2026-12-11")).toEqual(["done", "done", "done"]);
  });
});

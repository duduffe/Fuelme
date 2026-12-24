import { describe, expect, it } from "vitest";
import { dayName, weekMomentPassed, weekName, weekOffset, weekSteps } from "./weekNav";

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
    const r = weekSteps({ hasMenu: false, toBuy: 0 }, WEEK, WEEK);
    expect(r.steps.map((s) => s.state)).toEqual(["todo", "later", "later"]);
    expect(r.hint).toMatch(/générer le menu/);
  });
  it("semaine à venir sans menu : rien à faire, il se fera tout seul le vendredi à 18 h", () => {
    const r = weekSteps({ hasMenu: false, toBuy: 0 }, WEEK, "2026-12-09");
    expect(r.steps.map((s) => s.state)).toEqual(["later", "later", "later"]);
    expect(r.hint).toBe("Rien à faire : ce menu se fera tout seul vendredi à 18 h.");
    expect(weekMomentPassed(WEEK, "menu", { date: "2026-12-11", time: "17:59" })).toBe(false);
    expect(weekMomentPassed(WEEK, "menu", { date: "2026-12-11", time: "18:00" })).toBe(true);
    expect(weekMomentPassed(WEEK, "shopping", { date: "2026-12-12", time: "09:59" })).toBe(false);
    expect(weekMomentPassed(WEEK, "batch", { date: "2026-12-14", time: "00:00" })).toBe(true);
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
  it("batch déplacé au mardi : l'étape reste à faire jusque-là, avec son jour et son heure", () => {
    const moved = { date: "2026-12-15", time: "19:10" };
    const monday = weekSteps({ hasMenu: true, toBuy: 0, moved }, WEEK, "2026-12-14");
    expect(monday.steps.map((s) => s.state)).toEqual(["done", "done", "todo"]);
    expect(monday.hint).toBe("Courses faites. Ensuite : le batch, mardi à 19 h 10.");
    expect(weekSteps({ hasMenu: true, toBuy: 0, moved }, WEEK, "2026-12-15").hint).toBe("Courses faites. Aujourd'hui à 19 h 10 : le batch.");
    expect(states({ hasMenu: true, toBuy: 0, moved }, "2026-12-16")).toEqual(["done", "done", "done"]);
  });
  it("son jour est passé sans qu'il soit noté : c'est la seule chose qui reste", () => {
    const r = weekSteps({ hasMenu: true, toBuy: 0, batchUnsure: true }, WEEK, "2026-12-14");
    expect(r.steps.map((s) => s.state)).toEqual(["done", "done", "todo"]);
    expect(r.hint).toBe("Reste à noter : le batch de dimanche.");
  });
  it("ce que le batch a laissé au mercredi : annoncé, puis à faire ce soir-là, jusqu'à dimanche", () => {
    const p = { hasMenu: true, toBuy: 0, batchDone: true, left: "2026-12-16" };
    const at = (today: string) => { const r = weekSteps(p, WEEK, today); return [r.steps[2]!.state, r.hint]; };
    expect(at("2026-12-13")).toEqual(["done", "Batch fait. La suite, mercredi soir."]);
    expect(at("2026-12-16")).toEqual(["todo", "Reste la suite du batch, ce soir."]);
    expect(at("2026-12-18")).toEqual(["todo", "Reste la suite du batch."]);
    expect(at("2026-12-21")).toEqual(["done", "Tout est prêt : le quotidien se suit dans l'onglet Jour."]);
  });
  it("rien à cuire au batch : étape faite d'office", () => {
    expect(states({ hasMenu: true, toBuy: 0, batchEmpty: true }, "2026-12-11")).toEqual(["done", "done", "done"]);
  });
});

import { describe, expect, it } from "vitest";
import { feelingAdvice, feelingPauseUntil, type Feeling } from "./feeling";
import { isComeback, mealStreak } from "./motivation";
import { addDays } from "./time";
import { addVacation, backInWeek, endVacation, scaledTarget, vacationOn, validateVacation } from "./vacation";

const v = (id: string, from: string, to: string) => ({ id, from, to });

describe("vacances : périodes", () => {
  it("bornes incluses ; dates refusées : à l'envers, trop longues, trop anciennes", () => {
    const list = [v("a", "2026-12-24", "2026-12-27")];
    expect(vacationOn(list, "2026-12-24")?.id).toBe("a");
    expect(vacationOn(list, "2026-12-27")?.id).toBe("a");
    expect(vacationOn(list, "2026-12-28")).toBeNull();
    expect(validateVacation("2026-12-24", "2026-12-24", "2026-12-22")).toBeNull();
    expect(validateVacation("2026-12-24", "2026-12-23", "2026-12-22")).toContain("date de fin");
    expect(validateVacation("2026-12-24", "2027-03-01", "2026-12-22")).toContain("60 jours");
    expect(validateVacation("2026-12-07", "2026-12-23", "2026-12-22")).toContain("14 jours");
  });
  it("périodes collées ou qui se chevauchent : une seule", () => {
    const list = [v("a", "2026-12-20", "2026-12-23"), v("b", "2027-02-01", "2027-02-05")];
    expect(addVacation(list, v("c", "2026-12-24", "2026-12-28"), "2026-12-22")).toEqual([v("c", "2026-12-20", "2026-12-28"), v("b", "2027-02-01", "2027-02-05")]);
  });
  it("« je suis rentrée » : arrêt la veille, ou retirées si elles commençaient aujourd'hui", () => {
    expect(endVacation([v("a", "2026-12-20", "2026-12-28")], "2026-12-24")).toEqual([v("a", "2026-12-20", "2026-12-23")]);
    expect(endVacation([v("a", "2026-12-24", "2026-12-28")], "2026-12-24")).toEqual([]);
  });
  it("dimanche du batch en vacances : la semaine du retour, et son premier jour sur place", () => {
    // Semaine du lundi 11 janvier : son batch est le dimanche 10.
    const back = (from: string, to: string) => backInWeek([v("a", from, to)], "2027-01-11");
    expect(back("2027-01-02", "2027-01-10")).toBe("2027-01-11");
    expect(back("2027-01-10", "2027-01-12")).toBe("2027-01-13");
    // Rentrée le samedi : le dimanche est là. Toute la semaine partie : pas de retour. Partie le lundi : le batch est fait.
    expect(back("2027-01-02", "2027-01-09")).toBeNull();
    expect(back("2027-01-02", "2027-01-17")).toBeNull();
    expect(back("2027-01-11", "2027-01-12")).toBeNull();
  });
  it("objectifs de la semaine ramenés aux jours ouverts", () => {
    expect(scaledTarget(5, 7)).toBe(5);
    expect(scaledTarget(5, 3)).toBe(3);
    expect(scaledTarget(5, 0)).toBe(0);
  });
});

describe("séries en pause pendant les vacances", () => {
  const days = Array.from({ length: 14 }, (_, i) => ({ date: addDays("2027-01-04", i), mealsOnPlan: i < 3 || i > 10 ? 4 : 0, ...(i >= 3 && i <= 10 ? { off: true } : {}) }));
  it("ni remise à zéro ni joker utilisé, puis la série reprend ; pas de « bravo pour le retour »", () => {
    const s = mealStreak(days, "2027-01-17");
    expect(s.current).toBe(6);
    expect(s.jokerDate).toBeNull();
    expect(isComeback(days, "2027-01-15")).toBe(false);
  });
  it("un jour de vacances réussi compte quand même", () => {
    expect(mealStreak(days.map((d, i) => (i === 5 ? { ...d, mealsOnPlan: 4 } : d)), "2027-01-17").current).toBe(7);
  });
});

describe("faim et énergie", () => {
  const f = (date: string, feeling: Feeling) => ({ date, feeling });
  const three = [f("2026-12-10", "faim"), f("2026-12-12", "ok"), f("2026-12-13", "fatigue"), f("2026-12-15", "les_deux")];
  it("3 réponses difficiles en 7 jours : pause du lendemain à J+7", () => {
    expect(feelingPauseUntil(three, "2026-12-15")).toBeNull();
    expect(feelingPauseUntil(three, "2026-12-16")).toBe("2026-12-22");
    expect(feelingPauseUntil(three, "2026-12-22")).toBe("2026-12-22");
    expect(feelingPauseUntil(three, "2026-12-23")).toBeNull();
  });
  it("2 jours, ou 3 jours trop espacés : pas de pause", () => {
    expect(feelingPauseUntil(three.slice(0, 3), "2026-12-14")).toBeNull();
    expect(feelingPauseUntil([f("2026-12-01", "faim"), f("2026-12-07", "faim"), f("2026-12-13", "faim")], "2026-12-14")).toBeNull();
  });
  it("conseil : jamais de restriction ; pause annoncée seulement en phase « m'affiner »", () => {
    expect(feelingAdvice(three, "2026-12-12", true)).toEqual(["Parfait, on continue comme ça."]);
    expect(feelingAdvice(three, "2026-12-10", true)).toHaveLength(1);
    expect(feelingAdvice(three, "2026-12-15", true).join(" ")).toContain("en pause jusqu'au 22/12");
    expect(feelingAdvice(three, "2026-12-15", false).join(" ")).not.toContain("en pause");
    expect(feelingAdvice(three, "2026-12-15", false).join(" ")).toContain("médecin");
    expect(feelingAdvice(three, "2026-12-16", true)).toEqual([]);
  });
});

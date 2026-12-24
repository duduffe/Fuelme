import { describe, expect, it } from "vitest";
import { computeDayPlan, type DayPlan } from "./dayPlan";
import { planInput, wo } from "./fixtures.test-utils";
import type { PlateRecipe } from "./plate";
import { sessionChangeLines, surpriseChoices } from "./surprise";

type Session = Parameters<typeof wo>[0];
const MONDAY = "2027-01-04";
const TUESDAY = "2027-01-05";
const MUSCU: Session = { id: "11", discipline: "strength", durationMin: 40, tssPlanned: 25, startTime: "12:30", title: "Musculation" };
const COURSE: Session = { id: "12", discipline: "run", durationMin: 75, tssPlanned: 60, startTime: "12:00", title: "Marche/course" };
const HIIT: Session = { id: "13", discipline: "strength", durationMin: 20, tssPlanned: 20, startTime: "07:45", title: "HIIT" };

const planOf = (date: string, office: boolean, today: Session[] = [], over: Parameters<typeof planInput>[0] = {}): DayPlan =>
  computeDayPlan(planInput({ date, now: { date, time: "05:00" }, office: { yesterday: false, today: office, tomorrow: false }, workouts: { yesterday: [], today: today.map((w) => wo({ ...w, date })), tomorrow: [] }, ...over }));
const labels = (plan: DayPlan, tomorrow: DayPlan, time: string) => surpriseChoices(plan, tomorrow, { date: plan.date, time }).map((c) => c.label);
const FOOD = ["Je mange autre chose que prévu", "Rien de prêt à manger", "J'ai faim", "Je suis à plat"];

describe("« Un imprévu ? » : la liste du moment", () => {
  const free = planOf(TUESDAY, false);

  it("au bureau : la séance du jour, les repas, puis le lieu et le transport", () => {
    const plan = planOf(MONDAY, true, [MUSCU], { commute: "velotaf" });
    expect(labels(plan, free, "09:00")).toEqual(["Séance annulée : Musculation, 12 h 30", ...FOOD, "Je travaille à la maison", "J'y vais en voiture", "Je suis en déplacement"]);
    // L'heure est passée : elle n'est plus annulée, elle n'a pas été faite.
    expect(labels(plan, free, "14:00")[0]).toBe("Séance pas faite : Musculation, 12 h 30");
  });
  it("à la maison : aller au bureau, pas de transport ; le week-end, ni l'un ni l'autre", () => {
    expect(labels(planOf(MONDAY, false), free, "09:00")).toEqual([...FOOD, "Je vais au bureau", "Je suis en déplacement"]);
    expect(labels(planOf("2027-01-09", false), planOf("2027-01-10", false), "09:00")).toEqual(FOOD);
  });
  it("le HIIT de demain matin s'annule dès la veille ; une séance de demain midi, demain", () => {
    expect(labels(planOf(MONDAY, false), planOf(TUESDAY, false, [HIIT]), "20:00")[0]).toBe("Séance annulée demain : HIIT, 7 h 45");
    expect(labels(planOf(MONDAY, false), planOf(TUESDAY, false, [MUSCU]), "20:00")).toEqual([...FOOD, "Je vais au bureau", "Je suis en déplacement"]);
  });
  it("une séance annulée se rétablit ; une séance faite ne se propose plus", () => {
    expect(labels(planOf(MONDAY, false, [{ ...MUSCU, status: "skipped" }]), free, "09:00")[0]).toBe("Finalement, je la fais : Musculation, 12 h 30");
    expect(labels(planOf(MONDAY, false, [{ ...MUSCU, status: "completed", activityId: "a" } as Session]), free, "14:00")[0]).toBe(FOOD[0]);
  });
});

describe("ce que change une séance annulée, en vrais aliments", () => {
  const dish = (id: number, title: string, starch: "patate_douce" | "quinoa"): PlateRecipe => ({ id, title, starch_included: false, lego: { starch_options: [starch] }, ingredients: [] }) as unknown as PlateRecipe;
  const dishes = { dejeuner: dish(1, "Chili doux de dinde", "patate_douce"), diner: dish(2, "Crevettes au fenouil", "quinoa") };
  const label = { dejeuner: "Déjeuner", diner: "Dîner" };
  const before = planOf(MONDAY, false, [COURSE]);
  const after = planOf(MONDAY, false, [{ ...COURSE, status: "skipped" }]);

  it("le poids du féculent de l'assiette, et ce qui ne sert plus", () => {
    const lines = sessionChangeLines(before, after, dishes, new Set(), label);
    expect(lines[0]).toMatch(/^Déjeuner : \d+ g de patate douce rôtie au lieu de \d+ g\.$/);
    expect(lines).toContain("Plus besoin de ton shaker d'avant la séance.");
    expect(lines).toContain("Plus besoin de ta gourde.");
    expect(lines.join(" ")).not.toMatch(/TSS|féculents|vert|jaune|rouge|tampon/i);
  });
  it("un repas déjà mangé ne change plus ; la séance rétablie rend ce qu'elle avait enlevé", () => {
    expect(sessionChangeLines(before, after, dishes, new Set(["dejeuner"]), label).join(" ")).not.toContain("Déjeuner");
    const back = sessionChangeLines(after, before, dishes, new Set(), label);
    expect(back).toContain("Reprends ton shaker d'avant la séance.");
    expect(back).toContain("Reprends ta gourde.");
  });
  it("rien ne change : rien à dire", () => {
    expect(sessionChangeLines(before, before, dishes, new Set(), label)).toEqual([]);
  });
});

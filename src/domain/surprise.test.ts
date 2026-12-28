import { describe, expect, it } from "vitest";
import { computeDayPlan, type DayPlan } from "./dayPlan";
import { planInput, wo } from "./fixtures.test-utils";
import type { PlateRecipe } from "./plate";
import { fromTimeKey, remainingLine, sessionChangeLines, surpriseChoices, timeKey, type SurpriseState } from "./surprise";

type Session = Parameters<typeof wo>[0];
const MONDAY = "2027-01-04";
const TUESDAY = "2027-01-05";
const MUSCU: Session = { id: "11", discipline: "strength", durationMin: 40, tssPlanned: 25, startTime: "12:30", title: "Musculation" };
const COURSE: Session = { id: "12", discipline: "run", durationMin: 75, tssPlanned: 60, startTime: "12:00", title: "Marche/course" };
const HIIT: Session = { id: "13", discipline: "strength", durationMin: 20, tssPlanned: 20, startTime: "07:45", title: "HIIT" };

const planOf = (date: string, office: boolean, today: Session[] = [], over: Parameters<typeof planInput>[0] = {}): DayPlan =>
  computeDayPlan(planInput({ date, now: { date, time: "05:00" }, office: { yesterday: false, today: office, tomorrow: false }, workouts: { yesterday: [], today: today.map((w) => wo({ ...w, date })), tomorrow: [] }, ...over }));
const choices = (plan: DayPlan, tomorrow: DayPlan, time: string, state: SurpriseState = {}) => surpriseChoices(plan, tomorrow, { date: plan.date, time }, state);
const labels = (...a: Parameters<typeof choices>) => choices(...a).map((c) => c.label);
const FORM = ["Très mauvaise nuit", "J'ai faim", "Je suis à plat"];
const OTHER = "J'ai mangé autre chose que prévu";

describe("« Un imprévu ? » : la liste du moment", () => {
  const free = planOf(TUESDAY, false);

  it("au bureau, le matin : la séance du jour, les repas, la forme, puis le lieu et le transport", () => {
    const plan = planOf(MONDAY, true, [MUSCU], { commute: "velotaf" });
    expect(labels(plan, free, "08:00")).toEqual([
      "Séance annulée : Musculation, 12 h 30", "Séance à une autre heure : Musculation",
      "Pas de déjeuner : plat raté, oublié, ingrédient manquant", "Resto ce soir", OTHER,
      ...FORM, "Je travaille à la maison", "J'y vais en voiture", "Je suis en congés", "Je suis en déplacement",
    ]);
    // L'heure est passée : elle n'est plus annulée, elle n'a pas été faite.
    expect(labels(plan, free, "14:00")[0]).toBe("Séance pas faite : Musculation, 12 h 30");
  });
  it("à la maison : aller au bureau, pas de transport ; le week-end, ni l'un ni l'autre", () => {
    expect(labels(planOf(MONDAY, false), free, "06:00").slice(-3)).toEqual(["Je vais au bureau", "Je suis en congés", "Je suis en déplacement"]);
    expect(labels(planOf("2027-01-09", false), planOf("2027-01-10", false), "06:00").at(-1)).toBe("Je suis à plat");
  });
  it("le HIIT de demain matin s'annule ou se déplace dès la veille ; une séance de demain midi, demain", () => {
    expect(labels(planOf(MONDAY, false), planOf(TUESDAY, false, [HIIT]), "20:00").slice(0, 2)).toEqual(["Séance annulée demain : HIIT, 7 h 45", "Séance à une autre heure demain : HIIT"]);
    expect(labels(planOf(MONDAY, false), planOf(TUESDAY, false, [MUSCU]), "20:00").join(" ")).not.toContain("Séance");
  });
  it("une séance annulée se rétablit ; une séance faite ne se propose plus ; une version facile se refait en entier", () => {
    expect(labels(planOf(MONDAY, false, [{ ...MUSCU, status: "skipped" }]), free, "09:00")[0]).toBe("Finalement, je la fais : Musculation, 12 h 30");
    expect(labels(planOf(MONDAY, false, [{ ...MUSCU, status: "completed", activityId: "a" } as Session]), free, "14:00").join(" ")).not.toContain("Musculation");
    const eased = planOf(MONDAY, false, [{ ...MUSCU, durationMin: 25, eased: { title: "Musculation", durationMin: 40 } }]);
    expect(labels(eased, free, "09:00")).toContain("Je fais ma séance complète : Musculation");
    // La mauvaise nuit est déjà prise en compte.
    expect(labels(eased, free, "09:00")).not.toContain("Très mauvaise nuit");
  });
  it("les repas, seulement quand ils peuvent encore arriver", () => {
    const plan = planOf(MONDAY, false);
    const meals = (time: string, state: SurpriseState = {}) => choices(plan, free, time, state).filter((c) => c.group === "Mon repas").map((c) => c.id);
    expect(meals("07:00")).toEqual(["ko:dejeuner", "out", "other"]);
    expect(meals("08:30")).toEqual(["skip:petit_dejeuner", "ko:dejeuner", "out", "other"]);
    expect(meals("12:35")).toEqual(["skip:petit_dejeuner", "late:dejeuner", "ko:dejeuner", "out", "other"]);
    expect(meals("17:00", { logged: new Set(["petit_dejeuner", "dejeuner"]) })).toEqual(["late:diner", "ko:diner", "out", "other"]);
    expect(meals("17:00", { logged: new Set(["petit_dejeuner", "dejeuner", "diner"]), dinnerOut: true })).toEqual(["out:non", "other"]);
    expect(meals("22:30")).toEqual(["other"]);
  });
  it("une seule précision, avec des réponses toutes faites", () => {
    const plan = planOf(MONDAY, true, [MUSCU]);
    const options = (id: string, time: string, p = plan) => choices(p, free, time).find((c) => c.id === id)!.options!.map((o) => o.label);
    expect(options("move:11", "11:00")).toEqual(["12 h", "13 h", "14 h", "15 h", "16 h", "17 h", "18 h", "19 h", "20 h"]);
    expect(options("late:dejeuner", "12:50")).toEqual(["13 h 30", "14 h", "14 h 30", "15 h", "15 h 30"]);
    expect(options("out", "12:00")).toEqual(["Avec la famille", "Sans la famille"]);
    // Déjà déplacée : son heure d'avant est proposée.
    expect(options("move:11", "11:00", planOf(MONDAY, true, [{ ...MUSCU, startTime: "18:00", movedFrom: "12:15" }]))).toEqual(["12 h", "12 h 15", "12 h 30", "13 h", "14 h", "15 h", "16 h", "17 h", "19 h", "20 h"]);
  });
  it("batch pas fait : ses autres moments, avant comme après son heure ; aucun, il ne se propose pas", () => {
    const plan = planOf(MONDAY, false);
    const batch = (late: boolean, slots = [{ date: TUESDAY, time: "19:10", label: "Demain à 19 h 10" }]) => choices(plan, free, "09:00", { batch: { late, slots } }).find((c) => c.group === "Mon batch");
    expect(batch(true)).toMatchObject({ label: "Batch pas fait : le replacer", options: [{ id: `batch:${TUESDAY}:1910`, label: "Demain à 19 h 10" }] });
    expect(batch(false)!.label).toBe("Batch à un autre moment");
    expect(batch(true, [])).toBeUndefined();
  });
  it("les boutons tiennent dans la limite de Telegram (64 octets, date comprise)", () => {
    const all = choices(planOf(MONDAY, true, [MUSCU], { commute: "velotaf" }), planOf(TUESDAY, false, [HIIT]), "13:30", { batch: { late: true, slots: [{ date: TUESDAY, time: "19:10", label: "Demain à 19 h 10" }] } });
    for (const c of all) for (const id of [c.id, ...(c.options ?? []).map((o) => o.id)]) expect(`spick:${id}:${MONDAY}`.length, id).toBeLessThanOrEqual(64);
  });
});

describe("heures", () => {
  it("« 1800 » dans un bouton, et retour ; une heure impossible est refusée", () => {
    expect(timeKey("18:00")).toBe("1800");
    expect(fromTimeKey("0930")).toBe("09:30");
    for (const bad of ["2400", "1860", "18:00", "", "abc"]) expect(fromTimeKey(bad), bad).toBeNull();
  });
  it("ce qui reste à prendre, avec ses heures", () => {
    const plan = planOf(MONDAY, false);
    expect(remainingLine(plan, "11:00", new Set())).toMatch(/^Déjeuner à \d+ h( \d+)?, collation à \d+ h( \d+)?, dîner à 19 h 30\.$/);
    expect(remainingLine(plan, "11:00", new Set(["dejeuner", "collation"]))).toBe("Dîner à 19 h 30.");
    expect(remainingLine(plan, "20:00", new Set())).toBeNull();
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
    expect(back).toContain("Prévois aussi ton shaker d'avant la séance.");
    expect(back).toContain("Prévois aussi ta gourde.");
  });
  it("boîte déjà remplie : on en mange une part, sans rien repeser", () => {
    const [packed] = sessionChangeLines(before, after, dishes, new Set(), label, true);
    expect(packed).toMatch(/^Déjeuner : mange (le quart|le tiers|la moitié|les deux tiers|les trois quarts) du féculent de ta boîte \(patate douce\)\. Le reste remplace le féculent de ce soir\.$/);
    expect(sessionChangeLines(before, after, dishes, new Set(), label, true).filter((l) => l.startsWith("Dîner"))).toEqual([]);
    expect(sessionChangeLines(before, after, dishes, new Set(["diner"]), label, true)[0]).toMatch(/Laisse le reste\.$/);
    // Séance rétablie : la boîte est restée pleine.
    expect(sessionChangeLines(after, before, dishes, new Set(), label, true)[0]).toBe("Déjeuner : mange toute ta boîte.");
  });
  it("rien ne change : rien à dire", () => {
    expect(sessionChangeLines(before, before, dishes, new Set(), label)).toEqual([]);
  });
});

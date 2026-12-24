import { describe, expect, it } from "vitest";
import type { DayPlan, Intake } from "./dayPlan";
import { intakeKcal } from "./ea";
import { isExtraKey, loggedSize, nextExtraKey, offPlanAdvice } from "./offPlan";

const intake = (kind: string, time: string, over: Partial<Intake> = {}) =>
  ({ kind, time, label: kind, notes: [], starch: kind === "dejeuner" || kind === "diner" ? { value: 150 } : null, postEffort: false, lowFat: false, locked: false, ...over }) as unknown as Intake;
const plan = (over: Record<string, unknown> = {}) =>
  ({ lunchColor: "vert", dinnerColor: "vert", j1: { active: false }, intakes: [intake("petit_dejeuner", "07:30"), intake("dejeuner", "13:00"), intake("shaker", "15:00"), intake("collation", "16:30"), intake("diner", "20:00")], ...over }) as unknown as DayPlan;
const base = { plan: plan(), time: "13:00", logged: new Set(["petit_dejeuner", "dejeuner"]), tomorrowBreakfast: "07:30" };

describe("offPlanAdvice : la suite après un écart", () => {
  it("prochain repas pas encore coché, comme prévu, même après un copieux", () => {
    const a = offPlanAdvice({ ...base, size: "copieux" });
    expect(a.next).toBe("Prochain repas : collation à 16 h 30, comme prévu.");
    expect(a.tips.join(" ")).toContain("Rien à sauter, rien à rattraper.");
  });
  it("dîner Vert après un copieux : la portion habituelle ; si elle cale, les protéines et les légumes d'abord", () => {
    const a = offPlanAdvice({ ...base, size: "copieux", logged: new Set(["dejeuner", "collation"]) });
    expect(a.next).toContain("dîner à 20 h");
    expect(a.tips[0]).toBe("Mange ta portion habituelle. Si tu cales, laisse le féculent : les protéines et les légumes d'abord.");
  });
  it("repas qui nourrit une séance (Rouge, J-1, post-effort) : portion entière, même après un copieux", () => {
    const logged = new Set(["dejeuner", "collation"]);
    for (const p of [plan({ dinnerColor: "rouge" }), plan({ j1: { active: true } }), plan({ intakes: [intake("diner", "20:00", { postEffort: true })] })])
      expect(offPlanAdvice({ ...base, plan: p, size: "copieux", logged }).tips[0]).toBe("Mange toute ta portion : elle nourrit ta séance.");
  });
  it("léger : un en-cas protéiné tout de suite ; plus de repas aujourd'hui : demain normal, sans rattrapage", () => {
    expect(offPlanAdvice({ ...base, size: "leger" }).tips).toContain("Prends 150 g de skyr et un fruit maintenant.");
    const last = offPlanAdvice({ ...base, size: "copieux", time: "20:00" });
    expect(last.next).toBe("La suite : demain, petit-déjeuner à 7 h 30, comme d'habitude.");
    expect(last.tips.join(" ")).toContain("Rien à rattraper");
  });
});

describe("extras et énergie estimée", () => {
  it("taille au journal : « pas pris » est gardé, une valeur inconnue vaut « normal »", () => {
    expect(["saute", "leger", undefined, "enorme"].map(loggedSize)).toEqual(["saute", "leger", "normal", "normal"]);
  });
  it("clés d'extra : extra, extra#2… 9 au plus", () => {
    expect(nextExtraKey([])).toBe("extra");
    expect(nextExtraKey(["diner", "extra", "extra#3"])).toBe("extra#2");
    expect(nextExtraKey(["extra", ...Array.from({ length: 8 }, (_, i) => `extra#${i + 2}`)])).toBeNull();
    expect(isExtraKey("extra#2")).toBe(true);
    expect(isExtraKey("diner")).toBe(false);
  });
  it("la taille module le forfait ; un ancien journal sans taille reste « normal »", () => {
    const kcal = (offPlan?: "leger" | "normal" | "copieux", kind: "diner" | "extra" = "diner") => intakeKcal({ kind, status: "hors_plan", macros: null, ...(offPlan ? { offPlan } : {}) } as Parameters<typeof intakeKcal>[0]).kcal;
    expect(kcal()).toBe(650);
    expect(kcal("normal")).toBe(650);
    expect(kcal("leger")).toBe(455);
    expect(kcal("copieux")).toBe(1170);
    expect(kcal("leger", "extra")).toBe(210);
    expect(intakeKcal({ kind: "petit_dejeuner", status: "hors_plan", macros: null, offPlan: "saute" } as Parameters<typeof intakeKcal>[0]).kcal).toBe(0);
  });
});

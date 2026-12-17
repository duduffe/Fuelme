import { describe, expect, it } from "vitest";
import { computeDayPlan, type DayPlan } from "./dayPlan";
import { planInput, wo } from "./fixtures.test-utils";
import { addDays, type IsoDate } from "./time";
import type { Workout } from "./types";

/**
 * Semaine type de l'Athlète (17 décembre 2026) : « le lundi et mardi je fais muscu et vélotaf (mais pas toujours
 * vélotaf). Mercredi course à pied. Jeudi comme lundi et vendredi vélo. Le weekend un hiit de 20 min ».
 * Durées du document des nutritionnistes : 45 min de musculation, 45 à 60 min de course, 1 h à 1 h 30 de vélo.
 * Objectif « m'affiner » : déficit surtout sur les Jours Verts, un peu sur la musculation, aucun le jour du vélo.
 */
const MONDAY: IsoDate = "2026-12-14";
const gym = (date: IsoDate): Workout => wo({ id: `gym-${date}`, date, discipline: "strength", durationMin: 45, startTime: "12:30", title: "Musculation" });
const days: { label: string; office: boolean; today: (d: IsoDate) => Workout[] }[] = [
  { label: "lundi", office: true, today: (d) => [gym(d)] },
  { label: "mardi", office: true, today: (d) => [gym(d)] },
  { label: "mercredi", office: false, today: (d) => [wo({ id: `run-${d}`, date: d, discipline: "run", durationMin: 50, tssPlanned: 45, startTime: "17:30", title: "Footing" })] },
  { label: "jeudi", office: true, today: (d) => [gym(d)] },
  { label: "vendredi", office: false, today: (d) => [wo({ id: `ride-${d}`, date: d, discipline: "ride", durationMin: 75, tssPlanned: 70, startTime: "10:00", title: "Vélo endurance" })] },
  { label: "samedi", office: false, today: (d) => [wo({ id: `hiit-${d}`, date: d, discipline: "other", durationMin: 20, startTime: "09:00", title: "HIIT" })] },
  { label: "dimanche", office: false, today: (d) => [wo({ id: `hiit-${d}`, date: d, discipline: "other", durationMin: 20, startTime: "09:00", title: "HIIT" })] },
];

function week(): (DayPlan & { label: string })[] {
  return days.map((d, i) => {
    const date = addDays(MONDAY, i);
    const prev = days[i - 1];
    const next = days[i + 1];
    return {
      label: d.label,
      ...computeDayPlan(planInput({
        date,
        now: { date: MONDAY, time: "05:00" },
        office: { yesterday: prev?.office ?? false, today: d.office, tomorrow: next?.office ?? false },
        workouts: { yesterday: prev ? prev.today(addDays(date, -1)) : [], today: d.today(date), tomorrow: next ? next.today(addDays(date, 1)) : [] },
      })),
    };
  });
}

describe("semaine type « m'affiner » : déficit par type de journée", () => {
  const plans = week();
  it("types de journée : musculation lundi, mardi, jeudi ; endurance le vendredi ; Vert mercredi et week-end", () => {
    expect(plans.map((p) => `${p.label} ${p.classification.kind}`)).toEqual([
      "lundi jaune_force", "mardi jaune_force", "mercredi vert", "jeudi jaune_force", "vendredi jaune_endurance", "samedi vert", "dimanche vert",
    ]);
  });
  it("déficit : −450 kcal les Jours Verts, −100 à −150 la musculation, rien le vendredi ; environ 1 700 à 1 800 kcal par semaine", () => {
    const lo = plans.reduce((t, p) => t + p.targets.energy.deficitKcal[0], 0);
    const hi = plans.reduce((t, p) => t + p.targets.energy.deficitKcal[1], 0);
    expect([lo, hi]).toEqual([1650, 1800]);
    expect(plans.find((p) => p.label === "vendredi")?.targets.energy.deficitKcal).toEqual([0, 0]);
  });
  it("glucides : Jaune musculation (avec ou sans vélotaf) 200–240 g, Jaune endurance 260–300 g, Vert 150–180 g (plus l'appoint d'une séance)", () => {
    expect(plans[0]!.targets.plateCarbsG).toEqual([200, 240]);
    expect(plans[4]!.targets.plateCarbsG).toEqual([260, 300]);
    expect(plans[5]!.targets.plateCarbsG).toEqual([150, 180]);
    // Mercredi : 50 min de course un Jour Vert, la journée reçoit un appoint de féculents.
    expect(plans[2]!.targets.plateCarbsG[0]).toBeGreaterThanOrEqual(150);
  });
  it("aucune journée sous 32 kcal/kg de masse maigre ; les jours à déficit restent sous l'équilibre (45)", () => {
    for (const p of plans) {
      expect(p.targets.energy.plannedEa, p.label).toBeGreaterThanOrEqual(32);
      if (p.targets.energy.deficitKcal[1] > 0) expect(p.targets.energy.plannedEa, p.label).toBeLessThan(45);
    }
  });
  it("protéines : 160–175 g de plats, 4 prises à 40 g", () => {
    for (const p of plans) {
      expect(p.targets.proteinG).toEqual([160, 175]);
      expect(p.intakes.filter((i) => ["petit_dejeuner", "dejeuner", "collation", "diner"].includes(i.kind)).map((i) => i.protein.value)).toEqual([40, 40, 40, 40]);
    }
  });
});

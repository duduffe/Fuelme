import { describe, expect, it } from "vitest";
import { INTAKE_SPACING, PROTEIN } from "./constants";
import { computeDayPlan } from "./dayPlan";
import { planInput, wo } from "./fixtures.test-utils";
import { toMinutes } from "./time";
import type { Workout } from "./types";

/**
 * « On cherche à avoir 4 h entre les prises, 3 h mini et 5 h maxi » (Athlète, 12 décembre 2026) : les quatre
 * prises à 40 g (petit-déjeuner, déjeuner, collation, dîner) sur des journées types, dont le jeudi piscine.
 */
type W = Partial<Workout> & Pick<Workout, "discipline" | "durationMin">;
const day = (date: string, office: boolean, ws: W[] = []) =>
  computeDayPlan(planInput({ date, now: { date, time: "05:00" }, office: { yesterday: false, today: office, tomorrow: false }, workouts: { yesterday: [], today: ws.map((w) => wo({ ...w, date })), tomorrow: [] } }));
const MEALS = ["petit_dejeuner", "dejeuner", "collation", "diner"];

describe("quatre prises à 40 g espacées de 3 à 5 h", () => {
  it.each([
    ["télétravail, sans séance", day("2026-12-01", false)],
    ["Bureau, vélotaf, sans séance", day("2026-12-01", true)],
    ["jeudi au Bureau, piscine à 18h00", day("2026-12-03", true, [{ discipline: "swim", durationMin: 60, startTime: "18:00" }])],
    ["jeudi au Bureau, piscine à 19h00", day("2026-12-03", true, [{ discipline: "swim", durationMin: 60, startTime: "19:00" }])],
    ["télétravail, footing à 18h00", day("2026-12-01", false, [{ discipline: "run", durationMin: 50, startTime: "18:00" }])],
    ["télétravail, Home-Trainer 1 h 30 à 12h30", day("2026-12-01", false, [{ discipline: "ride", durationMin: 90, startTime: "12:30" }])],
    ["télétravail, musculation à 12h30", day("2026-12-01", false, [{ discipline: "strength", durationMin: 45, startTime: "12:30" }])],
    ["Bureau, musculation à 12h30", day("2026-12-01", true, [{ discipline: "strength", durationMin: 45, startTime: "12:30" }])],
    ["jeudi au Bureau, HIIT de 20 min le matin", day("2026-12-03", true, [{ discipline: "strength", durationMin: 20 }])],
    ["jeudi au Bureau, HIIT le matin et piscine à 18h00", day("2026-12-03", true, [{ discipline: "strength", durationMin: 20 }, { discipline: "swim", durationMin: 60, startTime: "18:00" }])],
    ["mercredi en télétravail, sans séance", day("2026-12-02", false)],
    ["télétravail, footing à 7h00", day("2026-12-01", false, [{ discipline: "run", durationMin: 50, startTime: "07:00" }])],
    ["samedi sans séance", day("2026-12-05", false)],
    ["samedi, séance d'1 h sans heure", day("2026-12-05", false, [{ discipline: "run", durationMin: 60 }])],
    ["dimanche, sortie de 3 h à 14h00", day("2026-12-06", false, [{ discipline: "ride", durationMin: 180, startTime: "14:00" }])],
    ["dimanche, sortie de 3 h le matin", day("2026-12-06", false, [{ discipline: "ride", durationMin: 180 }])],
  ])("%s", (_name, plan) => {
    const meals = plan.intakes.filter((i) => MEALS.includes(i.kind));
    expect(meals.map((i) => i.kind)).toEqual(MEALS);
    for (const m of meals) expect(m.protein.value, m.kind).toBe(PROTEIN.mainMeal.value);
    const times = meals.map((i) => toMinutes(i.time));
    for (let k = 1; k < times.length; k++) {
      const gap = times[k]! - times[k - 1]!;
      expect(gap, `${meals[k - 1]!.kind} ${meals[k - 1]!.time} → ${meals[k]!.kind} ${meals[k]!.time}`).toBeGreaterThanOrEqual(INTAKE_SPACING.minMin);
      // Plus de 5 h entre deux prises à 40 g : seulement avec une petite prise (tampon, shaker) entre les deux,
      // elle-même à 5 h au plus de chacune (séance à midi, déjeuner pris après).
      const small = plan.intakes.filter((i) => !MEALS.includes(i.kind)).map((i) => toMinutes(i.time)).filter((t) => t > times[k - 1]! && t < times[k]!);
      const worst = Math.max(...[times[k - 1]!, ...small, times[k]!].map((t, n, all) => (n ? t - all[n - 1]! : 0)));
      expect(worst, `${meals[k - 1]!.kind} ${meals[k - 1]!.time} → ${meals[k]!.kind} ${meals[k]!.time}`).toBeLessThanOrEqual(INTAKE_SPACING.maxMin);
    }
  });

  it("la collation suit la journée : 16h30 au Bureau sans séance, 16h00 le jeudi piscine, 17h00 après un déjeuner décalé à 14h00", () => {
    const at = (p: ReturnType<typeof day>, k: string) => p.intakes.find((i) => i.kind === k)?.time;
    expect(at(day("2026-12-01", true), "collation")).toBe("16:30");
    expect(at(day("2026-12-03", true, [{ discipline: "swim", durationMin: 60, startTime: "18:00" }]), "collation")).toBe("16:00");
    const ht = day("2026-12-01", false, [{ discipline: "ride", durationMin: 90, startTime: "12:30" }]);
    expect([at(ht, "petit_dejeuner"), at(ht, "dejeuner"), at(ht, "collation"), at(ht, "diner")]).toEqual(["07:50", "14:00", "17:00", "20:00"]);
    // Longue sortie de l'après-midi : la collation devient la prise de récupération (pas de shaker en plus), dîner à 3 h.
    const ride = day("2026-12-06", false, [{ discipline: "ride", durationMin: 180, startTime: "14:00" }]);
    expect([at(ride, "dejeuner"), at(ride, "collation"), at(ride, "diner")]).toEqual(["12:30", "17:15", "20:15"]);
    expect(ride.intakes.some((i) => i.kind === "shaker")).toBe(false);
  });
});

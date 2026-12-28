import { describe, expect, it } from "vitest";
import { computeDayPlan } from "./dayPlan";
import { planInput, wo } from "./fixtures.test-utils";
import { nowIntakeIndex } from "./nowIntake";
import type { Workout } from "./types";

const DAY = "2026-12-24"; // jeudi, à la maison
const at = (time: string, today: Workout[] = [], logged: string[] = [], leave = false) => {
  const plan = computeDayPlan(planInput({ date: DAY, now: { date: DAY, time }, ...(leave ? { leave: { breakfast: "09:30" } } : {}), workouts: { yesterday: [], today, tomorrow: [] } }));
  const k = nowIntakeIndex(plan.intakes, (key) => logged.includes(key), time);
  return k < 0 ? null : `${plan.intakes[k]!.time} ${plan.intakes[k]!.kind}`;
};
const walk = wo({ id: "gare", title: "Marche vers la gare", discipline: "walk", durationMin: 75, startTime: "08:15", date: DAY });
const gym = wo({ id: "gym", title: "Musculation", discipline: "strength", durationMin: 50, startTime: "09:30", date: DAY });

describe("carte « Maintenant »", () => {
  it("24 décembre 2026, 7 h 53, à la maison : le petit-déjeuner de 7 h 50 non coché, pas le shaker de 10 h 35", () => {
    expect(at("07:53", [walk, gym])).toBe("07:50 petit_dejeuner");
    expect(at("07:53", [walk, gym], ["petit_dejeuner"])).toBe("10:35 shaker");
  });

  it("à la maison sans séance : petit-déjeuner jusqu'à 9 h 50, puis déjeuner", () => {
    expect(at("07:00")).toBe("07:50 petit_dejeuner");
    expect(at("09:50")).toBe("07:50 petit_dejeuner");
    expect(at("09:51")).toBe("12:30 dejeuner");
  });

  it("congés : petit-déjeuner à 9 h 30, encore proposé à 11 h", () => {
    expect(at("07:00", [], [], true)).toBe("09:30 petit_dejeuner");
    expect(at("11:00", [], [], true)).toBe("09:30 petit_dejeuner");
    expect(at("11:31", [], [], true)).toBe("12:30 dejeuner");
  });

  it("séance matinale : tampon jusqu'au départ, puis petit-déjeuner après la séance, même en retard", () => {
    const ride = wo({ id: "ht", title: "Home-Trainer", discipline: "ride", durationMin: 90, startTime: "07:00", date: DAY });
    expect(at("06:50", [ride])).toBe("06:45 tampon");
    expect(at("07:10", [ride])).toBe("08:30 petit_dejeuner");
    expect(at("08:45", [ride])).toBe("08:30 petit_dejeuner");
  });

  it("shaker proposé jusqu'à la fin de la fenêtre post-effort (45 min après la séance)", () => {
    expect(at("11:05", [walk, gym], ["petit_dejeuner"])).toBe("10:35 shaker");
    expect(at("11:06", [walk, gym], ["petit_dejeuner"])).toBe("12:30 dejeuner");
  });

  it("dîner en retard encore proposé, plus rien une fois la journée finie", () => {
    expect(at("20:15")).toBe("19:30 diner");
    expect(at("20:15", [], ["diner"])).toBeNull();
    expect(at("22:00")).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { classifyDay } from "./color";
import { computeDayPlan } from "./dayPlan";
import { planInput, wo } from "./fixtures.test-utils";
import { fuelingText } from "./fuelingText";
import { evaluateSessions, isRunWalk } from "./sessions";
import type { Workout } from "./types";

const kind = (...ws: Workout[]) => classifyDay(evaluateSessions(ws, false)).kind;
const bike = (durationMin: number, over: Partial<Workout> = {}) => wo({ discipline: "ride", durationMin, title: "Home trainer", startTime: "17:00", ...over });
const runWalk = (durationMin: number) => wo({ discipline: "run", durationMin, title: "Marche/course", startTime: "10:30" });
const jog = (durationMin: number, over: Partial<Workout> = {}) => wo({ discipline: "run", durationMin, title: "Footing", startTime: "10:30", ...over });
const hiit = (durationMin = 20) => wo({ discipline: "ride", durationMin, title: "HIIT", startTime: "07:45" });
const swim = (durationMin = 40) => wo({ discipline: "swim", durationMin, title: "Natation", startTime: "18:00" });
const gym = (durationMin = 45) => wo({ discipline: "strength", durationMin, title: "Musculation", startTime: "12:30" });

describe("journée de sport facile", () => {
  it("vélo et HIIT court + nage gardent le déficit ; marche/course : déficit léger depuis le 26 décembre 2026", () => {
    expect([kind(bike(60)), kind(bike(90)), kind(hiit(), swim())]).toEqual(Array(3).fill("vert"));
    expect([kind(runWalk(60)), kind(runWalk(90))]).toEqual(["jaune_force", "jaune_force"]);
    expect(kind(gym(), bike(75))).toBe("jaune_force");
  });
  it("footing continu, Brick, séance longue, dense ou intense : règle habituelle", () => {
    expect(kind(jog(60))).toBe("jaune_endurance");
    expect(kind(bike(95))).toBe("jaune_endurance");
    expect(kind(bike(90, { tssPlanned: 76 }))).toBe("jaune_endurance");
    expect(kind(bike(60, { tssPlanned: 56 }))).toBe("jaune_endurance");
    // HIIT : endurance au-delà de 45 min, déficit léger de 30 à 45 min (28 décembre 2026).
    expect(kind(hiit(46))).toBe("jaune_endurance");
    expect(kind(hiit(30))).toBe("jaune_force");
    expect(kind(wo({ discipline: "ride", durationMin: 70, title: "Brick vélo", startTime: "10:00" }))).toBe("jaune_endurance");
    expect(kind(bike(130))).toBe("rouge");
  });
  it("marche/course reconnue au titre seul, négation comprise", () => {
    expect(isRunWalk({ discipline: "run", title: "Run/Walk 3-1" })).toBe(true);
    expect(isRunWalk({ discipline: "run", title: "Footing sans marche" })).toBe(false);
    expect(kind(jog(60, { description: "10 min de marche pour s'échauffer" }))).toBe("jaune_endurance");
  });

  it("glucides pendant la séance : rappel seulement si le jour passait sous 30 sans eux", () => {
    const fuel = (w: Workout) =>
      computeDayPlan(planInput({ workouts: { yesterday: [], today: [w], tomorrow: [] }, options: { goal: { setting: { mode: "affiner", since: "2026-11-30" }, deficitSteps: 1 } } })).intraFueling;
    expect(fuel(bike(60))).toEqual([]);
    expect(fuelingText(fuel(bike(75))[0]!).energy).toContain("ajoute 180 g de féculents cuits au repas suivant");
    // Séance intense de 75 min : Jaune endurance, il reste de la marge.
    expect(fuelingText(fuel(bike(75, { title: "Seuil 3x10" }))[0]!).energy).toBeNull();
  });

  const days: [string, Workout[]][] = [
    ...[35, 45, 60, 75, 90].map((m): [string, Workout[]] => [`vélo ${m}`, [bike(m)]]),
    ...[30, 45, 60, 75, 90].map((m): [string, Workout[]] => [`marche/course ${m}`, [runWalk(m)]]),
    ...[20, 30, 45, 55, 59, 60, 75, 90].map((m): [string, Workout[]] => [`footing ${m}`, [jog(m)]]),
    ["HIIT", [hiit()]],
    ["HIIT + nage", [hiit(), swim()]],
    ["HIIT + vélo 60", [hiit(), bike(60)]],
    ["muscu", [gym()]],
    ...[60, 90].map((m): [string, Workout[]] => [`muscu + vélo ${m}`, [gym(), bike(m)]]),
    ...[60, 90].map((m): [string, Workout[]] => [`muscu + marche/course ${m}`, [gym(), runWalk(m)]]),
    ...[25, 45, 59, 90].map((m): [string, Workout[]] => [`muscu + footing ${m}`, [gym(), jog(m)]]),
  ];
  it.each(days)("%s : jamais sous 30 kcal/kg, à la maison ou au bureau à vélo, de 0 à 2 crans", (_, today) => {
    for (const deficitSteps of [0, 1, 2])
      for (const today_ of [false, true]) {
        const p = computeDayPlan(planInput({
          office: { yesterday: false, today: today_, tomorrow: false },
          workouts: { yesterday: [], today, tomorrow: [] },
          options: { goal: { setting: { mode: "affiner", since: "2026-11-30" }, deficitSteps } },
        }));
        if (process.env.SHOW) console.log(_, deficitSteps, today_, p.classification.kind, p.targets.energy.plannedEa, p.intakes.filter((i) => i.starch).map((i) => i.starch!.value).join("/"));
        expect.soft(p.targets.energy.plannedEa, `${deficitSteps} ${today_}`).toBeGreaterThanOrEqual(30);
      }
  });
});

import { describe, expect, it } from "vitest";
import { computeDayPlan, type DayPlanInput } from "./dayPlan";
import { rideExtras, weekExtras } from "./courses";
import { officeBag } from "./daySummary";
import { planInput, wo } from "./fixtures.test-utils";
import { bottleOf, fuelingText, rideBananas, SYRUP } from "./fuelingText";
import { toMinutes } from "./time";
import type { Workout } from "./types";

const ride = (durationMin: number, over: Partial<Workout> = {}) => wo({ discipline: "ride", durationMin, title: "Home trainer", startTime: "17:00", ...over });
const hiit = (durationMin = 20) => ride(durationMin, { title: "HIIT", startTime: "12:15" });
const gym = (durationMin: number, over: Partial<Workout> = {}) => wo({ discipline: "strength", durationMin, title: "Haut du corps", startTime: "12:40", ...over });
const day = (today: Workout[], over: Partial<DayPlanInput> = {}, yesterday: Workout[] = []) =>
  computeDayPlan(planInput({ workouts: { yesterday, today, tomorrow: [] }, ...over }));
const starch = (p: ReturnType<typeof day>) => ["dejeuner", "diner"].map((k) => p.intakes.find((i) => i.kind === k)?.starch?.value);
const snackAt = (p: ReturnType<typeof day>) => p.intakes.find((i) => i.kind === "collation")?.time;
const office = { office: { yesterday: true, today: true, tomorrow: true } };

describe("HIIT court et musculation le même jour", () => {
  it("20 min de HIIT et 25 min de haut du corps : déficit léger, 160 g ou plus midi et soir, au bureau comme à la maison", () => {
    for (const over of [{}, office, { ...office, commute: "voiture" as const }]) {
      const p = day([hiit(), gym(25)], over);
      expect(p.classification.kind).toBe("jaune_force");
      expect(p.targets.energy.deficitKcal).toEqual([100, 150]);
      for (const g of starch(p)) expect(g).toBeGreaterThanOrEqual(160);
    }
  });
  it("avec un cran de déficit en plus : encore 160 g", () => {
    const p = day([hiit(), gym(25)], { options: { goal: { setting: { mode: "affiner", since: "2026-11-01" }, deficitSteps: 1 } } });
    expect(starch(p)).toEqual([160, 160]);
  });
  it("chacun seul, ou l'un des deux zappé : Jour Vert comme avant", () => {
    expect(day([hiit()]).classification.kind).toBe("vert");
    expect(day([gym(25)]).classification.kind).toBe("vert");
    expect(day([hiit(), gym(25, { status: "skipped" })]).classification.kind).toBe("vert");
    expect(day([ride(20), gym(25)]).classification.kind).toBe("vert");
  });
});

describe("lendemain d'un vélo de 2 h ou plus", () => {
  it("jour de repos : déficit léger, 200 g midi et soir, 160 g avec un cran", () => {
    const p = day([], {}, [ride(120)]);
    expect(p.classification.kind).toBe("jaune_force");
    expect(p.classification.reasons).toContain("Lendemain d'un vélo de 2 h ou plus");
    expect(p.targets.energy.deficitKcal).toEqual([100, 150]);
    expect(starch(p)).toEqual([200, 200]);
    const step = day([], { options: { goal: { setting: { mode: "affiner", since: "2026-11-01" }, deficitSteps: 1 } } }, [ride(120)]);
    expect(starch(step)).toEqual([160, 160]);
  });
  it("musculation ce jour-là : même déficit léger ; vélo dur ou Jour Rouge : toujours aucun déficit", () => {
    expect(day([gym(45)], {}, [ride(150)]).classification.kind).toBe("jaune_force");
    expect(day([ride(60, { title: "Vélo tempo" })], {}, [ride(150)]).classification.kind).toBe("jaune_endurance");
    expect(day([ride(150)], {}, [ride(150)]).classification.kind).toBe("rouge");
  });
  it("sortie plus courte, zappée, vélotaf ou longue marche la veille : rien ne change", () => {
    expect(day([], {}, [ride(119)]).classification.kind).toBe("vert");
    expect(day([], {}, [ride(150, { status: "skipped" })]).classification.kind).toBe("vert");
    expect(day([], {}, [ride(150, { title: "Vélotaf" })]).classification.kind).toBe("vert");
    expect(day([], {}, [wo({ discipline: "walk", durationMin: 150 })]).classification.kind).toBe("vert");
  });
});

describe("collation avant un cardio de fin d'après-midi", () => {
  it("vélo à 17h00 : 15h30, sans en-cas en plus", () => {
    for (const over of [{}, office]) {
      const p = day([ride(60)], over);
      expect(snackAt(p)).toBe("15:30");
      expect(p.intakes.filter((i) => i.kind === "tampon_seance")).toEqual([]);
    }
  });
  it("jamais moins de 3 h après le déjeuner, ni moins de 3 h avant le dîner", () => {
    for (let m = 15 * 60 + 30; m <= 19 * 60; m += 15) {
      const p = day([ride(60, { startTime: `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}` })]);
      const at = (k: string) => toMinutes(p.intakes.find((i) => i.kind === k)!.time);
      if (at("collation") < m) expect(at("collation") - at("dejeuner"), `${m}`).toBeGreaterThanOrEqual(m < 16 * 60 ? 60 : 180);
      expect(at("diner") - at("collation"), `${m}`).toBeGreaterThanOrEqual(180);
    }
  });
  it("vélo plus tard, musculation, ou collation déplacée à la main : heure inchangée", () => {
    const usual = snackAt(day([]));
    expect(snackAt(day([ride(60, { startTime: "18:30" })]))).toBe(usual);
    expect(snackAt(day([gym(45, { startTime: "17:00" })]))).toBe(usual);
  });
});

describe("glucides pendant l'effort : 40 g par heure, 60 g à partir de 2 h de vélo", () => {
  const fuel = (...ws: Workout[]) => day(ws).intraFueling[0]!;
  it("1 h : rien ; 1 h 15 et 1 h 45 : la gourde seule, à 40 g par heure", () => {
    expect(day([ride(60)]).intraFueling).toEqual([]);
    for (const min of [75, 105]) {
      expect(rideBananas(fuel(ride(min)))).toBe(0);
      expect(fuelingText(fuel(ride(min))).bottle).not.toContain("banane");
    }
  });
  it("de 2 h à 5 h : environ 60 g par heure, avec la même gourde", () => {
    for (let min = 120; min <= 300; min += 15) {
      const f = fuel(ride(min, { startTime: "10:00" }));
      const b = bottleOf(f);
      const perHour = ((b.count * b.syrupTbsp * SYRUP.spoonCarbsG + rideBananas(f) * 25) / min) * 60;
      expect(perHour, `${min}`).toBeGreaterThanOrEqual(52);
      expect(perHour, `${min}`).toBeLessThanOrEqual(68);
      expect(b).toEqual(bottleOf({ ...f, longRideMin: undefined }));
    }
  });
  it("3 h : la consigne, les courses et le sac disent les mêmes 2 bananes", () => {
    const p = day([ride(180, { startTime: "10:00" })], office);
    expect(fuelingText(p.intraFueling[0]!).bottle).toContain("Mange aussi 2 bananes, par petits morceaux.");
    expect(rideExtras(p)).toEqual([{ name: "banane", quantity: 2, unit: "piece" }]);
    expect(officeBag(p, {}).some((t) => t.endsWith("2 bananes"))).toBe(true);
    expect(weekExtras([{ plan: p, recipes: {} }]).find((x) => x.name === "banane")).toMatchObject({ quantity: 2, source: "Pendant les longues sorties vélo : 2" });
  });
  it("longue marche ou compétition : pas de bananes ajoutées", () => {
    expect(rideBananas(fuel(wo({ discipline: "walk", durationMin: 180, startTime: "10:00" })))).toBe(0);
    expect(rideBananas(fuel(ride(180, { startTime: "10:00", isRace: true })))).toBe(0);
  });
  it("l'énergie du jour compte toujours 40 g par heure : les repas ne baissent pas", () => {
    expect(day([ride(180, { startTime: "10:00" })]).targets.effortCarbsG[0]).toBe(120);
  });
});

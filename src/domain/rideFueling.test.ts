import { describe, expect, it } from "vitest";
import { computeDayPlan, type DayPlanInput } from "./dayPlan";
import { rideExtras, weekExtras } from "./courses";
import { officeBag } from "./daySummary";
import { planInput, wo } from "./fixtures.test-utils";
import { fuelingText, rideBananas, rideDrink } from "./fuelingText";
import { addDays, toMinutes } from "./time";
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
  it("de 2 h à 5 h : 50 à 62 g par heure, bananes comprises", () => {
    for (let min = 120; min <= 300; min += 15) {
      const f = fuel(ride(min, { startTime: "10:00" }));
      const perHour = ((rideDrink(f)!.carbsG + rideBananas(f) * 25) / min) * 60;
      expect(perHour, `${min}`).toBeGreaterThanOrEqual(50);
      expect(perHour, `${min}`).toBeLessThanOrEqual(62);
    }
  });
  it("3 h : total de glucides et d'eau, bananes en plus ; courses et sac disent pareil, sans sirop", () => {
    const p = day([ride(180, { startTime: "10:00" })], office);
    expect(fuelingText(p.intraFueling[0]!).bottle).toBe("Bois tes gourdes : 120 g de glucides de Maurten dans 1,5 L d'eau en tout. Mange 2 bananes en plus, par petits morceaux.");
    expect(fuelingText(p.intraFueling[0]!).why).toContain("cela fait 170 g");
    expect(rideExtras(p)).toEqual([{ name: "banane", quantity: 2, unit: "piece" }]);
    const bag = officeBag(p, {});
    expect(bag.some((t) => t.endsWith("2 bananes"))).toBe(true);
    expect(bag.some((t) => t.includes("120 g de glucides de Maurten"))).toBe(true);
    const extras = weekExtras([{ plan: p, recipes: {} }]);
    expect(extras.find((x) => x.name === "banane")).toMatchObject({ quantity: 2, source: "Pendant les longues sorties vélo : 2" });
    expect(extras.find((x) => x.name.startsWith("Maurten"))).toMatchObject({ quantity: 120, pantry: true });
    expect([...bag, ...extras.map((x) => x.name)].some((t) => t.includes("sirop"))).toBe(false);
  });
  it("2 h : 80 g dans 1 L et 1 banane", () => {
    const f = fuel(ride(120, { startTime: "10:00" }));
    expect([rideDrink(f), rideBananas(f)]).toEqual([{ carbsG: 80, waterMl: 1000 }, 1]);
  });
  it("longue marche ou compétition : pas de bananes ajoutées", () => {
    expect(rideBananas(fuel(wo({ discipline: "walk", durationMin: 180, startTime: "10:00" })))).toBe(0);
    expect(rideBananas(fuel(ride(180, { startTime: "10:00", isRace: true })))).toBe(0);
  });
  it("l'énergie du jour compte toujours 40 g par heure : les repas ne baissent pas", () => {
    expect(day([ride(180, { startTime: "10:00" })]).targets.effortCarbsG[0]).toBe(120);
  });
});

describe("jours de course à pied", () => {
  const run = (durationMin: number, over: Partial<Workout> = {}) => wo({ discipline: "run", durationMin, title: "Marche/course", startTime: "12:00", ...over });
  it("marche/course : déficit léger ; footing d'au moins 50 TSS : aucun déficit ; petite course ou marche : comme avant", () => {
    const p = day([run(50)]);
    expect(p.classification).toMatchObject({ kind: "jaune_force", light: "course" });
    expect(starch(p)).toEqual([200, 200]);
    expect(day([run(70, { title: "Footing" })]).classification.kind).toBe("jaune_endurance");
    expect(day([run(25)]).classification.kind).toBe("vert");
    expect(day([wo({ discipline: "walk", durationMin: 60 })]).classification.kind).toBe("vert");
  });
  it("mauvaise nuit : le déficit s'arrête toujours ce jour-là, sauf un jour de vraie musculation", () => {
    const tired = { options: { badNight: true, goal: { setting: { mode: "affiner" as const, since: "2026-11-01" }, deficitSteps: 1 } } };
    for (const p of [day([run(50)], tired), day([], tired, [ride(120)]), day([hiit(), gym(25)], tired)]) {
      expect(p.recovery.maintenance).toBe(true);
      expect(p.targets.energy.deficitKcal).toEqual([0, 0]);
      expect(starch(p)).toEqual([200, 250]);
    }
    expect(day([gym(45)], tired).targets.energy.deficitKcal[0]).toBeGreaterThan(0);
  });
});

describe("les règles suivent les séances, jamais le jour de la semaine", () => {
  const on = (date: string, today: Workout[], yesterday: Workout[] = [], atOffice = false) =>
    day(today.map((w) => ({ ...w, date })), { date, now: { date, time: "05:00" }, office: { yesterday: atOffice, today: atOffice, tomorrow: atOffice } }, yesterday);
  const run = (over: Partial<Workout> = {}) => wo({ discipline: "run", durationMin: 50, title: "Marche/course", startTime: "12:00", ...over });
  const week = Array.from({ length: 7 }, (_, k) => addDays("2027-01-11", k));
  it("du lundi au dimanche, au bureau et à la maison : prévue elle compte, annulée elle ne compte plus", () => {
    for (const date of week)
      for (const atOffice of [false, true]) {
        const label = `${date} ${atOffice}`;
        const off = { status: "skipped" as const };
        expect(on(date, [hiit(), gym(25)], [], atOffice).classification.kind, label).toBe("jaune_force");
        expect(on(date, [run()], [], atOffice).classification.kind, label).toBe("jaune_force");
        expect(on(date, [], [ride(120)], atOffice).classification.kind, label).toBe("jaune_force");
        expect(on(date, [run(off)], [], atOffice).classification.kind, label).toBe("vert");
        expect(on(date, [{ ...hiit(), ...off }, gym(25)], [], atOffice).classification.kind, label).toBe("vert");
        expect(on(date, [], [ride(120, off)], atOffice).classification.kind, label).toBe("vert");
        // Séance déplacée : le jour quitté redevient Vert.
        expect(on(date, [], [], atOffice).classification.kind, label).toBe("vert");
      }
  });
  it("autant d'énergie qu'avant le déficit léger (à 10 g de féculents près) : course au bureau, normale ou après une mauvaise nuit", () => {
    const goal = { setting: { mode: "affiner" as const, since: "2026-11-01" }, deficitSteps: 1 };
    // Quantités de la version d'avant (Jour Vert) : 220 g midi et soir, 220 et 270 g après une mauvaise nuit.
    const at = (badNight: boolean) => starch(day([run()], { ...office, options: { badNight, goal } }));
    expect(at(false)[0]).toBeGreaterThanOrEqual(210);
    expect(at(true)[0]).toBeGreaterThanOrEqual(210);
    expect(at(true)[1]).toBeGreaterThanOrEqual(260);
  });
  it("collation : 1 h 15 à 2 h 15 avant un vélo de 16h45 à 18h00, tous les jours, et l'heure habituelle s'il est annulé", () => {
    for (const date of week)
      for (const atOffice of [false, true])
        for (const startTime of ["16:45", "17:00", "17:15", "17:30", "17:45", "18:00"]) {
          const label = `${date} ${atOffice} ${startTime}`;
          const at = snackAt(on(date, [ride(60, { startTime })], [], atOffice))!;
          const gap = toMinutes(startTime) - toMinutes(at);
          expect(gap, label).toBeGreaterThanOrEqual(75);
          expect(gap, label).toBeLessThanOrEqual(135);
          expect(snackAt(on(date, [ride(60, { startTime, status: "skipped" })], [], atOffice)), label).toBe(snackAt(on(date, [], [], atOffice)));
        }
  });
});

describe("HIIT de 30 à 45 min, échauffement compris", () => {
  const step = { options: { goal: { setting: { mode: "affiner" as const, since: "2026-11-01" }, deficitSteps: 1 } } };
  const load = (tssPlanned: number, min: number, over: Partial<Workout> = {}) => ride(min, { title: "KEY: HIIT vélo", startTime: "07:00", tssPlanned, ...over });
  it("déficit léger, 160 g avec un cran, sans gourde ni dîner renforcé la veille ; énergie jamais sous 31", () => {
    for (const w of [load(32, 30), load(35, 35), load(42, 45)])
      for (const over of [step, { ...step, ...office }]) {
        const p = day([w], over);
        expect(p.classification).toMatchObject({ kind: "jaune_force", light: "hiit" });
        expect(p.classification.reasons).toEqual([`HIIT ${w.durationMin} min`]);
        for (const g of starch(p)) expect(g).toBeGreaterThanOrEqual(160);
        expect(p.targets.energy.deficitKcal[1]).toBeGreaterThan(0);
        expect(p.targets.energy.plannedEa).toBeGreaterThanOrEqual(31);
        expect(p.intraFueling).toEqual([]);
        expect(computeDayPlan(planInput({ workouts: { yesterday: [], today: [], tomorrow: [{ ...w, date: "2026-12-02" }] } })).j1.active).toBe(false);
      }
  });
  it("avec 20 min de haut du corps juste après : même jour, que le HIIT dure 20 ou 35 min", () => {
    const upper = gym(20, { startTime: "07:45", tssPlanned: 13 });
    for (const w of [load(23, 20), load(25, 21), load(35, 35)])
      for (const over of [step, { ...step, ...office }]) {
        const p = day([w, upper], over);
        expect(p.classification).toMatchObject({ kind: "jaune_force", light: "hiit" });
        for (const g of starch(p)) expect(g).toBeGreaterThanOrEqual(160);
      }
  });
  it("trop long, trop chargé, autre séance dure, course ou compétition : toujours une séance d'endurance", () => {
    for (const w of [load(45, 46), load(50, 40), load(35, 35, { title: "Vélo VO2" }), load(35, 35, { discipline: "run" }), load(20, 20, { isRace: true })])
      expect(day([w]).classification.kind).toBe("jaune_endurance");
  });
});

describe("marche rapide", () => {
  const swim = (durationMin: number, tssPlanned: number) => wo({ discipline: "swim", title: "Natation", durationMin, startTime: "10:00", tssPlanned });
  const walk = (durationMin: number, tssPlanned: number, over: Partial<Workout> = {}) => wo({ discipline: "walk", title: "Marche rapide", durationMin, startTime: "11:15", tssPlanned, ...over });
  const eve = (w: Workout[]) => computeDayPlan(planInput({ workouts: { yesterday: [], today: [], tomorrow: w.map((x) => ({ ...x, date: "2026-12-02" })) } })).j1.active;
  it("ne fait pas un Jour Rouge par sa durée, ni un dîner renforcé la veille ; pas de gourde jusqu'à 2 h", () => {
    for (const w of [[swim(45, 32), walk(90, 38)], [swim(60, 35), walk(120, 44)]]) {
      const p = day(w);
      expect(p.classification.kind).toBe("jaune_endurance");
      expect(p.intraFueling).toEqual([]);
      expect(p.targets.energy.plannedEa).toBeGreaterThanOrEqual(32);
      expect(eve(w)).toBe(false);
    }
    expect(day([walk(150, 63)]).intraFueling).toHaveLength(1);
  });
  it("les vraies grosses journées restent Rouges, et une randonnée ne change pas", () => {
    expect(day([swim(135, 90), walk(90, 38)]).classification.kind).toBe("rouge");
    expect(day([swim(90, 80), walk(90, 40)]).classification.kind).toBe("rouge");
    const hike = [walk(150, 100, { title: "Randonnée" })];
    expect(day(hike).classification.kind).toBe("rouge");
    expect(eve(hike)).toBe(true);
  });
});

describe("lendemain d'un vélo de 3 h ou plus : aucun déficit", () => {
  const step = { options: { goal: { setting: { mode: "affiner" as const, since: "2026-11-01" }, deficitSteps: 1 } } };
  it("repos ou musculation : ni déficit ni cran, 200 g ; 2 h : déficit léger comme avant", () => {
    for (const today of [[], [gym(45)]]) {
      const p = day(today, step, [ride(180)]);
      expect(p.targets.energy.deficitKcal).toEqual([0, 0]);
      expect(p.targets.energy.afterLongestRide).toBe(true);
      expect(starch(p)).toEqual([200, 200]);
      expect(day(today, step, [ride(179)]).targets.energy.deficitKcal[1]).toBeGreaterThan(0);
    }
    expect(day([], step, [ride(240, { status: "skipped" })]).targets.energy.deficitKcal[1]).toBeGreaterThan(0);
  });
});

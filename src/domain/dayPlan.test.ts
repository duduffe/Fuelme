import { describe, expect, it } from "vitest";
import { computeDayPlan, dinnerSignature, intakeLogKeys, logKeyKind, type DayPlan } from "./dayPlan";
import { planInput, wo } from "./fixtures.test-utils";
import type { Workout } from "./types";

const intake = (p: DayPlan, kind: string) => p.intakes.find((i) => i.kind === kind);
const kinds = (p: DayPlan) => p.intakes.map((i) => `${i.time} ${i.kind}`);

describe("plan du jour — structure", () => {
  it("jour Vert télétravail sans séance : 4 prises, féculents 110 g midi et soir, pas de tampon", () => {
    const p = computeDayPlan(planInput());
    expect(kinds(p)).toEqual(["07:50 petit_dejeuner", "12:30 dejeuner", "16:30 collation", "19:30 diner"]);
    expect(intake(p, "dejeuner")?.starch).toMatchObject({ value: 110, range: [100, 120], color: "vert" });
    expect(intake(p, "diner")?.starch?.value).toBe(110);
    expect(intake(p, "petit_dejeuner")?.starch).toBeNull();
    expect(intake(p, "collation")?.protein.value).toBe(40);
    expect(intake(p, "dejeuner")?.protein.value).toBe(40);
    expect(p.classification.kind).toBe("vert");
    expect(p.targets).toMatchObject({ proteinG: [160, 175], plateCarbsG: [150, 180], fatG: [60, 65], effortCarbsG: [0, 0], energy: { deficitKcal: [450, 450], ea: [33, 38] } });
  });

  it("protéines planifiées dans la cible 160–175 g", () => {
    const p = computeDayPlan(planInput());
    const total = p.intakes.reduce((s, i) => s + i.protein.value, 0);
    expect(total).toBeGreaterThanOrEqual(160);
    expect(total).toBeLessThanOrEqual(175);
  });

  it("jour de Bureau : pas de tampon avant le vélotaf, petit-déj au bureau, goûter pré-côte, boîtes bureau", () => {
    const p = computeDayPlan(planInput({ office: { yesterday: false, today: true, tomorrow: false } }));
    expect(kinds(p)).toEqual(["08:20 petit_dejeuner", "12:30 dejeuner", "16:30 collation", "19:30 diner"]);
    expect(intake(p, "collation")?.notes.join()).toContain("pré-côte");
    expect(intake(p, "petit_dejeuner")?.officeFriendlyRequired).toBe(true);
    expect(intake(p, "dejeuner")?.officeFriendlyRequired).toBe(true);
    expect(intake(p, "collation")?.officeFriendlyRequired).toBe(true);
    expect(intake(p, "diner")?.officeFriendlyRequired).toBe(false);
  });

  it("Jaune endurance : 280 g de féculents ; Rouge : 300 g", () => {
    const jaune = computeDayPlan(planInput({ workouts: { yesterday: [], today: [wo({ discipline: "ride", durationMin: 60, tssPlanned: 70, startTime: "17:00" })], tomorrow: [] } }));
    expect(jaune.classification).toMatchObject({ color: "jaune", kind: "jaune_endurance" });
    expect(intake(jaune, "dejeuner")?.starch?.value).toBe(280);
    expect(jaune.targets).toMatchObject({ plateCarbsG: [260, 300], fatG: [65, 70], energy: { deficitKcal: [0, 0] } });
    const rouge = computeDayPlan(planInput({ workouts: { yesterday: [], today: [wo({ discipline: "ride", durationMin: 150, tssPlanned: 140, startTime: "09:00" })], tomorrow: [] } }));
    expect(intake(rouge, "dejeuner")?.starch?.value).toBe(300);
    expect(rouge.targets).toMatchObject({ plateCarbsG: [295, 325], fatG: [70, 80], energy: { deficitKcal: [0, 0] } });
  });
});

describe("type de journée : Jaune musculation ou Jaune endurance (17 décembre 2026)", () => {
  const office = { yesterday: false, today: true, tomorrow: false };
  const gym = (p: Partial<Workout> = {}) => wo({ id: "gym", discipline: "strength", durationMin: 45, startTime: "12:30", ...p });
  it("musculation seule en télétravail → Jaune musculation : 200 g de féculents, 200–240 g de glucides, déficit 100–150 kcal", () => {
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [gym()], tomorrow: [] } }));
    expect(p.classification).toMatchObject({ color: "jaune", kind: "jaune_force" });
    expect(intake(p, "dejeuner")?.starch).toMatchObject({ value: 200, range: [180, 220], color: "jaune" });
    expect(intake(p, "diner")?.starch?.value).toBe(200);
    expect(p.targets).toMatchObject({ plateCarbsG: [200, 240], fatG: [60, 70], energy: { deficitKcal: [100, 150], ea: [40, 42] } });
  });
  it("musculation + vélotaf tranquille : pas de bonus (« je vais vraiment doucement », 17 décembre 2026), 200 g par repas", () => {
    const p = computeDayPlan(planInput({ office, workouts: { yesterday: [], today: [gym()], tomorrow: [] } }));
    expect(p.classification.kind).toBe("jaune_force");
    expect(intake(p, "dejeuner")?.starch).toMatchObject({ value: 200, range: [180, 220] });
    expect(intake(p, "diner")?.starch?.value).toBe(200);
    expect(p.targets.plateCarbsG).toEqual([200, 240]);
    expect(p.targets.energy.plannedEa).toBeGreaterThanOrEqual(32);
    // En voiture : pareil.
    const car = computeDayPlan(planInput({ office, commute: "voiture", workouts: { yesterday: [], today: [gym()], tomorrow: [] } }));
    expect(intake(car, "dejeuner")?.starch?.value).toBe(200);
    expect(car.targets.plateCarbsG).toEqual([200, 240]);
  });
  it("le vélotaf seul ne fait pas un Jour Jaune ni d'appoint : 50 min tranquilles à 4 kcal/min", () => {
    const p = computeDayPlan(planInput({ office }));
    expect(p.classification.kind).toBe("vert");
    expect(intake(p, "dejeuner")?.starch?.value).toBe(110);
    expect(p.targets.energy.plannedEa).toBeGreaterThanOrEqual(32);
    expect(p.targets.energy.deficitKcal).toEqual([450, 450]);
  });
  it("plancher d'énergie : un Jour Vert avec 1 h de course facile reçoit des féculents en plus, jamais sous 32", () => {
    const run = wo({ discipline: "run", durationMin: 60, tssPlanned: 45, startTime: "17:30" });
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [run], tomorrow: [] } }));
    expect(p.classification.kind).toBe("vert");
    expect(intake(p, "dejeuner")?.starch?.value).toBeGreaterThan(110);
    expect(intake(p, "dejeuner")?.notes.join()).toContain("féculents midi et soir");
    expect(p.targets.energy.plannedEa).toBeGreaterThanOrEqual(32);
    expect(p.targets.plateCarbsG[0]).toBeGreaterThan(150);
    // Sans séance, pas d'appoint.
    const rest = computeDayPlan(planInput());
    expect(intake(rest, "dejeuner")?.starch?.value).toBe(110);
    expect(rest.targets.energy.plannedEa).toBeGreaterThanOrEqual(35);
  });
  it.each([
    ["marche de 60 min", wo({ discipline: "walk", durationMin: 60, title: "Marche", startTime: "10:30" })],
    ["marche de 75 min", wo({ discipline: "walk", durationMin: 75, title: "Marche", startTime: "10:30" })],
    ["home trainer facile de 60 min", wo({ discipline: "ride", durationMin: 60, title: "Home trainer facile", startTime: "17:30" })],
  ])("%s sans TSS : le déficit reste, jamais sous 30 kcal/kg, même avec 1 ou 2 crans", (_, session) => {
    for (const deficitSteps of [0, 1, 2]) {
      const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [session], tomorrow: [] }, options: { goal: { setting: { mode: "affiner", since: "2026-11-30" }, deficitSteps } } }));
      expect(p.classification.kind).toBe("vert");
      expect(p.targets.energy.deficitKcal[0]).toBeGreaterThan(0);
      expect(p.targets.energy.plannedEa).toBeGreaterThanOrEqual(30);
    }
  });
  it("musculation + séance d'endurance le même jour → Jaune endurance (pas de déficit)", () => {
    const ride = wo({ id: "r", discipline: "ride", durationMin: 60, tssPlanned: 60, startTime: "17:00" });
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [gym(), ride], tomorrow: [] } }));
    expect(p.classification.kind).toBe("jaune_endurance");
    expect(intake(p, "dejeuner")?.starch?.value).toBe(280);
    expect(p.targets.energy.deficitKcal).toEqual([0, 0]);
  });
  it("course intense courte (TSS < 50) → Jaune endurance", () => {
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [wo({ discipline: "run", durationMin: 35, tssPlanned: 40, startTime: "17:00", title: "VMA 10x30/30" })], tomorrow: [] } }));
    expect(p.classification.kind).toBe("jaune_endurance");
  });
  it("Jaune musculation la veille d'une sortie longue : dîner monté en Rouge, pas de déficit", () => {
    const long = wo({ id: "l", date: "2026-12-02", discipline: "ride", durationMin: 150, tssPlanned: 130, startTime: "09:00" });
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [gym()], tomorrow: [long] } }));
    expect(p.dinnerColor).toBe("rouge");
    expect(intake(p, "dejeuner")?.starch?.value).toBe(200);
    expect(intake(p, "diner")?.starch?.value).toBe(300);
    // (300 − 200) × 0,28 = 28 g de plus au dîner.
    expect(p.targets.plateCarbsG).toEqual([228, 268]);
    expect(p.targets.energy.deficitKcal).toEqual([0, 0]);
  });
});

describe("tampon, post-effort, fueling", () => {
  it("Home-Trainer 6h00 avant le petit-déj → tampon 05h45 + petit-déj en fenêtre post-effort", () => {
    const ht = wo({ discipline: "ride", durationMin: 60, startTime: "06:00", tssPlanned: 60 });
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [ht], tomorrow: [] } }));
    expect(intake(p, "tampon")?.time).toBe("05:45");
    expect(intake(p, "petit_dejeuner")?.postEffort).toBe(true);
    expect(intake(p, "shaker")).toBeUndefined();
  });

  it("séance sans heure → supposée à 10h30, jamais à 6h00 : aucune prise avant le petit-déjeuner", () => {
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [wo({ discipline: "swim", durationMin: 45, tssPlanned: 40 })], tomorrow: [] } }));
    expect(p.sessions[0]).toMatchObject({ start: "10:30", end: "11:15" });
    expect(intake(p, "tampon")).toBeUndefined();
    expect(p.intakes[0]).toMatchObject({ kind: "petit_dejeuner", time: "07:50" });
    expect(intake(p, "petit_dejeuner")?.postEffort).toBeFalsy();
    expect(p.intakes.every((i) => i.time >= "07:50")).toBe(true);
    expect(p.untimed).toEqual({ today: [{ title: "Séance", start: "10:30" }], tomorrow: [] });
  });
  it("moment « Matin » choisi par l'Athlète → 6h00, tampon 05h45 (son choix, plus une supposition)", () => {
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [wo({ discipline: "swim", durationMin: 45, tssPlanned: 40, timingOverride: "matin" })], tomorrow: [] } }));
    expect(intake(p, "tampon")?.time).toBe("05:45");
    expect(p.untimed?.today).toEqual([]);
  });

  it("repas trop éloigné de la fin de séance → shaker à fin + 15 min", () => {
    const w = wo({ discipline: "run", durationMin: 50, startTime: "14:00", tssPlanned: 45 });
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [w], tomorrow: [] } }));
    expect(intake(p, "shaker")).toMatchObject({ time: "15:05", workoutId: w.id, postEffort: true });
  });

  it("la musculation déclenche aussi la fenêtre post-effort, pas le vélotaf", () => {
    const gym = wo({ discipline: "strength", durationMin: 45, startTime: "14:00" });
    const commute = wo({ discipline: "ride", durationMin: 25, startTime: "07:15" });
    const p = computeDayPlan(planInput({
      office: { yesterday: false, today: true, tomorrow: false },
      workouts: { yesterday: [], today: [gym, commute], tomorrow: [] },
    }));
    expect(p.intakes.filter((i) => i.kind === "shaker").map((i) => i.workoutId)).toEqual([gym.id]);
    // Musculation ≥ 30 min : Jour Jaune (le vélotaf, lui, ne change pas la couleur).
    expect(p.classification.color).toBe("jaune");
  });

  it("fueling intra-effort au-delà de 60 min : 40–60 g/h, sodium 500–750 mg/L", () => {
    const w = wo({ discipline: "ride", durationMin: 90, startTime: "10:00", tssPlanned: 70 });
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [w], tomorrow: [] } }));
    expect(p.intraFueling).toEqual([
      { workoutId: w.id, title: w.title, carbsPerHour: [40, 60], sodiumMgPerL: [500, 750], totalCarbsG: [60, 90], durationMin: 90, neededForEnergy: true },
    ]);
    expect(p.targets.effortCarbsG).toEqual([60, 90]);
  });

  it("fueling : 3 cas seulement (> 60 min, intense ≥ 45 min, vélo enchaîné natation), jamais une séance facile courte même en Rouge", () => {
    const short = wo({ discipline: "ride", durationMin: 60, startTime: "10:00", tssPlanned: 70 });
    expect(computeDayPlan(planInput({ workouts: { yesterday: [], today: [short], tomorrow: [] } })).intraFueling).toHaveLength(0);
    const red = [short, wo({ discipline: "run", durationMin: 50, startTime: "17:00", tssPlanned: 60 })];
    const pRed = computeDayPlan(planInput({ workouts: { yesterday: [], today: red, tomorrow: [] } }));
    expect(pRed.classification.color).toBe("rouge");
    expect(pRed.intraFueling).toHaveLength(0);
    const vma = wo({ discipline: "run", durationMin: 45, startTime: "17:00", title: "VMA 10x400", tssPlanned: 55 });
    expect(computeDayPlan(planInput({ workouts: { yesterday: [], today: [vma], tomorrow: [] } })).intraFueling).toHaveLength(1);
    const chain = [wo({ discipline: "ride", durationMin: 45, startTime: "17:00", tssPlanned: 35 }), wo({ discipline: "swim", durationMin: 40, startTime: "18:00", tssPlanned: 30 })];
    const pc = computeDayPlan(planInput({ workouts: { yesterday: [], today: chain, tomorrow: [] } }));
    expect(pc.intraFueling.map((f) => f.totalCarbsG)).toEqual([[30, 45]]);
  });
});

describe("séance zappée — recalcul instantané", () => {
  const ride: Workout = wo({ id: "z", discipline: "ride", durationMin: 60, startTime: "06:30", tssPlanned: 70 });

  it("Jaune → Vert, tampon et post-effort supprimés, féculents recalculés", () => {
    const before = computeDayPlan(planInput({ workouts: { yesterday: [], today: [ride], tomorrow: [] } }));
    expect(before.classification.color).toBe("jaune");
    expect(intake(before, "tampon")).toBeDefined();
    expect(intake(before, "petit_dejeuner")?.postEffort).toBe(true);
    expect(intake(before, "dejeuner")?.starch?.value).toBe(280);

    const after = computeDayPlan(planInput({ workouts: { yesterday: [], today: [{ ...ride, status: "skipped" }], tomorrow: [] } }));
    expect(after.classification.color).toBe("vert");
    expect(intake(after, "tampon")).toBeUndefined();
    expect(intake(after, "petit_dejeuner")?.postEffort).toBe(false);
    expect(intake(after, "dejeuner")?.starch?.value).toBe(110);
    expect(intake(after, "diner")?.starch?.value).toBe(110);
  });

  it("les repas déjà passés sont marqués verrouillés", () => {
    const p = computeDayPlan(planInput({ now: { date: "2026-12-01", time: "13:00" } }));
    expect(p.intakes.filter((i) => i.locked).map((i) => i.kind)).toEqual(["petit_dejeuner", "dejeuner"]);
  });
});

describe("anticipation J-1 dans le plan", () => {
  const tomorrowVO2 = (p: Partial<Workout> = {}) =>
    wo({ id: "t", date: "2026-12-02", discipline: "ride", durationMin: 60, startTime: "06:00", tssPlanned: 75, title: "VO2 5x4", ...p });

  it("dîner monte d'un cran (Vert → Jaune) avec légumes cuits ; le déjeuner ne bouge pas", () => {
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [], tomorrow: [tomorrowVO2()] } }));
    expect(p.j1.active).toBe(true);
    expect(p.lunchColor).toBe("vert");
    expect(p.dinnerColor).toBe("jaune");
    expect(intake(p, "diner")).toMatchObject({ cookedVegInsteadOfRaw: true, starch: { value: 280, color: "jaune" } });
    expect(intake(p, "dejeuner")?.starch?.value).toBe(110);
    // Veille d'une grosse séance : pas de déficit.
    expect(p.targets.energy.deficitKcal).toEqual([0, 0]);
  });

  it("zap de la séance de demain à 18h00 → anticipation annulée, empreinte du dîner modifiée (alerte Conjoint)", () => {
    const before = computeDayPlan(planInput({ workouts: { yesterday: [], today: [], tomorrow: [tomorrowVO2()] } }));
    const after = computeDayPlan(planInput({
      now: { date: "2026-12-01", time: "18:00" },
      workouts: { yesterday: [], today: [], tomorrow: [tomorrowVO2({ status: "skipped", skippedAt: { date: "2026-12-01", time: "18:00" } })] },
    }));
    expect(after.j1.active).toBe(false);
    expect(intake(after, "diner")?.starch?.value).toBe(110);
    expect(dinnerSignature(after)).not.toBe(dinnerSignature(before));
  });

  it("zap après 19h00 → dîner inchangé, aucune alerte Conjoint", () => {
    const before = computeDayPlan(planInput({ workouts: { yesterday: [], today: [], tomorrow: [tomorrowVO2()] } }));
    const after = computeDayPlan(planInput({
      now: { date: "2026-12-01", time: "19:15" },
      workouts: { yesterday: [], today: [], tomorrow: [tomorrowVO2({ status: "skipped", skippedAt: { date: "2026-12-01", time: "19:15" } })] },
    }));
    expect(dinnerSignature(after)).toBe(dinnerSignature(before));
  });

  it("un changement hors dîner ne change pas l'empreinte Conjoint", () => {
    const morning = wo({ discipline: "ride", durationMin: 45, startTime: "06:00", tssPlanned: 40 });
    const a = computeDayPlan(planInput({ workouts: { yesterday: [], today: [morning], tomorrow: [] } }));
    const b = computeDayPlan(planInput({ workouts: { yesterday: [], today: [{ ...morning, status: "skipped" }], tomorrow: [] } }));
    expect(dinnerSignature(a)).toBe(dinnerSignature(b));
  });
});

describe("lipides allégés avant grosse séance (Jour Rouge)", () => {
  it("séance tardive → déjeuner allégé, dîner normal", () => {
    const w = wo({ discipline: "ride", durationMin: 150, startTime: "17:00", tssPlanned: 130 });
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [w], tomorrow: [] } }));
    expect(intake(p, "dejeuner")?.lowFat).toBe(true);
    expect(intake(p, "petit_dejeuner")?.lowFat).toBe(false);
    expect(intake(p, "diner")?.lowFat).toBe(false);
    expect(p.targets.fatG).toEqual([70, 80]);
  });

  it("séance à 13h00 → petit-déjeuner ET déjeuner allégés (6 h avant)", () => {
    const w = wo({ discipline: "ride", durationMin: 150, startTime: "13:00", tssPlanned: 130 });
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [w], tomorrow: [] } }));
    expect(p.intakes.filter((i) => i.lowFat).map((i) => i.kind)).toEqual(["petit_dejeuner", "dejeuner"]);
  });

  it("grosse séance demain à 09h00 (après le petit-déj) → dîner de ce soir allégé quand même", () => {
    const w = wo({ date: "2026-12-02", discipline: "ride", durationMin: 180, startTime: "09:00", tssPlanned: 160 });
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [], tomorrow: [w] } }));
    expect(intake(p, "diner")?.lowFat).toBe(true);
  });

  it("séance matinale demain en Rouge → dîner de ce soir allégé", () => {
    const w = wo({ date: "2026-12-02", discipline: "ride", durationMin: 180, startTime: "07:00", tssPlanned: 160 });
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [], tomorrow: [w] } }));
    expect(intake(p, "diner")?.lowFat).toBe(true);
    expect(p.dinnerColor).toBe("jaune");
  });

  it("séance matinale aujourd'hui en Rouge → repas du jour aux lipides normaux (après la séance)", () => {
    const w = wo({ discipline: "ride", durationMin: 180, startTime: "06:30", tssPlanned: 160 });
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [w], tomorrow: [] } }));
    expect(p.intakes.some((i) => i.lowFat)).toBe(false);
    expect(p.targets.fatG).toEqual([70, 80]);
  });

  it("dîner J-1 avant un Jour JAUNE (intensité matinale) → anticipation glucidique sans allègement", () => {
    const w = wo({ date: "2026-12-02", discipline: "run", durationMin: 50, startTime: "07:00", title: "VMA 8x400", tssPlanned: 70 });
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [], tomorrow: [w] } }));
    expect(p.j1.active).toBe(true);
    expect(intake(p, "diner")?.lowFat).toBe(false);
  });

  it("dîner J-1 avant une sortie longue Jaune (> 90 min, TSS ≤ 115) → pas d'allègement", () => {
    const w = wo({ date: "2026-12-02", discipline: "ride", durationMin: 100, startTime: "08:00", tssPlanned: 100 });
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [], tomorrow: [w] } }));
    expect(p.j1.active).toBe(true);
    expect(intake(p, "diner")?.lowFat).toBe(false);
  });

  it("Jour Jaune → pas d'allègement", () => {
    const w = wo({ discipline: "ride", durationMin: 60, startTime: "17:00", tssPlanned: 90 });
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [w], tomorrow: [] } }));
    expect(p.intakes.some((i) => i.lowFat)).toBe(false);
  });
});

describe("mouvement quotidien dans le plan", () => {
  it("créneau après le déjeuner → rappel d'alléger le déjeuner", () => {
    const p = computeDayPlan(planInput({ movementSlot: "apres_dejeuner" }));
    expect(intake(p, "dejeuner")?.notes.join()).toContain("alléger graisses et crudités");
  });
  it("séance CAP du jour → mouvement couvert, validé une fois réalisée", () => {
    const run = wo({ discipline: "run", durationMin: 45, startTime: "18:00", tssPlanned: 40 });
    const planned = computeDayPlan(planInput({ workouts: { yesterday: [], today: [run], tomorrow: [] } }));
    expect(planned.movement).toMatchObject({ mode: "covered", status: "pending" });
    const done = computeDayPlan(planInput({ workouts: { yesterday: [], today: [{ ...run, status: "completed" }], tomorrow: [] } }));
    expect(done.movement.status).toBe("done");
  });

  it("créneau mouvement « matin » : pas de tampon (séance facile courte)", () => {
    const p = computeDayPlan(planInput({ movementSlot: "matin" }));
    expect(intake(p, "tampon")).toBeUndefined();
  });

  it("CAP prévue hier mais jamais réalisée → pas de marche rapide imposée", () => {
    const run = wo({ date: "2026-11-30", discipline: "run", durationMin: 60, startTime: "07:00" });
    expect(computeDayPlan(planInput({ workouts: { yesterday: [run], today: [], tomorrow: [] } })).movement.mode).toBe("run_walk");
    expect(computeDayPlan(planInput({ workouts: { yesterday: [{ ...run, status: "completed" }], today: [], tomorrow: [] } })).movement.mode).toBe("fast_walk");
    // Planification future (« hier » pas encore passé) : la séance prévue compte.
    expect(computeDayPlan(planInput({ now: { date: "2026-11-27", time: "10:00" }, workouts: { yesterday: [run], today: [], tomorrow: [] } })).movement.mode).toBe("fast_walk");
  });
});

describe("repas pendant une séance", () => {
  it("sortie de 3 h le matin (moment « Matin », 06h00) → petit-déjeuner décalé à la fin, en post-effort", () => {
    const w = wo({ discipline: "ride", durationMin: 180, tssPlanned: 150, title: "Sortie longue", timingOverride: "matin" });
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [w], tomorrow: [] } }));
    expect(intake(p, "petit_dejeuner")).toMatchObject({ time: "09:00", postEffort: true });
    expect(intake(p, "tampon")?.time).toBe("05:45");
  });
  it("séance 17h00–20h00 → dîner décalé à 20h00", () => {
    const w = wo({ discipline: "ride", durationMin: 180, startTime: "17:00", tssPlanned: 150 });
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [w], tomorrow: [] } }));
    expect(intake(p, "diner")?.time).toBe("20:00");
  });
});

describe("glucides d'assiette avec anticipation J-1", () => {
  it("Vert + dîner Jaune → fourchette décalée de (280 − 110) × 0,28 ≈ 48 g", () => {
    const w = wo({ date: "2026-12-02", discipline: "ride", durationMin: 60, startTime: "06:00", tssPlanned: 70, title: "VO2" });
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [], tomorrow: [w] } }));
    expect(p.targets.plateCarbsG).toEqual([198, 228]);
  });
});

describe("Brick saisi en deux séances séparées", () => {
  const ride = (p: Partial<Workout> = {}) =>
    wo({ id: "bike", discipline: "ride", durationMin: 60, startTime: "09:00", tssPlanned: 55, title: "Vélo", ...p });
  const run = (p: Partial<Workout> = {}) =>
    wo({ id: "run", discipline: "run", durationMin: 20, startTime: "10:05", tssPlanned: 20, title: "CAP", ...p });
  const plan = (today: Workout[], over = {}) =>
    computeDayPlan(planInput({ workouts: { yesterday: [], today, tomorrow: [] }, ...over }));

  it("vélo puis course ≤ 20 min après → Brick : la course courte n'est pas du mouvement", () => {
    const p = plan([ride(), run()]);
    expect(p.sessions.map((s) => [s.workout.id, s.category, s.brickId])).toEqual([
      ["bike", "cardio", "bike+run"],
      ["run", "cardio", "bike+run"],
    ]);
    expect(p.classification.cardioTss).toBe(75);
    expect(p.movement.mode).toBe("covered");
  });

  it("un seul fueling (80 min > 60) et un seul post-effort, après la course", () => {
    const p = plan([ride(), run()]);
    expect(p.intraFueling).toHaveLength(1);
    expect(p.intraFueling[0]).toMatchObject({ title: "Brick : Vélo + CAP", totalCarbsG: [53, 80] });
    expect(p.intakes.filter((i) => i.kind === "shaker").map((i) => [i.time, i.workoutId])).toEqual([["10:40", "run"]]);
  });

  it("transition jusqu'à 30 min (le temps de se changer) → Brick", () => {
    expect(plan([ride(), run({ startTime: "10:30" })]).sessions.every((s) => s.brickId === "bike+run")).toBe(true);
  });

  it("transition > 30 min, course avant le vélo ou partie zappée → pas de Brick", () => {
    expect(plan([ride(), run({ startTime: "10:31" })]).sessions.every((s) => s.brickId === null)).toBe(true);
    expect(plan([ride({ startTime: "11:00" }), run({ startTime: "10:00" })]).sessions.every((s) => s.brickId === null)).toBe(true);
    expect(plan([ride({ status: "skipped" }), run()]).sessions.every((s) => s.brickId === null)).toBe(true);
  });

  it("Brick de demain de 100 min au total → anticipation J-1 (séances seules ≤ 90 min)", () => {
    const t = { date: "2026-12-02" };
    const p = computeDayPlan(planInput({
      workouts: { yesterday: [], today: [], tomorrow: [ride({ ...t, durationMin: 75, startTime: "15:00" }), run({ ...t, durationMin: 25, startTime: "16:20" })] },
    }));
    expect(p.j1).toMatchObject({ active: true, triggerWorkoutId: "bike" });
    expect(p.j1.reason).toContain("Brick de 100 min");
  });

  it("Brick hier → marche rapide aujourd'hui", () => {
    const y = { date: "2026-11-30", status: "completed" as const };
    const p = computeDayPlan(planInput({ workouts: { yesterday: [ride(y), run(y)], today: [], tomorrow: [] } }));
    expect(p.movement.mode).toBe("fast_walk");
  });
});

describe("séance sans heure : bascule Matin / Midi / Soir", () => {
  const swim = (timingOverride: "matin" | "midi" | "soir" | null) =>
    wo({ discipline: "strength", durationMin: 45, timingOverride });
  it("midi = 12h15 : déjeuner décalé à la fin, pas de tampon", () => {
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [swim("midi")], tomorrow: [] } }));
    expect(intake(p, "tampon")).toBeUndefined();
    expect(intake(p, "dejeuner")).toMatchObject({ time: "13:00", postEffort: true });
  });
  it("matin choisi → tampon 05h45 ; aucun moment choisi → 10h30, pas de tampon à l'aube", () => {
    expect(intake(computeDayPlan(planInput({ workouts: { yesterday: [], today: [swim("matin")], tomorrow: [] } })), "tampon")?.time).toBe("05:45");
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [swim(null)], tomorrow: [] } }));
    expect(p.sessions[0]!.start).toBe("10:30");
    expect(intake(p, "tampon")).toBeUndefined();
  });
  it("séance intense de demain basculée à midi → pas d'anticipation J-1", () => {
    const w = wo({ date: "2026-12-02", discipline: "ride", durationMin: 60, title: "VO2", timingOverride: "midi" });
    expect(computeDayPlan(planInput({ workouts: { yesterday: [], today: [], tomorrow: [w] } })).j1.active).toBe(false);
  });
  it("shaker post-effort à 40 g de protéines par défaut", () => {
    const w = wo({ discipline: "run", durationMin: 50, startTime: "14:00", tssPlanned: 45 });
    expect(intake(computeDayPlan(planInput({ workouts: { yesterday: [], today: [w], tomorrow: [] } })), "shaker")?.protein.value).toBe(40);
  });
});

describe("Brick — cas relevés en relecture", () => {
  const plan = (today: Workout[]) => computeDayPlan(planInput({ workouts: { yesterday: [], today, tomorrow: [] } }));

  it("parties intitulées « Brick » (types Ride / Run) → reliées", () => {
    const p = plan([
      wo({ discipline: "ride", title: "Brick vélo", startTime: "09:00", durationMin: 60, tssPlanned: 50 }),
      wo({ discipline: "run", title: "Brick CAP", startTime: "10:05", durationMin: 35, tssPlanned: 30 }),
    ]);
    expect(p.sessions.every((s) => s.brickId !== null)).toBe(true);
    expect(p.intraFueling).toHaveLength(1);
  });

  it("transition calculée sur la durée écoulée (arrêts compris), pas la durée de mouvement", () => {
    const p = plan([
      wo({ discipline: "ride", startTime: "09:00", durationMin: 105, elapsedMin: 130, tssPlanned: 90, status: "completed" }),
      wo({ discipline: "run", startTime: "11:14", durationMin: 20, tssPlanned: 20, status: "completed" }),
    ]);
    expect(p.sessions.every((s) => s.brickId !== null)).toBe(true);
    expect(p.classification.cardioTss).toBe(110);
  });

  it("Brick planifié sans heure (titre Brick, même moment) → relié, J-1 sur la durée cumulée", () => {
    const t = { date: "2026-12-02" };
    const p = computeDayPlan(planInput({
      workouts: {
        yesterday: [], today: [],
        tomorrow: [
          wo({ ...t, id: "r", discipline: "ride", title: "Brick : vélo", durationMin: 60, tssPlanned: 50 }),
          wo({ ...t, id: "c", discipline: "run", title: "CAP", durationMin: 35, tssPlanned: 30 }),
        ],
      },
    }));
    expect(p.j1).toMatchObject({ active: true, triggerWorkoutId: "r" });
  });

  it("deux séances sans heure non intitulées Brick → pas reliées", () => {
    const p = plan([
      wo({ discipline: "ride", durationMin: 60, tssPlanned: 50 }),
      wo({ discipline: "run", durationMin: 35, tssPlanned: 30 }),
    ]);
    expect(p.sessions.every((s) => s.brickId === null)).toBe(true);
  });

  it("déjeuner tombant dans la transition d'un Brick → décalé après la course", () => {
    const p = plan([
      wo({ discipline: "ride", startTime: "10:30", durationMin: 118, tssPlanned: 90 }),
      wo({ discipline: "run", startTime: "12:38", durationMin: 20, tssPlanned: 20 }),
    ]);
    expect(intake(p, "dejeuner")).toMatchObject({ time: "12:58", postEffort: true });
    expect(intake(p, "shaker")).toBeUndefined();
  });

  it("compétition = toujours intense (J-1 la veille)", () => {
    const race = wo({ date: "2026-12-02", discipline: "run", title: "10 km de Lyon", durationMin: 45, tssPlanned: 60, isRace: true, startTime: "09:30" });
    expect(computeDayPlan(planInput({ workouts: { yesterday: [], today: [], tomorrow: [race] } })).j1.active).toBe(true);
  });
});

describe("jour de Bureau : séance du soir puis vélotaf retour", () => {
  const office = { yesterday: false, today: true, tomorrow: false };
  const swim = (p: Partial<Workout> = {}) =>
    wo({ id: "swim", discipline: "swim", title: "Natation", startTime: "18:15", durationMin: 60, tssPlanned: 45, ...p });
  const commuteHome = wo({ id: "taf", discipline: "ride", title: "Retour", startTime: "19:30", durationMin: 25, tssPlanned: 20 });

  it("vélotaf retour détecté jusqu'à 20h30 après la séance", () => {
    const p = computeDayPlan(planInput({ office, workouts: { yesterday: [], today: [swim(), commuteHome], tomorrow: [] } }));
    expect(p.sessions.find((s) => s.workout.id === "taf")?.category).toBe("commute");
    expect(p.classification.cardioTss).toBe(45);
    const late = wo({ discipline: "ride", startTime: "20:31", durationMin: 25, tssPlanned: 20 });
    expect(computeDayPlan(planInput({ office, workouts: { yesterday: [], today: [late], tomorrow: [] } })).sessions[0]?.category).toBe("cardio");
  });

  it("shaker 40 g dès la fin de séance (vestiaires), dîner après le retour (fin + 45 min)", () => {
    const p = computeDayPlan(planInput({ office, workouts: { yesterday: [], today: [swim(), commuteHome], tomorrow: [] } }));
    expect(intake(p, "shaker")).toMatchObject({ time: "19:15", protein: { value: 40 }, workoutId: "swim" });
    expect(intake(p, "shaker")?.notes[0]).toContain("vestiaires");
    expect(intake(p, "diner")).toMatchObject({ time: "20:00", postEffort: false });
    expect(intake(p, "collation")?.time).toBe("16:00");
    expect(intake(p, "collation")?.notes.join(" ")).toContain("digérée avant « Natation »");
  });

  it("séance commençant à 17h00 pile : collation avancée avant la séance", () => {
    const p = computeDayPlan(planInput({ office, workouts: { yesterday: [], today: [swim({ startTime: "17:00" })], tomorrow: [] } }));
    expect(intake(p, "collation")?.time).toBe("16:30");
    expect(intake(p, "shaker")?.time).toBe("18:00");
    expect(intake(p, "diner")?.time).toBe("19:30");
  });

  it("hors fenêtre (début 19h31) ou en télétravail → logique post-effort habituelle", () => {
    const late = computeDayPlan(planInput({ office, workouts: { yesterday: [], today: [swim({ startTime: "19:31", durationMin: 30 })], tomorrow: [] } }));
    expect(intake(late, "shaker")).toMatchObject({ time: "20:16" }); // fin 20h01 + 15 min (logique habituelle)
    const remote = computeDayPlan(planInput({ workouts: { yesterday: [], today: [swim({ startTime: "18:15", durationMin: 45 })], tomorrow: [] } }));
    expect(intake(remote, "shaker")).toBeUndefined();
    expect(intake(remote, "diner")).toMatchObject({ time: "19:30", postEffort: true });
  });
});

describe("enchaînement vélo / HT → natation rapprochés", () => {
  const ht = (p: Partial<Workout> = {}) =>
    wo({ id: "ht", discipline: "ride", title: "HT Sweet spot", startTime: "06:00", durationMin: 60, tssPlanned: 55, ...p });
  const swim = (p: Partial<Workout> = {}) =>
    wo({ id: "swim", discipline: "swim", title: "Natation", startTime: "07:30", durationMin: 45, tssPlanned: 35, ...p });
  const plan = (today: Workout[]) => computeDayPlan(planInput({ workouts: { yesterday: [], today, tomorrow: [] } }));

  it("≤ 45 min d'écart : pont liquide à la fin du vélo, petit-déj décalé après la natation (il couvre le post-effort)", () => {
    const p = plan([ht(), swim()]);
    expect(intake(p, "pont")).toMatchObject({ time: "07:00", protein: { value: 0 } });
    expect(intake(p, "pont")?.notes[0]).toContain("zéro gras ni fibres");
    expect(intake(p, "petit_dejeuner")).toMatchObject({ time: "08:15", postEffort: true });
    expect(intake(p, "shaker")).toBeUndefined();
  });

  it("natation qui finit loin du prochain repas → shaker 40 g juste après la natation", () => {
    // Fin 10h30, déjeuner 12h30 : à 2 h pile, le déjeuner couvre la fenêtre (17 décembre 2026).
    expect(intake(plan([ht({ startTime: "08:30" }), swim({ startTime: "09:45", durationMin: 45 })]), "shaker")).toBeUndefined();
    const p = plan([ht({ startTime: "08:15" }), swim({ startTime: "09:30", durationMin: 45 })]);
    expect(intake(p, "shaker")).toMatchObject({ time: "10:15", workoutId: "swim" });
    expect(p.intakes.filter((i) => i.kind === "shaker")).toHaveLength(1);
  });

  it("écart de 45 min accepté, 46 min → deux séances indépendantes", () => {
    expect(intake(plan([ht(), swim({ startTime: "07:45" })]), "pont")).toBeDefined();
    expect(intake(plan([ht(), swim({ startTime: "07:46" })]), "pont")).toBeUndefined();
  });

  it("natation puis vélo, ou course → natation : pas de pont", () => {
    expect(intake(plan([swim({ startTime: "06:00" }), ht({ startTime: "07:00" })]), "pont")).toBeUndefined();
    expect(intake(plan([ht({ discipline: "run", title: "Footing" }), swim()]), "pont")).toBeUndefined();
  });
});

describe("prises et plages d'effort successives (relecture)", () => {
  const plan = (today: Workout[], office = false) =>
    computeDayPlan(planInput({ office: { yesterday: false, today: office, tomorrow: false }, workouts: { yesterday: [], today, tomorrow: [] } }));

  it("longue sortie l'après-midi : collation pas avancée avant le déjeuner, décalée après", () => {
    const p = plan([wo({ discipline: "ride", startTime: "12:45", durationMin: 270, tssPlanned: 180 })]);
    expect(intake(p, "collation")?.time).toBe("17:15");
    expect(intake(p, "dejeuner")?.time).toBe("12:30");
  });

  it("collation avancée seulement si elle reste ≥ 1 h après le déjeuner", () => {
    expect(intake(plan([wo({ discipline: "ride", startTime: "13:30", durationMin: 210, tssPlanned: 120 })]), "collation")?.time).toBe("17:00");
    expect(intake(plan([wo({ discipline: "ride", startTime: "16:00", durationMin: 90, tssPlanned: 70 })]), "collation")?.time).toBe("15:30");
  });

  it("repas décalé qui retombe dans la séance suivante → décalé à nouveau", () => {
    const p = plan([
      wo({ discipline: "ride", startTime: "11:30", durationMin: 90, tssPlanned: 70 }),
      wo({ discipline: "strength", startTime: "13:00", durationMin: 60 }),
    ]);
    expect(intake(p, "dejeuner")?.time).toBe("14:00");
    const q = plan([
      wo({ discipline: "strength", startTime: "15:00", durationMin: 60 }),
      wo({ discipline: "run", startTime: "16:20", durationMin: 60, tssPlanned: 50 }),
    ]);
    expect(["15:00", "15:30", "15:50", "16:00"]).not.toContain(intake(q, "collation")?.time);
  });

  it("séances rapprochées (≤ 45 min) : une seule fenêtre post-effort, après la dernière", () => {
    const p = plan([
      wo({ id: "m", discipline: "strength", startTime: "17:00", durationMin: 45 }),
      wo({ id: "s", discipline: "swim", startTime: "18:00", durationMin: 60, tssPlanned: 40 }),
    ], true);
    expect(p.intakes.filter((i) => i.kind === "shaker").map((i) => [i.time, i.workoutId])).toEqual([["19:00", "s"]]);
  });

  it("Bureau : HT 16h15 puis natation 17h45 → plage « fin de journée », dîner après le retour", () => {
    const p = plan([
      wo({ discipline: "ride", startTime: "16:15", durationMin: 60, tssPlanned: 50, title: "HT" }),
      wo({ discipline: "swim", startTime: "17:45", durationMin: 70, tssPlanned: 40, title: "Natation" }),
    ], true);
    expect(intake(p, "diner")?.time).toBe("19:40");
    expect(intake(p, "shaker")?.notes[0]).toContain("vestiaires");
  });
});

describe("fenêtre post-effort : repas principal dans l'heure ou shaker", () => {
  const plan = (today: Workout[]) => computeDayPlan(planInput({ workouts: { yesterday: [], today, tomorrow: [] } }));
  it("déjeuner dans les 2 h qui suivent la fin → pas de shaker (« Le repas sert de récupération », 12 décembre 2026 ; 2 h depuis le 17 décembre 2026) ; 121 min → shaker", () => {
    expect(intake(plan([wo({ discipline: "run", startTime: "11:15", durationMin: 45, tssPlanned: 40 })]), "shaker")).toBeUndefined();
    const hour = plan([wo({ discipline: "run", startTime: "10:45", durationMin: 45, tssPlanned: 40 })]);
    expect(intake(hour, "shaker")).toBeUndefined();
    expect(intake(hour, "dejeuner")).toMatchObject({ time: "12:30", postEffort: true });
    expect(intake(plan([wo({ discipline: "run", startTime: "09:45", durationMin: 45, tssPlanned: 40 })]), "shaker")).toBeUndefined();
    expect(intake(plan([wo({ discipline: "run", startTime: "09:44", durationMin: 45, tssPlanned: 40 })]), "shaker")).toMatchObject({ time: "10:44" });
  });
  it("une collation (30 g) ne couvre pas la fenêtre : shaker", () => {
    const p = plan([wo({ discipline: "strength", startTime: "15:30", durationMin: 50 })]);
    expect(intake(p, "collation")?.time).toBe("16:30");
    expect(intake(p, "shaker")).toMatchObject({ time: "16:35", protein: { value: 40 } });
  });
});

describe("tampon avant une séance à jeun (17 décembre 2026) et shaker réglable", () => {
  const tampon = (p: ReturnType<typeof computeDayPlan>) => intake(p, "tampon");
  it("Home-Trainer de 60 min à 06h00 (plus de 45 min) → 30 g de glucides, sans protéines", () => {
    const w = wo({ discipline: "ride", durationMin: 60, startTime: "06:00", tssPlanned: 45 });
    const t = tampon(computeDayPlan(planInput({ workouts: { yesterday: [], today: [w], tomorrow: [] } })));
    expect(t).toMatchObject({ time: "05:45", protein: { value: 0 }, carbsG: 30 });
  });
  it("musculation de 45 min à 06h30, petit-déjeuner dans l'heure → pas de tampon ; à 05h30 (petit-déjeuner 1 h 35 après) → tampon", () => {
    const w = wo({ discipline: "strength", durationMin: 45, startTime: "06:30" });
    expect(tampon(computeDayPlan(planInput({ workouts: { yesterday: [], today: [w], tomorrow: [] } })))).toBeUndefined();
    const early = wo({ discipline: "strength", durationMin: 45, startTime: "05:30" });
    expect(tampon(computeDayPlan(planInput({ workouts: { yesterday: [], today: [early], tomorrow: [] } })))).toMatchObject({ time: "05:15", carbsG: 30 });
  });
  it("vélotaf seul un jour de Bureau → pas de tampon", () => {
    expect(tampon(computeDayPlan(planInput({ office: { yesterday: false, today: true, tomorrow: false } })))).toBeUndefined();
  });
  it("musculation puis course avant le petit-déjeuner → la plus exigeante décide (+ 30 g)", () => {
    const m = wo({ discipline: "strength", durationMin: 30, startTime: "06:00" });
    const r = wo({ discipline: "run", durationMin: 40, startTime: "06:40", title: "Footing" });
    const t = tampon(computeDayPlan(planInput({ workouts: { yesterday: [], today: [m, r], tomorrow: [] } })));
    expect(t).toMatchObject({ time: "05:45", carbsG: 30 });
  });
  it("mouvement du matin seul → pas de tampon", () => {
    expect(tampon(computeDayPlan(planInput({ movementSlot: "matin" })))).toBeUndefined();
  });
  it("shaker réglable 30–40 g (borné) ; protéines d'effort comptées à part", () => {
    const w = wo({ discipline: "ride", durationMin: 60, startTime: "06:00", tssPlanned: 45 });
    const base = planInput({ workouts: { yesterday: [], today: [w], tomorrow: [] } });
    const p40 = computeDayPlan(base);
    expect(p40.targets.proteinG).toEqual([160, 175]);
    // Petit-déjeuner à 07h30 = 30 min après la fin → couvre la fenêtre (40 g ≥ 40 g) : pas de shaker.
    expect(intake(p40, "shaker")).toBeUndefined();
    expect(p40.targets.effortProteinG).toBe(0);
    const late = wo({ discipline: "run", durationMin: 50, startTime: "14:00" });
    const p35 = computeDayPlan(planInput({ workouts: { yesterday: [], today: [late], tomorrow: [] }, options: { shakerProteinG: 35 } }));
    expect(intake(p35, "shaker")?.protein.value).toBe(35);
    expect(p35.targets.effortProteinG).toBe(35);
    expect(intake(computeDayPlan(planInput({ workouts: { yesterday: [], today: [late], tomorrow: [] }, options: { shakerProteinG: 60 } })), "shaker")?.protein.value).toBe(40);
    expect(intake(computeDayPlan(planInput({ workouts: { yesterday: [], today: [late], tomorrow: [] }, options: { shakerProteinG: 10 } })), "shaker")?.protein.value).toBe(30);
  });
});

describe("mini-tampon pré-séance (séance ≥ 3 h après la dernière prise)", () => {
  const office = { yesterday: false, today: true, tomorrow: false };
  it("course à 12h15 un jour de Bureau (petit-déj 08h30) → 15 g prot. + compote à 11h35, déjeuner décalé", () => {
    const run = wo({ discipline: "run", durationMin: 50, startTime: "12:15", title: "Footing", tssPlanned: 40 });
    const p = computeDayPlan(planInput({ office, workouts: { yesterday: [], today: [run], tomorrow: [] } }));
    expect(intake(p, "tampon_seance")).toMatchObject({ time: "11:35", protein: { value: 15 }, carbsG: 15 });
    expect(intake(p, "dejeuner")?.time).toBe("13:05");
    expect(p.targets.effortProteinG).toBe(15 + (intake(p, "shaker")?.protein.value ?? 0));
  });
  it("musculation à 12h15 → protéines seules ; phase lutéale : compote +10 g seulement pour le cardio", () => {
    const m = wo({ discipline: "strength", durationMin: 45, startTime: "12:15" });
    expect(intake(computeDayPlan(planInput({ office, workouts: { yesterday: [], today: [m], tomorrow: [] }, options: { luteal: true } })), "tampon_seance")).toMatchObject({ carbsG: 0 });
    const run = wo({ discipline: "run", durationMin: 50, startTime: "12:15", tssPlanned: 40 });
    expect(intake(computeDayPlan(planInput({ office, workouts: { yesterday: [], today: [run], tomorrow: [] }, options: { luteal: true } })), "tampon_seance")?.carbsG).toBe(25);
  });
  it("moins de 3 h après une prise → rien (séance de 18h00 après la collation, course à 10h00 après le petit-déj de 07h30)", () => {
    const evening = wo({ discipline: "run", durationMin: 50, startTime: "18:00", tssPlanned: 40 });
    expect(intake(computeDayPlan(planInput({ workouts: { yesterday: [], today: [evening], tomorrow: [] } })), "tampon_seance")).toBeUndefined();
    const morning = wo({ discipline: "run", durationMin: 50, startTime: "10:00", tssPlanned: 40 });
    expect(intake(computeDayPlan(planInput({ workouts: { yesterday: [], today: [morning], tomorrow: [] } })), "tampon_seance")).toBeUndefined();
  });
  it("jamais avant le petit-déjeuner (tampon anti-cortisol) ni pour le vélotaf ; un seul par jour", () => {
    const early = wo({ discipline: "ride", durationMin: 60, startTime: "06:00", tssPlanned: 45 });
    const p = computeDayPlan(planInput({ office, workouts: { yesterday: [], today: [early], tomorrow: [] } }));
    expect(intake(p, "tampon_seance")).toBeUndefined();
    expect(intake(p, "tampon")).toBeDefined();
    const two = [wo({ discipline: "run", durationMin: 40, startTime: "11:00", tssPlanned: 30 }), wo({ discipline: "strength", durationMin: 40, startTime: "16:00" })];
    const q = computeDayPlan(planInput({ workouts: { yesterday: [], today: two, tomorrow: [] }, schedules: { office: { petit_dejeuner: "08:30", dejeuner: "12:30", collation: "17:00", diner: "19:30" }, remote: { petit_dejeuner: "07:30", dejeuner: "13:30", collation: "19:00", diner: "20:00" } } }));
    expect(q.intakes.filter((i) => i.kind === "tampon_seance")).toHaveLength(1);
  });
});

describe("EA : mini-tampon validé", () => {
  it("compté comme le tampon matinal (protéines + glucides figés)", async () => {
    const { intakeKcal } = await import("./ea");
    expect(intakeKcal({ kind: "tampon_seance", status: "valide", macros: null, starch: null, starchCookedG: 0, effort: { protein_g: 15, carbs_g: 15 } })).toEqual({ kcal: 120, estimated: false });
  });
});

describe("mode Déplacement dans le plan du jour", () => {
  it("pas de vélotaf ni de boîte bureau ; prises hors maison ; la veille, l'anticipation de demain reste", () => {
    const p = computeDayPlan(planInput({ office: { yesterday: false, today: true, tomorrow: true }, travel: { today: true, tomorrow: false } }));
    expect(p.isTravelDay).toBe(true);
    expect(p.isOfficeDay).toBe(false);
    expect(intake(p, "tampon")).toBeUndefined(); // pas de vélotaf aller
    expect(p.intakes.some((i) => i.officeFriendlyRequired)).toBe(false);
    expect(intake(p, "dejeuner")?.notes.join(" ")).toContain("Hors maison");
    expect(intake(p, "dejeuner")?.starch?.value).toBe(110);
  });
});

describe("relecture : mini-tampon jamais pendant une séance ni juste après un shaker", () => {
  it("vélo 09h00–10h15 puis musculation 10h45 → pas de mini-tampon à 10h05", () => {
    const ride = wo({ discipline: "ride", durationMin: 75, startTime: "09:00", tssPlanned: 55 });
    const strength = wo({ discipline: "strength", durationMin: 45, startTime: "10:45" });
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [ride, strength], tomorrow: [] } }));
    expect(intake(p, "tampon_seance")).toBeUndefined();
  });
  it("vélo 09h00–10h00 (shaker 10h15) puis musculation 11h00 → le shaker compte comme une prise", () => {
    const ride = wo({ discipline: "ride", durationMin: 60, startTime: "09:00", tssPlanned: 45 });
    const strength = wo({ discipline: "strength", durationMin: 45, startTime: "11:00" });
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [ride, strength], tomorrow: [] } }));
    expect(intake(p, "shaker")).toBeDefined();
    expect(intake(p, "tampon_seance")).toBeUndefined();
  });
});

describe("mini-tampon et mouvement : run_walk oui, fast_walk non", () => {
  it("mouvement « avant déjeuner » (12h15) en course / marche, petit-déj 07h30 → 15 g de protéines seules", () => {
    const p = computeDayPlan(planInput({ movementSlot: "avant_dejeuner" }));
    expect(p.movement.mode).toBe("run_walk");
    expect(intake(p, "tampon_seance")).toMatchObject({ time: "11:35", carbsG: 0 });
  });
  it("marche rapide proposée (raideur) → aucun mini-tampon", () => {
    const p = computeDayPlan(planInput({ movementSlot: "avant_dejeuner", tendonStiffness: true }));
    expect(p.movement.mode).toBe("fast_walk");
    expect(intake(p, "tampon_seance")).toBeUndefined();
  });
  it("séance de marche (walk) au créneau → aucun ; petite course (run ≤ 25 min) → protéines seules", () => {
    const walk = wo({ discipline: "walk", durationMin: 30, startTime: "11:30" });
    expect(intake(computeDayPlan(planInput({ workouts: { yesterday: [], today: [walk], tomorrow: [] } })), "tampon_seance")).toBeUndefined();
    const run = wo({ discipline: "run", durationMin: 20, startTime: "11:30" });
    expect(intake(computeDayPlan(planInput({ workouts: { yesterday: [], today: [run], tomorrow: [] } })), "tampon_seance")).toMatchObject({ carbsG: 0 });
  });
});

describe("transport Vélotaf / Voiture et collation des fins de journée", () => {
  const office = { yesterday: false, today: true, tomorrow: false };
  const swim = wo({ id: "sw", discipline: "swim", durationMin: 60, startTime: "18:00", tssPlanned: 40, title: "Natation" });
  it("Voiture : pas de tampon vélotaf aller, pas de shaker vestiaires ni de dîner décalé ; boîte bureau gardée", () => {
    const p = computeDayPlan(planInput({ office, commute: "voiture", workouts: { yesterday: [], today: [swim], tomorrow: [] } }));
    expect(p.commute).toBe("voiture");
    expect(intake(p, "tampon")).toBeUndefined();
    expect(intake(p, "dejeuner")?.officeFriendlyRequired).toBe(true);
    // Dîner 19h30 dans les 30 min après la fin (19h00) : il couvre la fenêtre, pas de shaker.
    expect(intake(p, "diner")).toMatchObject({ time: "19:30", postEffort: true });
    expect(intake(p, "shaker")).toBeUndefined();
  });
  it("Voiture avec une vraie séance matinale : le tampon reste", () => {
    const early = wo({ discipline: "run", durationMin: 45, startTime: "06:15", tssPlanned: 35 });
    expect(intake(computeDayPlan(planInput({ office, commute: "voiture", workouts: { yesterday: [], today: [early], tomorrow: [] } })), "tampon")).toBeDefined();
  });
  it("Vélotaf : règles actuelles (shaker vestiaires, dîner après le retour)", () => {
    const p = computeDayPlan(planInput({ office, commute: "velotaf", workouts: { yesterday: [], today: [swim], tomorrow: [] } }));
    expect(intake(p, "shaker")?.notes[0]).toContain("vestiaires");
    expect(intake(p, "diner")?.time).toBe("19:45");
    expect(intake(p, "tampon")).toBeUndefined();
  });
  it("natation 18h00 au Bureau → collation à 16h00 ; 17h30 → 15h30 ; jamais avant déjeuner + 2 h 30 ; hors Bureau inchangée", () => {
    expect(intake(computeDayPlan(planInput({ office, workouts: { yesterday: [], today: [swim], tomorrow: [] } })), "collation")?.time).toBe("16:00");
    const s1730 = { ...swim, startTime: "17:30" };
    expect(intake(computeDayPlan(planInput({ office, commute: "voiture", workouts: { yesterday: [], today: [s1730], tomorrow: [] } })), "collation")?.time).toBe("15:30");
    const lateLunch = { office: { petit_dejeuner: "08:30", dejeuner: "13:30", collation: "17:00", diner: "19:30" }, remote: { petit_dejeuner: "07:30", dejeuner: "12:30", collation: "16:30", diner: "19:30" } } as const;
    expect(intake(computeDayPlan(planInput({ office, schedules: lateLunch, workouts: { yesterday: [], today: [s1730], tomorrow: [] } })), "collation")?.time).toBe("16:00");
    expect(intake(computeDayPlan(planInput({ workouts: { yesterday: [], today: [swim], tomorrow: [] } })), "collation")?.time).toBe("16:30");
    const s1915 = { ...swim, startTime: "19:15" };
    expect(intake(computeDayPlan(planInput({ office, workouts: { yesterday: [], today: [s1915], tomorrow: [] } })), "collation")?.time).toBe("17:00");
  });
});

describe("relecture : transport et collation de fin de journée", () => {
  const office = { yesterday: false, today: true, tomorrow: false };
  it("Voiture : un HT facile de 30 min à 18h00 reste une séance (pas un vélotaf)", () => {
    const ht = wo({ discipline: "ride", durationMin: 30, startTime: "18:00", tssPlanned: 25, title: "HT récup" });
    const car = computeDayPlan(planInput({ office, commute: "voiture", workouts: { yesterday: [], today: [ht], tomorrow: [] } }));
    expect(car.sessions[0]?.category).toBe("cardio");
    const bike = computeDayPlan(planInput({ office, commute: "velotaf", workouts: { yesterday: [], today: [ht], tomorrow: [] } }));
    expect(bike.sessions[0]?.category).toBe("commute");
  });
  it("cible 16h00 dans une séance de musculation → collation 30 min avant celle-ci", () => {
    const m = wo({ discipline: "strength", durationMin: 50, startTime: "15:45" });
    const swim = wo({ discipline: "swim", durationMin: 60, startTime: "18:00", tssPlanned: 40, title: "Natation" });
    const p = computeDayPlan(planInput({ office, workouts: { yesterday: [], today: [m, swim], tomorrow: [] } }));
    expect(intake(p, "collation")?.time).toBe("15:15");
  });
  it("séance à 19h00 : collation avancée à 17h00 → pas de mini-tampon en plus ; une seule note avec l'heure d'origine", () => {
    const swim = wo({ discipline: "swim", durationMin: 60, startTime: "19:00", tssPlanned: 40, title: "Natation" });
    const p = computeDayPlan(planInput({ office, commute: "voiture", workouts: { yesterday: [], today: [swim], tomorrow: [] } }));
    expect(intake(p, "collation")?.time).toBe("16:00");
    expect(intake(p, "tampon_seance")).toBeUndefined();
    const m = wo({ discipline: "strength", durationMin: 40, startTime: "16:20" });
    const swim2 = wo({ discipline: "swim", durationMin: 60, startTime: "17:45", tssPlanned: 40, title: "Natation" });
    const q = computeDayPlan(planInput({ office, commute: "voiture", workouts: { yesterday: [], today: [m, swim2], tomorrow: [] } }));
    const notes = intake(q, "collation")!.notes.filter((n) => n.startsWith("Avancée"));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("prévue à 17:00");
  });
});

describe("clés de journal des prises", () => {
  it("le type pour la 1re prise, « type#n » à partir de la 2e du même type", () => {
    const keys = intakeLogKeys([{ kind: "tampon" }, { kind: "shaker" }, { kind: "petit_dejeuner" }, { kind: "shaker" }, { kind: "diner" }]);
    expect(keys).toEqual(["tampon", "shaker", "petit_dejeuner", "shaker#2", "diner"]);
    expect(keys.map(logKeyKind)).toEqual(["tampon", "shaker", "petit_dejeuner", "shaker", "diner"]);
  });
});

describe("longue séance du matin : le petit-déjeuner ne tombe jamais sur le déjeuner", () => {
  const ride = (startTime: string, durationMin: number) => wo({ discipline: "ride", durationMin, startTime, title: "Sortie longue", tssPlanned: 180 });

  it("séance 07h30 → 12h05 : petit-déjeuner avancé à 06h00 (1 h 30 avant), pas de tampon, déjeuner inchangé", () => {
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [ride("07:30", 275)], tomorrow: [] } }));
    const pdj = intake(p, "petit_dejeuner")!;
    expect(pdj.time).toBe("06:00");
    expect(pdj.notes.join(" ")).toContain("Avancé à 06:00, avant « Sortie longue » (prévu à 07:50)");
    expect(p.intakes.some((i) => i.kind === "tampon")).toBe(false);
    // Avant : petit-déjeuner à 12h05 et déjeuner à 12h30. Maintenant : au moins 2 h d'écart.
    const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    expect(min(intake(p, "dejeuner")!.time) - min(pdj.time)).toBeGreaterThanOrEqual(120);
    expect(intake(p, "dejeuner")!.notes.join(" ")).not.toContain("Reculé");
  });

  it("séance qui commence après le petit-déjeuner (08h00) : il reste à son heure", () => {
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [ride("08:00", 245)], tomorrow: [] } }));
    expect(intake(p, "petit_dejeuner")!.time).toBe("07:50");
  });

  it("séance courte tôt le matin : rien ne change (tampon avant, petit-déjeuner après)", () => {
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [ride("07:00", 90)], tomorrow: [] } }));
    expect(intake(p, "petit_dejeuner")!.time).toBe("08:30");
    expect(p.intakes.some((i) => i.kind === "tampon")).toBe(true);
    expect(intake(p, "dejeuner")!.time).toBe("12:30");
  });

  it("départ trop matinal pour manger avant (06h00 → 11h00) : petit-déjeuner après la séance, déjeuner reculé de 2 h", () => {
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [ride("06:00", 300)], tomorrow: [] } }));
    expect(intake(p, "petit_dejeuner")!.time).toBe("11:00");
    expect(p.intakes.some((i) => i.kind === "tampon")).toBe(true);
    expect(intake(p, "dejeuner")).toMatchObject({ time: "13:00" });
    expect(intake(p, "dejeuner")!.notes.join(" ")).toContain("Reculé à 13:00 (prévu à 12:30)");
  });
});

describe("cadre Riché dans le plan du jour", () => {
  const notes = (p: DayPlan, kind: string) => intake(p, kind)?.notes ?? [];

  it("jour calme : crudités en entrée au déjeuner et au dîner, rien au petit-déjeuner", () => {
    const p = computeDayPlan(planInput());
    expect(notes(p, "dejeuner")).toContain("Entrée : crudités + 1 c. à s. d'huile de colza à cru (Riché)");
    expect(notes(p, "diner")).toContain("Entrée : crudités + 1 c. à s. d'huile de colza à cru (Riché)");
    expect(notes(p, "petit_dejeuner").some((n) => n.includes("Riché"))).toBe(false);
  });

  it("VO2max demain 18h : dîner de ce soir digeste (24 h), déjeuner non concerné", () => {
    const vo2 = wo({ date: "2026-12-02", startTime: "18:00", title: "Course VMA 10×400", discipline: "run", durationMin: 60, tssPlanned: 70 });
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [], tomorrow: [vo2] } }));
    expect(intake(p, "diner")).toMatchObject({ cookedVegInsteadOfRaw: true, riche: { preEffort: "Course VMA 10×400" } });
    expect(notes(p, "diner")).toContain("Avant « Course VMA 10×400 » (Riché) : légumes très cuits, pelés, fondants (¼ d'assiette) ; ni crudités, ni wok croquant, ni viande rouge");
    expect(notes(p, "diner").some((n) => n.startsWith("Entrée : crudités"))).toBe(false);
    expect(intake(p, "dejeuner")?.riche).toBeUndefined();
  });

  it("VO2max aujourd'hui 17h : déjeuner et collation avant ; dîner après → crudités en entrée", () => {
    const vo2 = wo({ startTime: "17:00", title: "Vélo VO2max 5×4", discipline: "ride", durationMin: 60, tssPlanned: 70 });
    const p = computeDayPlan(planInput({ workouts: { yesterday: [], today: [vo2], tomorrow: [] } }));
    expect(intake(p, "dejeuner")?.riche).toEqual({ preEffort: "Vélo VO2max 5×4" });
    expect(notes(p, "collation")).toContain("Avant « Vélo VO2max 5×4 » (Riché) : fruit mûr peu acide (banane, kaki) ou compote");
    expect(notes(p, "diner")).toContain("Entrée : crudités + 1 c. à s. d'huile de colza à cru (Riché)");
  });

  it("compétition à J+2 : repas dans les 48 h sans gluten, lait de vache ni pommes de terre", () => {
    const p = computeDayPlan(planInput({ upcomingRaces: [{ date: "2026-12-03", start: "09:00", title: "Triathlon M" }] }));
    expect(intake(p, "dejeuner")?.riche).toEqual({ raceSoon: "Triathlon M" });
    expect(notes(p, "diner")).toContain("Approche de « Triathlon M » (Riché) : sans gluten, lait de vache ni pommes de terre (riz basmati)");
    expect(intake(p, "petit_dejeuner")?.riche).toBeUndefined(); // 07h30 → 49 h 30 avant
  });
});

describe("séance sans heure et week-end (Athlète, 11 décembre 2026)", () => {
  const SAT = "2026-12-12";
  const SUN = "2026-12-13";
  const day = (date: string, today: Parameters<typeof wo>[0][], office = false, tomorrow: Parameters<typeof wo>[0][] = []) =>
    computeDayPlan(planInput({
      date, now: { date, time: "05:00" }, office: { yesterday: false, today: office, tomorrow: false },
      workouts: { yesterday: [], today: today.map((w) => wo({ ...w, date })), tomorrow: tomorrow.map((w) => wo({ ...w, date: "2026-12-13" })) },
    }));
  const times = (p: ReturnType<typeof computeDayPlan>) => p.intakes.map((i) => `${i.time} ${i.kind}${i.postEffort ? " post" : ""}`);

  it("samedi, séance d'1 h sans heure : petit-déjeuner 9h30 AVANT la séance de 10h30, rien avant", () => {
    const p = day(SAT, [{ discipline: "ride", durationMin: 60, tssPlanned: 60, title: "Standing and Climbing [3]" }]);
    expect(p.sessions[0]).toMatchObject({ start: "10:30", end: "11:30" });
    expect(times(p)).toEqual(["09:30 petit_dejeuner", "12:30 dejeuner post", "16:30 collation", "19:30 diner"]);
    expect(p.untimed?.today).toEqual([{ title: "Standing and Climbing [3]", start: "10:30" }]);
  });
  it("dimanche, sortie de 3 h sans heure : petit-déjeuner 9h30, déjeuner à la fin de la sortie (13h30) en post-effort", () => {
    const p = day(SUN, [{ discipline: "ride", durationMin: 180, tssPlanned: 150 }]);
    expect(times(p)).toEqual(["09:30 petit_dejeuner", "13:30 dejeuner post", "16:30 collation", "19:30 diner"]);
  });
  it("week-end sans séance : petit-déjeuner à 9h30 (réveil vers 9h30)", () => {
    expect(times(day(SAT, []))).toEqual(["09:30 petit_dejeuner", "12:30 dejeuner", "16:30 collation", "19:30 diner"]);
  });
  it("week-end, séance avec un vrai horaire (8h00) : l'horaire est respecté, tampon 7h45, petit-déjeuner après", () => {
    const p = day(SAT, [{ discipline: "ride", durationMin: 60, tssPlanned: 60, startTime: "08:00" }]);
    expect(times(p)).toEqual(["07:45 tampon", "09:30 petit_dejeuner post", "12:30 dejeuner", "16:30 collation", "19:30 diner"]);
    expect(p.untimed?.today).toEqual([]);
  });
  it("semaine, télétravail, sans heure : 10h30, première prise = petit-déjeuner de 7h50", () => {
    const p = day("2026-12-15", [{ discipline: "ride", durationMin: 60, tssPlanned: 60 }]);
    expect(p.sessions[0]!.start).toBe("10:30");
    expect(p.intakes[0]).toMatchObject({ kind: "petit_dejeuner", time: "07:50" });
    expect(p.intakes.some((i) => i.time < "07:50")).toBe(false);
  });
  it("Bureau, sans heure : 12h30 le lundi et le mardi, 7h45 le jeudi, 10h30 les autres jours", () => {
    const start = (date: string, office = true) => day(date, [{ discipline: "ride", durationMin: 60, tssPlanned: 60 }], office).sessions.find((e) => e.category === "cardio")!.start;
    expect(start("2026-12-14")).toBe("12:30");
    expect(start("2026-12-15")).toBe("12:30");
    expect(start("2026-12-16")).toBe("10:30");
    expect(start("2026-12-17")).toBe("07:45");
    expect(start("2026-12-18")).toBe("10:30");
    // Télétravail ces jours-là : 10h30.
    expect(start("2026-12-14", false)).toBe("10:30");
    expect(start("2026-12-17", false)).toBe("10:30");
  });
  it("Bureau mardi, sans heure : séance 12h30–13h30, petit-déjeuner de 8h20 inchangé, déjeuner après la séance", () => {
    const p = day("2026-12-15", [{ discipline: "ride", durationMin: 60, tssPlanned: 60 }], true);
    expect(intake(p, "petit_dejeuner")).toMatchObject({ time: "08:20" });
    expect(intake(p, "petit_dejeuner")?.postEffort).toBeFalsy();
    expect(intake(p, "dejeuner")).toMatchObject({ time: "13:30", postEffort: true });
    expect(p.untimed?.today).toEqual([{ title: "Séance", start: "12:30" }]);
  });
  it("semaine, vrai horaire à 6h00 : inchangé (tampon 5h45)", () => {
    const p = day("2026-12-15", [{ discipline: "ride", durationMin: 60, tssPlanned: 60, startTime: "06:00" }]);
    expect(intake(p, "tampon")?.time).toBe("05:45");
  });
  it("alerte : séances de demain sans heure listées dès la veille ; zappée, réalisée ou minutée exclues", () => {
    const p = day(SAT, [], false, [
      { discipline: "ride", durationMin: 90, title: "Sortie longue" },
      { discipline: "strength", durationMin: 45, title: "Muscu", timingOverride: "soir" },
      { discipline: "run", durationMin: 50, title: "Footing", startTime: "09:00" },
      { discipline: "swim", durationMin: 45, title: "Natation zappée", status: "skipped" },
    ]);
    expect(p.untimed).toEqual({ today: [], tomorrow: [{ title: "Sortie longue", start: "10:30" }] });
  });
});

describe("½ HiPRO", () => {
  const bureau = (today: Parameters<typeof wo>[0][]) =>
    computeDayPlan(planInput({ date: "2026-12-18", now: { date: "2026-12-18", time: "05:00" }, office: { yesterday: false, today: true, tomorrow: false }, workouts: { yesterday: [], today: today.map((w) => wo({ ...w, date: "2026-12-18" })), tomorrow: [] } }));
  it("une seule prise à 15 g dans la journée : pas de demi-pot proposé", () => {
    const notes = bureau([]).intakes.flatMap((i) => i.notes).join(" | ");
    expect(notes).not.toContain("Clear Whey, sans glucides");
    expect(notes).not.toContain("½ HiPRO");
  });
  it("jamais un seul demi-pot dans une journée, quelle que soit la séance", () => {
    for (const w of [[], [{ discipline: "strength" as const, durationMin: 45, startTime: "12:30" }], [{ discipline: "strength" as const, durationMin: 45, startTime: "18:00" }], [{ discipline: "run" as const, durationMin: 50, startTime: "18:00" }]]) {
      const n = bureau(w).intakes.filter((i) => i.notes.some((x) => x.includes("½ HiPRO"))).length;
      expect(n === 0 || n >= 2).toBe(true);
    }
  });
});

describe("heures réelles du petit-déjeuner (Athlète, 12 décembre 2026)", () => {
  const at = (date: string, office: boolean, today: ReturnType<typeof wo>[] = []) =>
    computeDayPlan(planInput({ date, now: { date, time: "05:00" }, office: { yesterday: false, today: office, tomorrow: false }, workouts: { yesterday: [], today, tomorrow: [] } }));
  it("maison 7h50, mercredi 8h30 ; Bureau 8h20, jeudi 9h00 ; week-end 9h30", () => {
    const pdj = (date: string, office: boolean) => intake(at(date, office), "petit_dejeuner")?.time;
    expect(pdj("2026-12-01", false)).toBe("07:50");
    expect(pdj("2026-12-02", false)).toBe("08:30");
    expect(pdj("2026-12-03", false)).toBe("07:50");
    expect(pdj("2026-12-01", true)).toBe("08:20");
    expect(pdj("2026-12-02", true)).toBe("08:20");
    expect(pdj("2026-12-03", true)).toBe("09:00");
    expect(pdj("2026-12-05", false)).toBe("09:30");
  });
  it("jeudi au Bureau, HIIT de 20 min à 7h45 : tampon avant, petit-déjeuner de 9h00 en récupération, pas de shaker en plus", () => {
    const p = at("2026-12-03", true, [wo({ date: "2026-12-03", discipline: "strength", durationMin: 20, title: "HIIT" })]);
    expect(p.sessions[0]).toMatchObject({ start: "07:45", end: "08:05" });
    expect(p.intakes.map((i) => `${i.time} ${i.kind}`)).toEqual(["07:00 tampon", "09:00 petit_dejeuner", "12:30 dejeuner", "16:30 collation", "19:30 diner"]);
    expect(intake(p, "petit_dejeuner")?.postEffort).toBe(true);
    expect(p.intakes.some((i) => i.kind === "shaker")).toBe(false);
    // HIIT = séance intense : tampon de 30 g de glucides, avant le vélotaf aller ; la couleur du jour reste Verte.
    expect(intake(p, "tampon")).toMatchObject({ carbsG: 30, protein: { value: 0 } });
    expect(p.classification.color).toBe("vert");
  });
  it("séance à midi en télétravail : petit-déjeuner à 7h50, petite prise avant la séance, déjeuner après", () => {
    const p = at("2026-12-01", false, [wo({ date: "2026-12-01", discipline: "ride", durationMin: 90, startTime: "12:30" })]);
    expect(p.intakes.map((i) => `${i.time} ${i.kind}`)).toEqual(["07:50 petit_dejeuner", "11:50 tampon_seance", "14:00 dejeuner", "17:00 collation", "20:00 diner"]);
  });
});

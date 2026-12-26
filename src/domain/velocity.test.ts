import { describe, expect, it } from "vitest";
import { computeDayPlan } from "./dayPlan";
import { easySession } from "./easySession";
import { planInput, wo } from "./fixtures.test-utils";
import { coachDecision } from "./velocity";

const D = "2027-01-11";
const line = (rest: string) => `Échauffement 10 min\n[velocity] type=dure ${rest}`;

describe("décision de Velocity dans la description", () => {
  it("lue pour le jour écrit seulement", () => {
    expect(coachDecision(line(`decision=allegee date=${D} raison=recuperation prevu=60`), D)).toEqual({ decision: "allegee", recovery: true });
    expect(coachDecision(line(`decision=normale date=${D}`), D)).toEqual({ decision: "normale", recovery: false });
    expect(coachDecision(line(`decision=complete date=${D} raison=recuperation`), D)).toEqual({ decision: "complete", recovery: false });
    expect(coachDecision(line(`decision=allegee date=2027-01-10 raison=recuperation`), D)).toBeNull();
  });
  it("allégée pour une autre raison : décidé, mais le déficit reste", () => {
    expect(coachDecision(line(`decision=allegee date=${D} raison=planning`), D)).toEqual({ decision: "allegee", recovery: false });
  });
  it("type seul, mot inconnu, date absente ou aucune ligne : rien n'est décidé", () => {
    for (const d of [null, "", "Muscu", line(""), line(`decision=peut-etre date=${D}`), line("decision=allegee raison=recuperation"), `decision=allegee date=${D}`]) expect(coachDecision(d, D)).toBeNull();
  });
  it("plusieurs lignes : la dernière compte ; majuscules et suite HTML tolérées", () => {
    expect(coachDecision(`${line(`decision=allegee date=${D} raison=recuperation`)}\n[Velocity] Decision=complete Date=${D}<br>fin`, D)).toEqual({ decision: "complete", recovery: false });
  });
});

describe("séance allégée par Velocity : pas de déficit, même sans mauvaise nuit vue par Fuelme", () => {
  const coach = { decision: "allegee", recovery: true } as const;
  const plan = (today: ReturnType<typeof wo>[]) => computeDayPlan(planInput({ date: D, now: { date: D, time: "06:00" }, workouts: { yesterday: [], today, tomorrow: [] } }));
  const walk = (c?: typeof coach) => wo({ date: D, title: "Marche (séance allégée)", discipline: "walk", durationMin: 20, startTime: "12:30", ...(c ? { coach: c } : {}) });

  it("Jour Vert", () => {
    expect(plan([walk()]).targets.energy.deficitKcal[1]).toBeGreaterThan(0);
    const p = plan([walk(coach)]);
    expect(p.targets.energy.deficitKcal).toEqual([0, 0]);
    expect(p.recovery).toEqual({ maintenance: true, degraded: ["séance allégée par Velocity"] });
  });
  it("il reste une vraie musculation : pas de déficit non plus, 50 g de féculents en plus au dîner", () => {
    const muscu = wo({ date: D, title: "Musculation", discipline: "strength", durationMin: 40, startTime: "18:00" });
    const starch = (p: ReturnType<typeof plan>) => p.intakes.find((i) => i.kind === "diner")!.starch!.value;
    const before = plan([walk(), muscu]);
    const p = plan([walk(coach), muscu]);
    expect(before.targets.energy.deficitKcal[1]).toBeGreaterThan(0);
    expect(p.targets.energy.deficitKcal).toEqual([0, 0]);
    expect(starch(p) - starch(before)).toBe(50);
  });
  it("jamais allégée une seconde fois", () => {
    const muscu = wo({ date: D, title: "Musculation", discipline: "strength", durationMin: 40 });
    expect(easySession(muscu)).not.toBeNull();
    expect(easySession({ ...muscu, coach })).toBeNull();
  });
});

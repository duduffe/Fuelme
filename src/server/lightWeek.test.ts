import { describe, expect, it } from "vitest";
import { openDb, runMigrations } from "./db/client";
import { workouts } from "./db/schema";
import { setSetting } from "./db/settings";
import { loadDayPlan } from "./plan";
import { setWorkMode } from "./services/day";

const at = (date: string) => ({ date, time: "05:00" });
const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  return h.db;
};
const plan = (db: ReturnType<typeof fresh>, date: string, mode: "office" | "remote" | "leave", durationMin = 35) => {
  db.insert(workouts).values({ eventId: `r-${date}`, date, startTime: "10:30", title: "Renfo", discipline: "strength", durationMin }).run();
  setWorkMode(db, date, mode);
  return loadDayPlan(db, date, at(date));
};
const starch = (p: ReturnType<typeof loadDayPlan>) => p.intakes.filter((i) => i.starch).map((i) => i.starch!.value);

describe("semaines légères (Réglages)", () => {
  it("29 décembre, congés, renfo de 35 min : Vert, 110 g midi et soir ; la semaine suivante, Jaune et 160 g (plan de perte)", () => {
    const db = fresh();
    const today = plan(db, "2026-12-29", "leave");
    expect(today.classification.color).toBe("vert");
    expect(starch(today)).toEqual([110, 110]);
    const next = plan(db, "2027-01-05", "remote");
    expect(next.classification.color).toBe("jaune");
    expect(starch(next)).toEqual([160, 160]);
  });
  it("avec vélotaf : Jaune, même en semaine légère", () => {
    expect(plan(fresh(), "2027-02-02", "office").classification.color).toBe("jaune");
  });
  it("séance longue : l'énergie disponible ne passe jamais sous 30", () => {
    for (const min of [35, 45, 60, 90]) expect(plan(fresh(), "2027-02-03", "remote", min).targets.energy.plannedEa).toBeGreaterThanOrEqual(30);
  });
  it("les dates se changent dans Réglages", () => {
    const db = fresh();
    setSetting(db, "light_weeks", ["2027-01-04"]);
    expect(plan(db, "2026-12-29", "leave").classification.color).toBe("jaune");
    expect(plan(db, "2027-01-05", "remote").classification.color).toBe("vert");
  });
});

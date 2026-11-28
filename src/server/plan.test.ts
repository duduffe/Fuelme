import { describe, expect, it } from "vitest";
import { openDb, runMigrations } from "./db/client";
import { dayOverrides, workoutOverrides, workouts } from "./db/schema";
import { setSetting } from "./db/settings";
import { isOfficeDay, loadDayPlan } from "./plan";

const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  return h.db;
};
const NOW = { date: "2026-12-01", time: "05:00" };

describe("plan du jour depuis SQLite", () => {
  it("jour de Bureau : réglage par défaut puis bascule Télétravail", () => {
    const db = fresh();
    expect(isOfficeDay(db, "2026-12-01")).toBe(true); // mardi
    expect(isOfficeDay(db, "2026-12-05")).toBe(false); // samedi
    db.insert(dayOverrides).values({ date: "2026-12-01", isOfficeDay: false }).run();
    expect(isOfficeDay(db, "2026-12-01")).toBe(false);
    setSetting(db, "office_default_weekdays", [6]);
    expect(isOfficeDay(db, "2026-12-05")).toBe(true);
  });

  it("zapper en base fait passer le jour de Jaune à Vert ; une activité réalisée annule le zap", () => {
    const db = fresh();
    const w = db.insert(workouts).values({
      eventId: "e1", date: "2026-12-01", startTime: "17:00", title: "Sweet spot 2x20", discipline: "ride", durationMin: 60, tssPlanned: 65,
    }).returning().get();
    expect(loadDayPlan(db, "2026-12-01", NOW).classification.color).toBe("jaune");

    db.insert(workoutOverrides).values({ workoutId: w.id, skippedAt: "2026-12-01T12:00" }).run();
    expect(loadDayPlan(db, "2026-12-01", NOW).classification.color).toBe("vert");

    db.update(workouts).set({ status: "completed", activityId: "a1", tssActual: 70 }).run();
    expect(loadDayPlan(db, "2026-12-01", NOW).classification.color).toBe("jaune");
  });

  it("utilise J+1 pour l'anticipation du dîner", () => {
    const db = fresh();
    db.insert(workouts).values({ eventId: "e2", date: "2026-12-02", startTime: null, title: "VO2 6x3", discipline: "ride", durationMin: 60, tssPlanned: 70 }).run();
    expect(loadDayPlan(db, "2026-12-01", NOW).j1.active).toBe(true);
  });
});

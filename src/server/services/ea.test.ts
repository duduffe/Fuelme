import { describe, expect, it } from "vitest";
import { openDb, runMigrations } from "../db/client";
import { mealLogs, workouts } from "../db/schema";
import { loadEaTrend } from "./ea";

describe("tendance EA depuis SQLite", () => {
  it("utilise les prises validées et les activités réalisées des 7 jours clos", () => {
    const h = openDb(":memory:");
    runMigrations(h, "./drizzle");
    const db = h.db;
    for (const date of ["2026-12-01", "2026-12-02", "2026-12-03"]) {
      for (const slot of ["petit_dejeuner", "dejeuner", "collation", "diner"])
        db.insert(mealLogs).values({ date, slot, status: "valide", snapshot: { starch: slot === "dejeuner" || slot === "diner" ? { value: 90 } : null } }).run();
      db.insert(workouts).values({ activityId: `a${date}`, date, title: "Vélo", discipline: "ride", durationMin: 60, kcalActive: 500, status: "completed" }).run();
    }
    // Séance seulement planifiée : non comptée.
    db.insert(workouts).values({ eventId: "e", date: "2026-12-03", title: "Prévu", discipline: "run", durationMin: 60, status: "planned" }).run();
    const t = loadEaTrend(db, "2026-12-04");
    expect(t.completeDays).toBe(3);
    // 450 + (650 + 117) + 280 + (650 + 117) = 2264 kcal ; − 500 → 1764 / 50,4 = 35
    expect(t.days.at(-1)).toMatchObject({ date: "2026-12-03", intakeKcal: 2264, exerciseKcal: 500, ea: 35 });
    expect(t.status).toBe("moderee");
  });
});

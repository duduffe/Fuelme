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
    // 450 + (650 + 133) + 280 + (650 + 133) = 2296 kcal (90 g de riz basmati cuit = 133 kcal, Ciqual) ; − 500 → 1796 / 50,4 = 35,6
    expect(t.days.at(-1)).toMatchObject({ date: "2026-12-03", intakeKcal: 2296, exerciseKcal: 500, ea: 35.6 });
    expect(t.status).toBe("moderee");
  });

  it("les macros validées sont figées : modifier la recette ne réécrit pas l'EA passée", async () => {
    const { loadSeedIfEmpty } = await import("../db/seed");
    const { generateWeek } = await import("./menu");
    const { logMeal } = await import("./day");
    const { listRecipes, saveRecipe } = await import("./recipes");
    const h = openDb(":memory:");
    runMigrations(h, "./drizzle");
    const db = h.db;
    loadSeedIfEmpty(db, "./src/test-fixtures/seed-minimal.json");
    generateWeek(db, "2026-12-07", { date: "2026-12-04", time: "18:00" });
    const now = { date: "2026-12-08", time: "22:00" };
    for (const s of ["dejeuner", "collation", "diner"] as const) logMeal(db, "2026-12-08", s, "valide", now);
    const before = loadEaTrend(db, "2026-12-09").days.at(-1)!.intakeKcal;
    const fm = listRecipes(db).find((r) => r.slug === "filet-mignon-basse-temp-moutarde")!;
    const { id, ...data } = fm;
    saveRecipe(db, { ...data, macros_athlete: { ...data.macros_athlete, fat_g: 40 } }, id);
    expect(loadEaTrend(db, "2026-12-09").days.at(-1)!.intakeKcal).toBe(before);
  });
});

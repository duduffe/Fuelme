import { describe, expect, it } from "vitest";
import { TASTES, tasteOf, tastePatch } from "@/domain/recipeFeedback";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { adviceAfter, clearMealLog, logExtra, logMeal, mealLogsFor, offPlanLogs } from "./day";
import { chooseMeal, mealCandidates, startManualWeek } from "./menu";
import { loadMotivation } from "./motivation";
import { getRecipe, listRecipes, setRecipeFeedback } from "./recipes";
import { setTaste } from "./tastes";

const now = { date: "2026-12-08", time: "14:00" };
const MONDAY = "2026-12-07";
function setup() {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
  return h.db;
}

describe("noter les plats", () => {
  it("avis ↔ note : aller-retour, et le retrait général n'est jamais rétrogradé", () => {
    for (const t of TASTES) expect(tasteOf(tastePatch(t, null))).toBe(t);
    expect(tastePatch("jamais", "general").retired).toBe("general");
    expect(tasteOf({ rating: null, retired: null })).toBeNull();
    expect(tasteOf({ rating: 4 })).toBe("adore");
  });
  it("« Plus jamais » : plat retiré, plus proposé, et repas à venir signalés ; un autre avis le remet", () => {
    const db = setup();
    startManualWeek(db, MONDAY, now);
    const dish = mealCandidates(db, MONDAY, "2026-12-10", "diner", now)!.candidates[0]!.recipe;
    chooseMeal(db, MONDAY, "2026-12-10", "diner", dish.id, now);
    expect(setTaste(db, dish.id, "jamais", now)).toEqual({ title: dish.title, planned: [{ date: "2026-12-10", slot: "diner" }] });
    expect(mealCandidates(db, MONDAY, "2026-12-11", "diner", now)!.candidates.map((c) => c.recipe.id)).not.toContain(dish.id);
    expect(setTaste(db, dish.id, "adore", now)?.planned).toEqual([]);
    expect(getRecipe(db, dish.id)).toMatchObject({ rating: 5, retired: null });
  });
  it("recette inconnue ou base : refusé", () => {
    const db = setup();
    expect(setTaste(db, 999_999, "bof", now)).toBeNull();
    const base = listRecipes(db).find((r) => r.kind === "base");
    if (base) expect(setTaste(db, base.id, "bof", now)).toBeNull();
    expect(setRecipeFeedback(db, 999_999, { rating: 1 })).toBe(false);
  });
});

describe("« J'ai mangé autre chose »", () => {
  it("taille notée puis corrigée ; extra en plus sans toucher aux prises ; annulable", () => {
    const db = setup();
    logMeal(db, now.date, "dejeuner", "hors_plan", now, "copieux");
    expect(offPlanLogs(db, now.date)).toEqual([{ key: "dejeuner", size: "copieux", time: expect.stringMatching(/^1[23]:/) }]);
    logMeal(db, now.date, "dejeuner", "hors_plan", now, "leger");
    expect(offPlanLogs(db, now.date)[0]!.size).toBe("leger");
    logExtra(db, now.date, "normal", now);
    logExtra(db, now.date, "normal", now);
    expect([...mealLogsFor(db, now.date).keys()].sort()).toEqual(["dejeuner", "extra", "extra#2"]);
    expect(offPlanLogs(db, now.date)[1]).toEqual({ key: "extra", size: "normal", time: "14:00" });
    clearMealLog(db, now.date, "extra");
    expect(mealLogsFor(db, now.date).has("extra")).toBe(false);
  });
  it("la suite de la journée vient du plan, et la série ne réclame plus rien", () => {
    const db = setup();
    expect(loadMotivation(db, now).remaining).toEqual(["4 prises à valider"]);
    logExtra(db, now.date, "normal", now);
    expect(loadMotivation(db, now).offPlanToday).toBe(false);
    logMeal(db, now.date, "dejeuner", "hors_plan", now, "copieux");
    expect(adviceAfter(db, offPlanLogs(db, now.date).at(-1)!, now)?.next).toContain("collation");
    const m = loadMotivation(db, now);
    expect(m.offPlanToday).toBe(true);
    expect(m.remaining).toEqual([]);
  });
});

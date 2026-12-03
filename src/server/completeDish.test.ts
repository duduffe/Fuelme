import { describe, expect, it } from "vitest";
import { openDb, runMigrations } from "./db/client";
import { mealLogs, weeklyMenus } from "./db/schema";
import { loadSeedIfEmpty } from "./db/seed";
import { logMeal } from "./services/day";
import { generateWeek, getWeek, liveWeek } from "./services/menu";
import { listRecipes, saveRecipe } from "./services/recipes";
import { loadContext } from "./telegram/context";
import { conjointMessage, morningBrief } from "./telegram/messages";

const WEEK = "2026-12-07";
const NOW = { date: "2026-12-04", time: "18:00" };
const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
  return h.db;
};

describe("plat complet hors-Lego (SQLite + Telegram)", () => {
  it("courses sans féculent Lego, validation sans féculent, brief et carte « Plat complet »", async () => {
    const db = fresh();
    expect(saveRecipe(db, {
      slug: "pizza-skyr", title: "Pizza familiale au Skyr", slots: ["diner"], allowed_colors: ["vert", "jaune", "rouge"], protein_main: "jambon",
      appliance: "four_180", oven_temp_c: 220, prep_active_min: 20, temps_cuisson_autonome_min: 15, batch_cooking: false,
      ingredients: [{ name: "pâte à pizza", quantity: 2, unit: "piece", store: "gms", scope: "famille" }],
      starch_included: true, lego: { starch_options: [], instructions: "2 parts + salade" },
      macros_athlete: { protein_g: 38, carbs_g: 70, fat_g: 14 },
    })).toMatchObject({ ok: true });
    generateWeek(db, WEEK, NOW);
    const pizza = listRecipes(db).find((r) => r.slug === "pizza-skyr")!;
    const lego = (m: ReturnType<typeof liveWeek>) => m!.shopping.groups.flatMap((g) => g.items).filter((i) => i.name.includes("Lego athlète")).reduce((s, i) => s + i.quantity, 0);
    const fm = listRecipes(db).find((r) => r.slug === "filet-mignon-basse-temp-moutarde")!;
    const w = getWeek(db, WEEK)!;
    const set = (id: number) => {
      w.menu["2026-12-08"]!.diner = { recipeId: id, relaxed: [] };
      db.update(weeklyMenus).set({ meals: w.menu }).run();
    };
    set(fm.id);
    const before = lego(liveWeek(db, WEEK, NOW));
    set(pizza.id);
    expect(lego(liveWeek(db, WEEK, NOW))).toBeLessThan(before);

    const at = { date: "2026-12-08", time: "20:00" };
    expect(logMeal(db, "2026-12-08", "diner", "valide", at)).toEqual({ ok: true });
    expect((db.select().from(mealLogs).get()!.snapshot as { starch: unknown }).starch).toBeNull();

    const ctx = loadContext(db, "2026-12-08", { date: "2026-12-08", time: "06:15" });
    expect(morningBrief(ctx.plan, ctx.recipes, false).text).toContain("plat complet (féculent inclus)");
    const card = conjointMessage(ctx.card, "2026-12-08").text;
    expect(card).toContain("Plat complet (féculent inclus) — 2 parts + salade");
    expect(card).not.toContain("cuits, pesés à part");
    const { zapAlert } = await import("./telegram/messages");
    const { loadDayPlan } = await import("./plan");
    const p = loadDayPlan(db, "2026-12-08", { date: "2026-12-08", time: "06:15" });
    const changed = { ...p, intakes: p.intakes.map((i) => (i.kind === "diner" && i.starch ? { ...i, starch: { ...i.starch, value: 160 } } : i)) };
    expect(zapAlert("Seuil", changed, p, "aujourd'hui", "zap", new Set(["diner"])).text).not.toContain("féculents cuits");
    expect(zapAlert("Seuil", changed, p).text).toContain("féculents cuits");
  });
});

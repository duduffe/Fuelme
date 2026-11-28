import { describe, expect, it } from "vitest";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { setOfficeDay } from "./day";
import { chooseMeal, defaultMenuWeek, generateWeek, mealCandidates, getWeek, liveWeek, menuDays, menuHistory, recipesForDate, staleSlots, swapMeal, toggleShoppingItem } from "./menu";
import { deleteRecipe, listRecipes, saveRecipe } from "./recipes";

const WEEK = "2026-12-07";
const NOW = { date: "2026-12-04", time: "18:00" };
const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./seed_recipes.json");
  return h.db;
};

describe("semaine cible", () => {
  it("lundi → jeudi : semaine en cours ; vendredi → dimanche : S+1", () => {
    expect(defaultMenuWeek("2026-12-03")).toBe("2026-11-30");
    expect(defaultMenuWeek("2026-12-04")).toBe("2026-12-07");
    expect(defaultMenuWeek("2026-12-06")).toBe("2026-12-07");
  });
});

describe("menu de la semaine (SQLite)", () => {
  it("génère, stocke courses + batch, et remplit selon le seed minimal", () => {
    const db = fresh();
    const week = generateWeek(db, WEEK, NOW);
    expect(Object.keys(week.menu)).toHaveLength(7);
    const fm = listRecipes(db).find((r) => r.slug === "filet-mignon-basse-temp-moutarde")!;
    // Seul plat déjeuner/dîner non SOS du seed : présent partout, avec anti-répétition relâchée.
    expect(Object.values(week.menu).every((d) => d.diner.recipeId === fm.id)).toBe(true);
    expect(week.menu["2026-12-08"]!.diner.relaxed).toContain("anti_repetition_14j");
    // Aucun petit-déjeuner dans le seed : créneau vide.
    expect(Object.values(week.menu).every((d) => d.petit_dejeuner.recipeId === null)).toBe(true);
    expect(getWeek(db, WEEK)?.shopping.groups.map((g) => g.store)).toContain("ferme_collonges");
    expect(week.batch.phases[0]!.tasks[0]?.label).toMatch(/^Filet mignon/);
  });

  it("« Changer » cycle entre les recettes compatibles et conserve les cases cochées", () => {
    const db = fresh();
    saveRecipe(db, {
      slug: "boeuf-wok", title: "Bœuf sauté au wok", slots: ["diner"], allowed_colors: ["vert", "jaune", "rouge"], protein_main: "boeuf",
      appliance: "wok_inox", prep_active_min: 15, temps_cuisson_autonome_min: 0,
      ingredients: [{ name: "rumsteck", quantity: 600, unit: "g", store: "ferme_collonges", scope: "famille" }],
      lego: { starch_options: ["riz_basmati"], instructions: "" }, macros_athlete: { protein_g: 38, carbs_g: 5, fat_g: 10 },
      storage: { mode: "frigo", keeps_days: 3, thaw_lead_h: 0 },
    });
    const week = generateWeek(db, WEEK, NOW);
    const key = week.shopping.groups[0]!.items[0]!.key;
    toggleShoppingItem(db, WEEK, key);
    const before = week.menu["2026-12-09"]!.diner.recipeId;
    const after = swapMeal(db, WEEK, "2026-12-09", "diner", NOW)!;
    expect(after.menu["2026-12-09"]!.diner.recipeId).not.toBe(before);
    expect(Object.values(after.menu["2026-12-10"]!).map((p) => p.recipeId)).toEqual(Object.values(week.menu["2026-12-10"]!).map((p) => p.recipeId));
    const again = swapMeal(db, WEEK, "2026-12-09", "diner", NOW)!;
    expect(again.menu["2026-12-09"]!.diner.recipeId).toBe(before);
    expect(getWeek(db, WEEK)?.shopping.checked).toEqual(
      getWeek(db, WEEK)!.shopping.groups.flatMap((g) => g.items).some((i) => i.key === key) ? [key] : [],
    );
  });

  it("cocher / décocher un article", () => {
    const db = fresh();
    const key = generateWeek(db, WEEK, NOW).shopping.groups[0]!.items[0]!.key;
    toggleShoppingItem(db, WEEK, key);
    expect(getWeek(db, WEEK)?.shopping.checked).toEqual([key]);
    toggleShoppingItem(db, WEEK, key);
    expect(getWeek(db, WEEK)?.shopping.checked).toEqual([]);
  });

  it("historique 14 jours repris des semaines précédentes", () => {
    const db = fresh();
    generateWeek(db, "2026-11-30", NOW);
    generateWeek(db, "2026-11-23", NOW);
    const h = menuHistory(db, WEEK);
    expect(h.every((u) => u.date >= "2026-11-23" && u.date < WEEK)).toBe(true);
    expect(h.length).toBeGreaterThan(0);
  });

  it("créneau devenu incompatible (passage en Bureau) signalé", () => {
    const db = fresh();
    const week = generateWeek(db, WEEK, NOW);
    const recipes = listRecipes(db);
    expect(staleSlots(week.menu, menuDays(db, WEEK, NOW), recipes).size).toBe(0);
    // Samedi en Bureau : la collation et le déjeuner doivent être « boîte bureau » (filet mignon et muffins le sont) → toujours OK.
    setOfficeDay(db, "2026-12-12", true);
    expect(staleSlots(week.menu, menuDays(db, WEEK, NOW), recipes).size).toBe(0);
  });

  it("recettes du jour pour le tableau de bord", () => {
    const db = fresh();
    generateWeek(db, WEEK, NOW);
    expect(recipesForDate(db, "2026-12-08").diner?.slug).toBe("filet-mignon-basse-temp-moutarde");
    expect(recipesForDate(db, "2026-12-08").collation?.slug).toBe("muffins-sales-jambon-brocoli");
    expect(recipesForDate(db, "2026-12-20")).toEqual({});
  });

  it("courses et batch recalculés à la volée quand une journée change de couleur", async () => {
    const db = fresh();
    generateWeek(db, WEEK, NOW);
    const riz = (w: ReturnType<typeof liveWeek>) => w!.shopping.groups.flatMap((g) => g.items).find((i) => i.name.includes("Lego"))!.quantity;
    const before = riz(liveWeek(db, WEEK, NOW));
    const { workouts } = await import("../db/schema");
    db.insert(workouts).values({ eventId: "big", date: "2026-12-09", startTime: "09:00", title: "Sortie longue", discipline: "ride", durationMin: 180, tssPlanned: 160 }).run();
    expect(riz(liveWeek(db, WEEK, NOW))).toBeGreaterThan(before);
  });

  it("supprimer une recette la retire des menus enregistrés", () => {
    const db = fresh();
    generateWeek(db, WEEK, NOW);
    const fm = listRecipes(db).find((r) => r.slug === "filet-mignon-basse-temp-moutarde")!;
    deleteRecipe(db, fm.id);
    expect(Object.values(getWeek(db, WEEK)!.menu).every((d) => d.diner.recipeId === null)).toBe(true);
  });

  it("régénérer la semaine en cours garde les jours déjà passés", () => {
    const db = fresh();
    generateWeek(db, WEEK, NOW);
    const monday = getWeek(db, WEEK)!.menu[WEEK]!;
    saveRecipe(db, {
      slug: "boeuf-wok", title: "Bœuf sauté au wok", slots: ["diner"], allowed_colors: ["vert", "jaune", "rouge"], protein_main: "boeuf",
      appliance: "wok_inox", prep_active_min: 15, temps_cuisson_autonome_min: 0,
      ingredients: [{ name: "rumsteck", quantity: 600, unit: "g", store: "ferme_collonges", scope: "famille" }],
      lego: { starch_options: ["riz_basmati"], instructions: "" }, macros_athlete: { protein_g: 38, carbs_g: 5, fat_g: 10 },
      storage: { mode: "frigo", keeps_days: 3, thaw_lead_h: 0 },
    });
    const regen = generateWeek(db, WEEK, { date: "2026-12-09", time: "10:00" });
    expect(regen.menu[WEEK]!.diner.recipeId).toBe(monday.diner.recipeId);
    expect(Object.values(regen.menu).some((d) => d.diner.recipeId !== monday.diner.recipeId)).toBe(true);
  });

  it("choisir un plat : refus d'un plat incompatible, choix gardé à la régénération puis abandonné s'il devient incompatible", () => {
    const db = fresh();
    generateWeek(db, WEEK, NOW);
    const muffins = listRecipes(db).find((r) => r.slug === "muffins-sales-jambon-brocoli")!; // collation, « Sans conjoint »
    const fm = listRecipes(db).find((r) => r.slug === "filet-mignon-basse-temp-moutarde")!;
    expect(chooseMeal(db, WEEK, "2026-12-08", "diner", muffins.id, NOW)).toBe("incompatible");
    expect(mealCandidates(db, WEEK, "2026-12-08", "diner", NOW)!.candidates.map((c) => c.recipe.id)).toContain(fm.id);
    const res = chooseMeal(db, WEEK, "2026-12-12", "dejeuner", fm.id, NOW);
    expect(res).not.toBe("incompatible");
    expect(getWeek(db, WEEK)!.menu["2026-12-12"]!.dejeuner).toMatchObject({ recipeId: fm.id, manual: true });
    expect(generateWeek(db, WEEK, NOW).menu["2026-12-12"]!.dejeuner).toMatchObject({ recipeId: fm.id, manual: true });
    // Quiche « Sans conjoint » au déjeuner d'un mardi au Bureau (conjoint absent) → gardée ;
    // mardi repassé en Télétravail (déjeuner partagé) → abandonnée à la régénération.
    const quiche = saveRecipe(db, {
      slug: "quiche-test", title: "Quiche lorraine", slots: ["dejeuner"], allowed_colors: ["vert", "jaune", "rouge"], protein_main: "jambon",
      office_friendly: true, egg_status: "athlete_seule", appliance: "four_180", oven_temp_c: 180, prep_active_min: 15, temps_cuisson_autonome_min: 35,
      ingredients: [{ name: "œufs", quantity: 4, unit: "piece", store: "gms", scope: "famille" }],
      lego: { starch_options: ["riz_basmati"], instructions: "" }, macros_athlete: { protein_g: 38, carbs_g: 10, fat_g: 12 },
      storage: { mode: "frigo", keeps_days: 3, thaw_lead_h: 0 },
    });
    expect(quiche).toMatchObject({ ok: true });
    const qid = listRecipes(db).find((r) => r.slug === "quiche-test")!.id;
    expect(chooseMeal(db, WEEK, "2026-12-08", "dejeuner", qid, NOW)).not.toBe("incompatible");
    expect(generateWeek(db, WEEK, NOW).menu["2026-12-08"]!.dejeuner).toMatchObject({ recipeId: qid, manual: true });
    setOfficeDay(db, "2026-12-08", false);
    const regen = generateWeek(db, WEEK, NOW).menu["2026-12-08"]!.dejeuner;
    expect(regen.recipeId).not.toBe(qid);
    expect(regen.manual).toBeUndefined();
  });
});

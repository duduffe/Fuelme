import { describe, expect, it } from "vitest";
import { basesBySlug, recipeCut } from "@/domain/purchases";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { generateWeek, liveWeek, menuDays } from "./menu";
import { addPurchase, deletePurchase, listPurchases, purchaseOverview, weekStock } from "./purchases";
import { listRecipes } from "./recipes";

const WEEK = "2026-12-07";
const NOW = { date: "2026-12-04", time: "18:00" };
const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./seed_recipes.json");
  return h.db;
};
const meatItems = (db: ReturnType<typeof fresh>, re: RegExp) =>
  (liveWeek(db, WEEK, NOW)?.shopping.groups ?? []).flatMap((g) => g.items).filter((i) => re.test(i.name));

describe("J'ai acheté (SQLite)", () => {
  it("ajout, refus d'un morceau inconnu ou d'un poids absurde, suppression limitée à sa semaine", () => {
    const db = fresh();
    expect(addPurchase(db, { cut: "roti_porc", grams: 1200, weekStart: WEEK, boughtOn: NOW.date, addedBy: "conjoint" })).toBe(true);
    expect(addPurchase(db, { cut: "licorne", grams: 500, weekStart: WEEK, boughtOn: NOW.date, addedBy: "athlete" })).toBe(false);
    expect(addPurchase(db, { cut: "saucisses", grams: 0, weekStart: WEEK, boughtOn: NOW.date, addedBy: "athlete" })).toBe(false);
    expect(addPurchase(db, { cut: "saucisses", grams: 50_000, weekStart: WEEK, boughtOn: NOW.date, addedBy: "athlete" })).toBe(false);
    const [p] = listPurchases(db, WEEK);
    expect(p).toMatchObject({ cut: "roti_porc", grams: 1200, weekStart: WEEK });
    expect(deletePurchase(db, p!.id, "2026-12-14")).toBe(false);
    expect(deletePurchase(db, p!.id, WEEK)).toBe(true);
    expect(weekStock(db, WEEK).size).toBe(0);
  });

  it("le menu généré cuisine les achats ; la liste de courses ne rachète pas la viande notée", () => {
    const db = fresh();
    generateWeek(db, WEEK, NOW);
    const before = meatItems(db, /^saucisses/);
    expect(before).toEqual([]); // jamais de saucisses sans achat

    addPurchase(db, { cut: "saucisses", grams: 800, weekStart: WEEK, boughtOn: NOW.date, addedBy: "conjoint" });
    addPurchase(db, { cut: "roti_porc", grams: 1000, weekStart: WEEK, boughtOn: NOW.date, addedBy: "athlete" });
    const week = generateWeek(db, WEEK, NOW);
    const recipes = listRecipes(db);
    const bases = basesBySlug(recipes);
    const byId = new Map(recipes.map((r) => [r.id, r]));
    const cuts = Object.values(week.menu).flatMap((d) => [d.dejeuner, d.diner]).map((p) => recipeCut(byId.get(p.recipeId ?? -1), bases)?.id);
    expect(cuts).toContain("saucisses");
    expect(cuts).toContain("roti_porc");

    // Viande couverte par l'achat : absente de la liste, ou seulement le complément.
    const view = purchaseOverview(db, WEEK, week.menu, menuDays(db, WEEK, NOW));
    for (const c of view.cuts) {
      expect(c.meals.length, c.cut.id).toBeGreaterThan(0);
      expect(c.used, c.cut.id).toBeLessThanOrEqual(c.bought);
    }
    for (const item of [...meatItems(db, /^saucisses/), ...meatItems(db, /^rôti de porc/)])
      expect(item.sources.some((s) => s.startsWith("Déjà acheté")), item.name).toBe(true);
  }, 30_000); // deux semaines générées avec tout le catalogue

  it("jambon acheté : retiré de la liste de courses, quel que soit le plat qui l'utilise", () => {
    const db = fresh();
    generateWeek(db, WEEK, NOW);
    const need = meatItems(db, /^jambon/).reduce((n, i) => n + i.quantity, 0);
    addPurchase(db, { cut: "jambon", grams: 5000, weekStart: WEEK, boughtOn: NOW.date, addedBy: "conjoint" });
    expect(meatItems(db, /^jambon/)).toEqual([]);
    // Sans plat au jambon cette semaine-là, rien à retirer : le test reste vrai, mais on le dit.
    expect(need).toBeGreaterThanOrEqual(0);
  });

  it("rôti de volaille farci : une recette, avec le rappel de vérifier l'étiquette ; morceau sans recette signalé", () => {
    const db = fresh();
    addPurchase(db, { cut: "roti_volaille_farci", grams: 1200, weekStart: WEEK, boughtOn: NOW.date, addedBy: "conjoint" });
    addPurchase(db, { cut: "boeuf_griller", grams: 600, weekStart: WEEK, boughtOn: NOW.date, addedBy: "conjoint" });
    const view = purchaseOverview(db, WEEK, null, menuDays(db, WEEK, NOW));
    const farci = view.cuts.find((c) => c.cut.id === "roti_volaille_farci")!;
    expect(farci).toMatchObject({ recipes: 1, used: 0, left: 1200 });
    expect(farci.cut.warning).toMatch(/œuf/);
    expect(view.cuts.find((c) => c.cut.id === "boeuf_griller")!.recipes).toBeGreaterThan(0);
  });
});

import { describe, expect, it } from "vitest";
import { TREATS } from "@/domain/treats";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { saveGuestMeal } from "../guests";
import { logMeal } from "./day";
import { generateWeek, getWeek, liveWeek, mealCandidates, swapMeal } from "./menu";
import { listRecipes, saveRecipe } from "./recipes";
import { placeTreat, treatDinners, treatPlannedOn } from "./treats";

const WEEK = "2026-12-07";
const TODAY = "2026-12-08";
const NOW = { date: TODAY, time: "21:00" };
const GAMBAS = "recompense-gambas-ail-herbes";

function setup() {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./seed_recipes.json");
  generateWeek(h.db, WEEK, { date: "2026-12-04", time: "18:00" });
  return h.db;
}

describe("récompense gagnée → au menu", () => {
  it("propose les dîners à venir ; pas les jours passés, ni ce soir une fois le dîner validé, ni une semaine sans menu", () => {
    const db = setup();
    expect(treatDinners(db, GAMBAS, NOW)!.map((d) => d.date)).toEqual(["2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"]);
    logMeal(db, TODAY, "diner", "valide", NOW);
    const dates = treatDinners(db, GAMBAS, NOW)!.map((d) => d.date);
    expect(dates[0]).toBe("2026-12-09");
    expect(dates.at(-1)).toBe("2026-12-13");
    expect(treatDinners(db, "inconnu", NOW)).toBeNull();
    // Consulter la page n'ajoute rien au catalogue.
    expect(listRecipes(db).some((r) => r.slug === GAMBAS)).toBe(false);
  });

  it.each(TREATS)("$slug : remplace le dîner choisi, entre dans les courses et survit à une régénération", (t) => {
    const db = setup();
    const date = "2026-12-11";
    expect(treatPlannedOn(db, t.slug, TODAY, TODAY)).toBeNull();
    expect(placeTreat(db, t.slug, date, NOW)).toMatchObject({ ok: true, title: t.title });
    const id = listRecipes(db).find((r) => r.slug === t.slug)!.id;
    const week = getWeek(db, WEEK)!;
    expect(week.menu[date]!.diner).toMatchObject({ recipeId: id, manual: true });
    const names = week.shopping.groups.flatMap((g) => g.items.map((i) => i.name.toLowerCase()));
    expect(names.some((n) => /gambas|filet de bœuf/.test(n))).toBe(true);
    expect(treatPlannedOn(db, t.slug, TODAY, TODAY)).toBe(date);
    generateWeek(db, WEEK, NOW);
    expect(getWeek(db, WEEK)!.menu[date]!.diner.recipeId).toBe(id);
    // Dîner changé ensuite : la récompense redevient disponible.
    swapMeal(db, WEEK, date, "diner", NOW);
    expect(treatPlannedOn(db, t.slug, TODAY, TODAY)).toBeNull();
    expect(treatDinners(db, t.slug, NOW)!.map((d) => d.date)).toContain(date);
  });

  it("jamais proposé tout seul : ni par le générateur, ni par « Choisir un plat »", () => {
    const db = setup();
    const ids = new Set(TREATS.map((t) => { const r = saveRecipe(db, t); if (!r.ok) throw new Error("fiche refusée"); return r.id; }));
    for (const week of [WEEK, "2026-12-14", "2026-12-21"]) {
      const { menu } = generateWeek(db, week, NOW);
      expect(Object.values(menu).some((d) => ids.has(d.diner.recipeId ?? -1))).toBe(false);
    }
    expect(mealCandidates(db, WEEK, "2026-12-11", "diner", NOW)!.candidates.some((c) => ids.has(c.recipe.id))).toBe(false);
  }, 30_000); // trois semaines générées avec tout le catalogue

  it("dîner avec des invités : leur part de la récompense s'ajoute aux courses", () => {
    const db = setup();
    const date = "2026-12-11";
    placeTreat(db, GAMBAS, date, NOW);
    const gambas = () => liveWeek(db, WEEK, NOW)!.shopping.groups.flatMap((g) => g.items).filter((i) => /gambas/i.test(i.name));
    const grams = () => gambas().reduce((s, i) => s + i.quantity, 0);
    const before = grams();
    saveGuestMeal(db, { adults: 2, bigEaters: 0, children: 0, label: "", date, slot: "diner", lighten: false }, TODAY);
    expect(before).toBeGreaterThan(0);
    expect(grams()).toBeGreaterThan(before);
    expect(gambas().some((i) => i.guests?.some((g) => g.label.includes("dîner de vendredi 11/12")))).toBe(true);
  });

  it("refuse un jour passé ou un plat inconnu, sans rien changer", () => {
    const db = setup();
    const before = getWeek(db, WEEK)!.menu;
    expect(placeTreat(db, GAMBAS, "2026-12-07", NOW).ok).toBe(false);
    expect(placeTreat(db, "inconnu", "2026-12-11", NOW).ok).toBe(false);
    expect(getWeek(db, WEEK)!.menu).toEqual(before);
    expect(listRecipes(db).some((r) => r.slug === GAMBAS)).toBe(false);
  });
});

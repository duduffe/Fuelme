import { describe, expect, it } from "vitest";
import { addTestCatalog } from "./test-catalog.test-utils";
import { openDb, runMigrations } from "./db/client";
import { loadSeedIfEmpty } from "./db/seed";
import { getSetting } from "./db/settings";
import { deleteGuestMeal, deleteGuestStay, guestMealAt, guestsLookup, saveGuestMeal, saveGuestStay } from "./guests";
import { loadDayPlan } from "./plan";
import { generateWeek, liveWeek } from "./services/menu";

const WEEK = "2026-12-07";
const NOW = { date: "2026-12-04", time: "18:00" };
const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
  addTestCatalog(h.db);
  return h.db;
};
const party = { adults: 2, bigEaters: 0, children: 0 };
const items = (db: ReturnType<typeof fresh>) => liveWeek(db, WEEK, NOW)!.shopping.groups.flatMap((g) => g.items);
const total = (db: ReturnType<typeof fresh>) => items(db).reduce((s, i) => s + (i.unit === "g" ? i.quantity : 0), 0);

describe("invités (SQLite)", () => {
  it("séjour : menu inchangé, courses multipliées sur la période, retiré proprement", () => {
    const db = fresh();
    const menu = generateWeek(db, WEEK, NOW).menu;
    const before = total(db);
    saveGuestStay(db, { ...party, label: "Mamie", from: "2026-12-07", to: "2026-12-13", slots: ["dejeuner", "diner"] }, NOW.date);
    const ids = (m: typeof menu) => Object.values(m).map((d) => [d.dejeuner.recipeId, d.diner.recipeId]);
    expect(ids(liveWeek(db, WEEK, NOW)!.menu)).toEqual(ids(menu));
    expect(total(db)).toBeGreaterThan(before);
    expect(items(db).some((i) => i.guests?.some((g) => g.label === "invités Mamie (07/12 → 13/12)"))).toBe(true);
    deleteGuestStay(db, getSetting(db, "guest_stays")[0]!.id);
    expect(total(db)).toBe(before);
  });

  it("repas invités : un seul par créneau, part des invités mentionnée, autres repas allégés en option", () => {
    const db = fresh();
    generateWeek(db, WEEK, NOW);
    const before = loadDayPlan(db, "2026-12-12", NOW);
    saveGuestMeal(db, { ...party, label: "", date: "2026-12-12", slot: "diner", lighten: false }, NOW.date);
    saveGuestMeal(db, { ...party, adults: 4, label: "", date: "2026-12-12", slot: "diner", lighten: true }, NOW.date);
    expect(getSetting(db, "guest_meals")).toHaveLength(1);
    expect(guestMealAt(db, "2026-12-12", "diner")?.adults).toBe(4);
    expect(guestsLookup(db)("2026-12-12", "diner")[0]).toMatchObject({ label: "invités du dîner de samedi 12/12", weight: 4 });
    expect(guestsLookup(db)("2026-12-12", "dejeuner")).toEqual([]);
    const lunch = loadDayPlan(db, "2026-12-12", NOW).intakes.find((i) => i.kind === "dejeuner")!;
    const lunchBefore = before.intakes.find((i) => i.kind === "dejeuner")!;
    if (before.lunchColor !== "rouge") {
      expect(lunch.starch!.value).toBe(lunchBefore.starch!.range[0]);
      expect(lunch.notes.join()).toContain("Allégé pour le repas invités du dîner de samedi 12/12");
    }
    expect(lunch.protein).toEqual(lunchBefore.protein);
    deleteGuestMeal(db, "2026-12-12", "diner");
    expect(loadDayPlan(db, "2026-12-12", NOW)).toEqual(before);
  });
});

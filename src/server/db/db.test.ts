import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDb, runMigrations } from "./client";
import { countRecipes, listSosRecipes } from "./recipes";
import { loadSeedIfEmpty } from "./seed";
import { getSetting, setSetting } from "./settings";

const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  return h;
};

describe("base SQLite", () => {
  it("fichier : mode WAL et clés étrangères actifs", () => {
    const dir = mkdtempSync(join(tmpdir(), "fuelme-"));
    const h = openDb(join(dir, "sub", "test.db"));
    expect(h.sqlite.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(h.sqlite.pragma("foreign_keys", { simple: true })).toBe(1);
    h.sqlite.close();
  });

  it("les migrations créent toutes les tables", () => {
    const h = fresh();
    const tables = h.sqlite.prepare("select name from sqlite_master where type='table' and name not like '\\_%' escape '\\' and name not like 'sqlite%'").pluck().all();
    expect(tables).toEqual(expect.arrayContaining([
      "settings", "workouts", "workout_overrides", "day_overrides", "wellness", "meal_logs", "recipes", "weekly_menus", "notifications_sent",
    ]));
  });
});

describe("chargement du seed", () => {
  it("charge seed_recipes.json si la table est vide, puis ne fait plus rien", () => {
    const h = fresh();
    expect(loadSeedIfEmpty(h.db, "./seed_recipes.json")).toEqual({ status: "inserted", count: 5 });
    expect(countRecipes(h.db)).toBe(5);
    expect(loadSeedIfEmpty(h.db, "./seed_recipes.json")).toMatchObject({ status: "skipped" });
    expect(countRecipes(h.db)).toBe(5);
  });

  it("restitue fidèlement les recettes (JSON + booléens)", () => {
    const h = fresh();
    loadSeedIfEmpty(h.db, "./seed_recipes.json");
    const sos = listSosRecipes(h.db);
    expect(sos.map((r) => r.sos_kind).sort()).toEqual(["batch_express_35min", "placard_5min", "secours_bureau"]);
    const express = sos.find((r) => r.slug === "sos-batch-express-35min");
    expect(express?.extra_tasks[0]?.appliance).toBe("monsieur_cuisine");
    expect(express?.office_friendly).toBe(true);
  });

  it("fichier absent → ignoré sans erreur", () => {
    expect(loadSeedIfEmpty(fresh().db, "./absent.json")).toMatchObject({ status: "skipped" });
  });

  it("fichier invalide → erreur explicite et aucune insertion partielle", () => {
    const dir = mkdtempSync(join(tmpdir(), "fuelme-"));
    const bad = join(dir, "bad.json");
    writeFileSync(bad, JSON.stringify([{ slug: "ok-mais-incomplet" }]));
    const h = fresh();
    expect(() => loadSeedIfEmpty(h.db, bad)).toThrow(/seed_recipes.json invalide/);
    expect(countRecipes(h.db)).toBe(0);
  });
});

describe("réglages", () => {
  it("valeurs par défaut puis écriture", () => {
    const h = fresh();
    expect(getSetting(h.db, "office_default_weekdays")).toEqual([1, 2, 3, 4, 5]);
    setSetting(h.db, "office_default_weekdays", [2, 4]);
    expect(getSetting(h.db, "office_default_weekdays")).toEqual([2, 4]);
    expect(() => setSetting(h.db, "office_default_weekdays", [9])).toThrow();
  });
});

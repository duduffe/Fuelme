import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_SEASON } from "@/domain/season";
import { openDb, runMigrations } from "./client";
import { countRecipes, listSosRecipes } from "./recipes";
import { addNewCatalogRecipes, applyCatalogFixes, loadSeedIfEmpty, migrateBatchGoal, migrateBreakfastTimes, migrateSummaryTime } from "./seed";
import { recipes } from "./schema";
import { eq } from "drizzle-orm";
import { getSetting, setSetting } from "./settings";
import { applyCatalogRemovals, applyCatalogSeasons, CATALOG_SEASONS, exportRecipes, listRecipes, setRecipeFeedback } from "../services/recipes";

const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  return h;
};

describe("base SQLite", () => {
  it("fin du déficit : l'ancienne date par défaut enregistrée passe au 28 mars, une date choisie à la main reste", () => {
    const sql = readFileSync("./drizzle/0029_fin_deficit_28_mars.sql", "utf8");
    const after = (plan: Partial<typeof DEFAULT_SEASON>) => {
      const h = fresh();
      setSetting(h.db, "season_plan", { ...DEFAULT_SEASON, ...plan });
      h.sqlite.exec(sql);
      return getSetting(h.db, "season_plan");
    };
    expect(getSetting(fresh().db, "season_plan").lossUntil).toBe("2027-03-28");
    expect(after({ lossUntil: "2027-04-25" })).toEqual({ ...DEFAULT_SEASON, lossUntil: "2027-03-28" });
    expect(after({ lossUntil: "2027-04-11" }).lossUntil).toBe("2027-04-11");
    // Lancement repoussé au point que le 28 mars ne tiendrait plus : rien ne bouge.
    expect(after({ launch: "2027-03-08", lossUntil: "2027-04-25" }).lossUntil).toBe("2027-04-25");
  });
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
    expect(loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json")).toEqual({ status: "inserted", count: 5 });
    expect(countRecipes(h.db)).toBe(5);
    expect(loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json")).toMatchObject({ status: "skipped" });
    expect(countRecipes(h.db)).toBe(5);
  });

  it("restitue fidèlement les recettes (JSON + booléens)", () => {
    const h = fresh();
    loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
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

describe("avis de l'Athlète sur une fiche : note, retrait, saisons", () => {
  it("enregistrés sans modifier la fiche (corrections du catalogue toujours possibles), absents de l'export ; une base ne se retire pas", () => {
    const h = fresh();
    loadSeedIfEmpty(h.db, "./seed_recipes.json");
    const all = listRecipes(h.db);
    const plat = all.find((r) => r.kind === "plat")!;
    const base = all.find((r) => r.kind === "base")!;
    expect([plat.rating, plat.retired, plat.seasons]).toEqual([null, null, []]);
    expect(setRecipeFeedback(h.db, plat.id, { rating: 4, retired: "mine", seasons: ["hiver", "automne"] })).toBe(true);
    const row = h.db.select().from(recipes).where(eq(recipes.id, plat.id)).get()!;
    expect([row.rating, row.retired, row.seasons, row.updatedAt === row.createdAt]).toEqual([4, "mine", ["automne", "hiver"], true]);
    // Les quatre saisons cochées, ou aucune : toute l'année.
    setRecipeFeedback(h.db, plat.id, { seasons: ["printemps", "ete", "automne", "hiver"], retired: null, rating: null });
    expect(listRecipes(h.db).find((r) => r.id === plat.id)).toMatchObject({ rating: null, retired: null, seasons: [] });
    expect(setRecipeFeedback(h.db, base.id, { retired: "general" })).toBe(false);
    expect(setRecipeFeedback(h.db, 999999, { rating: 1 })).toBe(false);
    setRecipeFeedback(h.db, plat.id, { rating: 5 });
    const exported = exportRecipes(h.db).recipes.find((r) => r.slug === plat.slug)!;
    expect("rating" in exported || "retired" in exported || "seasons" in exported).toBe(false);
  });
});

describe("saisons du catalogue de départ", () => {
  it("plats hivernaux classés en automne et hiver une seule fois ; une saison choisie sur la fiche n'est pas écrasée ; chaque slug existe", () => {
    const h = fresh();
    loadSeedIfEmpty(h.db, "./seed_recipes.json");
    const slugs = CATALOG_SEASONS.flatMap((x) => x.slugs);
    const bySlug = new Map(listRecipes(h.db).map((r) => [r.slug, r]));
    expect(slugs.filter((x) => !bySlug.has(x))).toEqual([]);
    setRecipeFeedback(h.db, bySlug.get("boeuf-carottes-doufeu")!.id, { seasons: ["hiver"] });
    expect(applyCatalogSeasons(h.db).length).toBe(slugs.length - 1);
    const after = new Map(listRecipes(h.db).map((r) => [r.slug, r.seasons]));
    expect(after.get("boeuf-carottes-doufeu")).toEqual(["hiver"]);
    expect(after.get("blanquette-dinde-legere")).toEqual(["automne", "hiver"]);
    // L'Athlète remet une fiche à « toute l'année » : elle n'est pas reclassée au redémarrage.
    setRecipeFeedback(h.db, bySlug.get("blanquette-dinde-legere")!.id, { seasons: [] });
    expect(applyCatalogSeasons(h.db)).toEqual([]);
    expect(listRecipes(h.db).find((r) => r.slug === "blanquette-dinde-legere")!.seasons).toEqual([]);
  });
});

describe("mise à jour : nouvelles recettes du catalogue de départ", () => {
  it("fiches retirées du catalogue : supprimées une seule fois, une fiche modifiée à la main est gardée, et elles ne reviennent pas", () => {
    const h = fresh();
    loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
    const [x, y] = h.db.select().from(recipes).all();
    h.db.update(recipes).set({ updatedAt: "2030-01-01T00:00:00.000Z" }).where(eq(recipes.id, y!.id)).run();
    const before = countRecipes(h.db);
    expect(applyCatalogRemovals(h.db, [{ id: "test-retrait", slugs: [x!.slug, y!.slug, "inconnue"] }])).toEqual([x!.slug]);
    expect(countRecipes(h.db)).toBe(before - 1);
    expect(applyCatalogRemovals(h.db, [{ id: "test-retrait", slugs: [y!.slug] }])).toEqual([]);
    // Le catalogue réel ne contient plus aucune recette à la basquaise.
    const full = fresh();
    loadSeedIfEmpty(full.db, "./seed_recipes.json");
    expect(full.db.select().from(recipes).all().filter((r) => /basquaise|poireau/i.test(r.title))).toEqual([]);
    expect(applyCatalogRemovals(full.db)).toEqual([]);
  });

  it("base existante (5 recettes du premier démarrage) : le catalogue complet arrive tout seul, sans rien remplacer", () => {
    const h = fresh();
    loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
    h.db.update(recipes).set({ title: "Mon filet mignon modifié" }).where(eq(recipes.slug, "filet-mignon-basse-temp-moutarde")).run();
    const res = addNewCatalogRecipes(h.db, "./seed_recipes.json");
    expect(res.status).toBe("added");
    expect(countRecipes(h.db)).toBe(194);
    // Recette déjà présente : jamais remplacée.
    expect(h.db.select().from(recipes).where(eq(recipes.slug, "filet-mignon-basse-temp-moutarde")).get()!.title).toBe("Mon filet mignon modifié");
    // Redémarrage : plus rien à faire.
    expect(addNewCatalogRecipes(h.db, "./seed_recipes.json")).toMatchObject({ status: "skipped" });
  });

  it("correction du catalogue : fiche jamais modifiée remplacée, fiche modifiée gardée, une seule fois", () => {
    const h = fresh();
    loadSeedIfEmpty(h.db, "./seed_recipes.json");
    const stale = (slug: string) => {
      const row = h.db.select().from(recipes).where(eq(recipes.slug, slug)).get()!;
      h.db.update(recipes).set({ ingredients: row.ingredients.map((i) => ({ ...i, name: i.name === "whey nature" ? "whey vanille" : i.name })) }).where(eq(recipes.id, row.id)).run();
    };
    stale("porridge-proteine-banane");
    stale("shake-recup-lait-banane");
    // L'Athlète a modifié le shake : il n'est pas touché.
    h.db.update(recipes).set({ updatedAt: "2026-12-11T10:00:00.000Z" }).where(eq(recipes.slug, "shake-recup-lait-banane")).run();
    const res = applyCatalogFixes(h.db, "./seed_recipes.json");
    expect(res.kept).toEqual(["shake-recup-lait-banane"]);
    expect(res.updated).toContain("porridge-proteine-banane");
    const names = (slug: string) => h.db.select().from(recipes).where(eq(recipes.slug, slug)).get()!.ingredients.map((i) => i.name);
    expect(names("porridge-proteine-banane")).toContain("whey nature");
    expect(names("shake-recup-lait-banane")).toContain("whey vanille");
    const row = h.db.select().from(recipes).where(eq(recipes.slug, "porridge-proteine-banane")).get()!;
    expect(row.updatedAt).toBe(row.createdAt);
    // Redémarrage : rien à refaire.
    expect(applyCatalogFixes(h.db, "./seed_recipes.json")).toEqual({ updated: [], kept: [] });
  });

  it("objectif du batch : 120 min enregistré passe à 135 une seule fois, une autre valeur est gardée", () => {
    const a = fresh();
    setSetting(a.db, "batch_work_max_min", 120);
    expect(migrateBatchGoal(a.db)).toBe(true);
    expect(getSetting(a.db, "batch_work_max_min")).toBe(135);
    // Remis à 120 ensuite par l'Athlète : son choix est respecté.
    setSetting(a.db, "batch_work_max_min", 120);
    expect(migrateBatchGoal(a.db)).toBe(false);
    expect(getSetting(a.db, "batch_work_max_min")).toBe(120);
    const b = fresh();
    setSetting(b.db, "batch_work_max_min", 90);
    expect(migrateBatchGoal(b.db)).toBe(false);
    expect(getSetting(b.db, "batch_work_max_min")).toBe(90);
  });

  it("petit-déjeuner : anciennes heures par défaut enregistrées (7 h 30, 8 h 30) remplacées une seule fois, une heure choisie est gardée", () => {
    const a = fresh();
    setSetting(a.db, "meal_schedule_remote", { petit_dejeuner: "07:30", dejeuner: "12:30", collation: "16:30", diner: "19:30" });
    setSetting(a.db, "meal_schedule_office", { petit_dejeuner: "08:00", dejeuner: "12:30", collation: "17:00", diner: "19:30" });
    expect(migrateBreakfastTimes(a.db)).toBe(true);
    expect(getSetting(a.db, "meal_schedule_remote").petit_dejeuner).toBe("07:50");
    expect(getSetting(a.db, "meal_schedule_office").petit_dejeuner).toBe("08:00");
    setSetting(a.db, "meal_schedule_remote", { ...getSetting(a.db, "meal_schedule_remote"), petit_dejeuner: "07:30" });
    expect(migrateBreakfastTimes(a.db)).toBe(false);
    expect(getSetting(a.db, "meal_schedule_remote").petit_dejeuner).toBe("07:30");
    expect(migrateBreakfastTimes(fresh().db)).toBe(false);
  });

  it("bilan du dimanche : 14 h 30 enregistré passe à 18 h une seule fois, une heure choisie est gardée", () => {
    const [a, b] = [fresh(), fresh()];
    setSetting(a.db, "weekly_summary_time", "14:30");
    setSetting(b.db, "weekly_summary_time", "09:00");
    expect([migrateSummaryTime(a.db), migrateSummaryTime(b.db)]).toEqual([true, false]);
    expect([a, b].map((h) => getSetting(h.db, "weekly_summary_time"))).toEqual(["18:00", "09:00"]);
    setSetting(a.db, "weekly_summary_time", "14:30");
    expect(migrateSummaryTime(a.db)).toBe(false);
    expect(getSetting(a.db, "weekly_summary_time")).toBe("14:30");
  });

  it("correction du catalogue : une fiche modifiée qui contient encore des blancs d'œufs en brique est quand même remplacée", () => {
    const h = fresh();
    loadSeedIfEmpty(h.db, "./seed_recipes.json");
    const slug = "wrap-omelette-dinde";
    const row = h.db.select().from(recipes).where(eq(recipes.slug, slug)).get()!;
    h.db.update(recipes).set({ updatedAt: "2026-12-11T10:00:00.000Z", ingredients: [...row.ingredients, { ...row.ingredients[0]!, name: "blancs d'œufs (brique)", quantity: 200, unit: "g" }] }).where(eq(recipes.id, row.id)).run();
    expect(applyCatalogFixes(h.db, "./seed_recipes.json").updated).toContain(slug);
    expect(h.db.select().from(recipes).where(eq(recipes.slug, slug)).get()!.ingredients.some((i) => /blancs? d.œufs/.test(i.name))).toBe(false);
  });

  it("collation sans dattes : une base déjà installée reçoit la correction, la fiche garde son identifiant, sa note et sa saison", () => {
    const h = fresh();
    loadSeedIfEmpty(h.db, "./seed_recipes.json");
    const get = (slug: string) => h.db.select().from(recipes).where(eq(recipes.slug, slug)).get()!;
    const slug = "skyr-dattes-beurre-cacahuete";
    const old = get(slug);
    const ingredients = old.ingredients.map((i) => (i.name === "pomme" ? { ...i, name: "dattes dénoyautées", quantity: 25, unit: "g" as const } : i));
    // Fiche modifiée à la main, notée et classée en hiver : remplacée quand même, l'avis reste.
    h.db.update(recipes).set({ title: "Skyr aux dattes", ingredients, rating: 4, seasons: ["hiver"], updatedAt: "2026-12-28T10:00:00.000Z" }).where(eq(recipes.id, old.id)).run();
    expect(applyCatalogFixes(h.db, "./seed_recipes.json").updated).toContain(slug);
    const now = get(slug);
    expect([now.id, now.title, now.rating, now.seasons]).toEqual([old.id, old.title, 4, ["hiver"]]);
    expect(now.ingredients.map((i) => i.name)).toEqual(["skyr 0 %", "pomme", "beurre de cacahuète sans sucre ajouté"]);
  });

  it("plat d'assemblage dont la base a été supprimée : pas ajouté (référence croisée)", () => {
    const h = fresh();
    loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
    // La base a déjà été proposée puis supprimée ; le plat qui l'utilise arrive dans une nouvelle version.
    setSetting(h.db, "seed_catalog_seen", ["sauce-tomate-basilic"]);
    const res = addNewCatalogRecipes(h.db, "./seed_recipes.json");
    expect(res.status === "added" && res.slugs.includes("poulet-tomate-basilic-legumes-vapeur")).toBe(false);
    expect(res.status === "added" && res.slugs.includes("poulet-teriyaki-legumes-wok")).toBe(true);
  });

  it("une recette du catalogue supprimée par l'Athlète ne revient pas au redémarrage", () => {
    const h = fresh();
    loadSeedIfEmpty(h.db, "./seed_recipes.json");
    expect(addNewCatalogRecipes(h.db, "./seed_recipes.json")).toMatchObject({ status: "skipped" });
    h.db.delete(recipes).where(eq(recipes.slug, "moules-marinieres-legeres")).run();
    expect(addNewCatalogRecipes(h.db, "./seed_recipes.json")).toMatchObject({ status: "skipped" });
    expect(countRecipes(h.db)).toBe(193);
  });

  it("catalogue plus récent : seules les recettes jamais proposées sont ajoutées ; fichier absent ou invalide → démarrage normal", () => {
    const h = fresh();
    loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
    expect(addNewCatalogRecipes(h.db, "./src/test-fixtures/seed-minimal.json")).toMatchObject({ status: "skipped" });
    const res = addNewCatalogRecipes(h.db, "./seed_recipes.json");
    expect(res.status === "added" && res.slugs.length).toBe(189);
    expect(addNewCatalogRecipes(h.db, "./absent.json")).toMatchObject({ status: "skipped" });
    const bad = join(mkdtempSync(join(tmpdir(), "fuelme-")), "bad.json");
    writeFileSync(bad, "{ pas du json");
    expect(addNewCatalogRecipes(h.db, bad)).toMatchObject({ status: "skipped" });
    expect(countRecipes(h.db)).toBe(194);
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

describe("migration 0006 (fail-safe allergie)", () => {
  it("un ancien « déjeuner télétravail semaine : seule » enregistré repasse à « ensemble »", async () => {
    const { openDb, runMigrations } = await import("./client");
    const { getSetting } = await import("./settings");
    const Database = (await import("better-sqlite3")).default;
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fuelme-"));
    const file = path.join(dir, "db.sqlite");
    // Base existante migrée jusqu'à 0005, avec l'ancien réglage enregistré.
    const raw = new Database(file);
    const journal = JSON.parse(fs.readFileSync("./drizzle/meta/_journal.json", "utf8"));
    fs.mkdirSync(path.join(dir, "mig/meta"), { recursive: true });
    for (const e of journal.entries.filter((x: { idx: number }) => x.idx <= 5)) fs.copyFileSync(`./drizzle/${e.tag}.sql`, path.join(dir, "mig", `${e.tag}.sql`));
    fs.writeFileSync(path.join(dir, "mig/meta/_journal.json"), JSON.stringify({ ...journal, entries: journal.entries.filter((x: { idx: number }) => x.idx <= 5) }));
    raw.close();
    const h1 = openDb(file);
    runMigrations(h1, path.join(dir, "mig"));
    h1.sqlite.prepare("insert into settings (key, value) values ('partner_lunch_weekday', 'false')").run();
    expect(getSetting(h1.db, "partner_lunch_weekday")).toBe(false);
    h1.sqlite.close();
    const h2 = openDb(file);
    runMigrations(h2, "./drizzle");
    expect(getSetting(h2.db, "partner_lunch_weekday")).toBe(true);
    h2.sqlite.close();
  });
});

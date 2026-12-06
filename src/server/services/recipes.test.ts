import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { openDb, runMigrations } from "../db/client";
import { loadSeedIfEmpty } from "../db/seed";
import { deleteRecipe, duplicateRecipe, exportRecipes, getRecipe, importRecipes, listRecipes, saveRecipe } from "./recipes";

const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  loadSeedIfEmpty(h.db, "./src/test-fixtures/seed-minimal.json");
  return h.db;
};
const seedJson = JSON.parse(readFileSync("src/test-fixtures/seed-minimal.json", "utf8")) as { recipes: Record<string, unknown>[] };
const base: Record<string, unknown> = { ...seedJson.recipes[0]!, slug: "nouveau-plat", title: "Nouveau plat" };

describe("CRUD recettes", () => {
  it("création validée + avertissements non bloquants", () => {
    const db = fresh();
    const res = saveRecipe(db, { ...base, macros_athlete: { protein_g: 30, carbs_g: 5, fat_g: 10 } });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.warnings.map((w) => w.path.join("."))).toEqual(["macros_athlete.protein_g"]);
    expect(listRecipes(db)).toHaveLength(6);
  });

  it("refus avec chemins d'erreur (allergie, slug déjà pris)", () => {
    const db = fresh();
    const eggs = saveRecipe(db, { ...base, ingredients: [...(base.ingredients as object[]), { name: "œufs", quantity: 2, unit: "piece", store: "gms", scope: "famille" }] });
    expect(eggs).toMatchObject({ ok: false, issues: [{ path: "egg_status" }] });
    expect(saveRecipe(db, { ...base, slug: "sos-secours-bureau" })).toMatchObject({ ok: false, issues: [{ path: "slug" }] });
  });

  it("champ laissé vide dans le formulaire : « À remplir » (macros jamais préremplies)", () => {
    const res = saveRecipe(fresh(), { ...base, macros_athlete: { protein_g: null, carbs_g: 5, fat_g: 10 } });
    expect(res).toMatchObject({ ok: false, issues: [{ path: "macros_athlete.protein_g", message: "À remplir" }] });
  });

  it("modification : garde son propre slug, refuse celui d'une autre", () => {
    const db = fresh();
    const r = listRecipes(db).find((x) => x.slug === "filet-mignon-basse-temp-moutarde")!;
    const { id, ...data } = r;
    expect(saveRecipe(db, { ...data, title: "Filet mignon revisité" }, id)).toMatchObject({ ok: true });
    expect(getRecipe(db, id)?.title).toBe("Filet mignon revisité");
    expect(saveRecipe(db, { ...data, slug: "sos-secours-bureau" }, id)).toMatchObject({ ok: false });
  });

  it("dupliquer puis supprimer", () => {
    const db = fresh();
    const src = listRecipes(db)[0]!;
    const a = duplicateRecipe(db, src.id)!;
    const b = duplicateRecipe(db, src.id)!;
    expect(getRecipe(db, a)?.slug).toBe(`${src.slug}-copie`);
    expect(getRecipe(db, b)?.slug).toBe(`${src.slug}-copie-2`);
    expect(getRecipe(db, a)?.title).toContain("(copie)");
    expect(deleteRecipe(db, a)).toBe(true);
    expect(getRecipe(db, a)).toBeNull();
  });
});

describe("import JSON", () => {
  it("valide tout le lot avant d'écrire (une recette invalide → rien n'est importé)", () => {
    const db = fresh();
    const res = importRecipes(db, [{ ...base, slug: "ok-1" }, { ...base, slug: "ko", title: "Saumon grillé" }], false);
    expect(res).toMatchObject({ ok: false, issues: [{ path: "1.title" }] });
    expect(listRecipes(db)).toHaveLength(5);
  });

  it("crée les nouvelles, ignore ou écrase les slugs existants", () => {
    const db = fresh();
    const lot = { version: 1, recipes: [{ ...base, slug: "ok-1" }, { ...seedJson.recipes[1]!, title: "Muffins v2 (cuits à cœur)" }] };
    expect(importRecipes(db, lot, false)).toEqual({ ok: true, created: ["ok-1"], updated: [], skipped: ["muffins-sales-jambon-brocoli"] });
    expect(importRecipes(db, lot, true)).toEqual({ ok: true, created: [], updated: ["ok-1", "muffins-sales-jambon-brocoli"], skipped: [] });
    expect(listRecipes(db).find((r) => r.slug === "muffins-sales-jambon-brocoli")?.title).toBe("Muffins v2 (cuits à cœur)");
  });

  it("export réimportable à l'identique", () => {
    const db = fresh();
    const dump = exportRecipes(db);
    const db2 = openDb(":memory:");
    runMigrations(db2, "./drizzle");
    expect(importRecipes(db2.db, JSON.parse(JSON.stringify(dump)), false)).toMatchObject({ ok: true, created: expect.arrayContaining(["sos-secours-bureau"]) });
    expect(exportRecipes(db2.db)).toEqual(dump);
  });
});

describe("import depuis l'aperçu", () => {
  it("tout ou rien par défaut ; « recettes valides seulement » sur demande ; menus rafraîchis côté action", async () => {
    const { previewImport, importFromPreview, listRecipes } = await import("./recipes");
    const db = fresh();
    const base = listRecipes(db)[0]!;
    const { id: _, ...r } = base;
    const raw = [{ ...r, slug: "nouveau-plat", title: "Nouveau plat" }, { ...r, slug: "plat-invalide", title: "Plat invalide", slots: [] }];
    const p = previewImport(db, raw, false);
    expect(p.counts).toMatchObject({ nouvelle: 1, erreur: 1 });
    expect(importFromPreview(db, p, false, false)).toMatchObject({ ok: false });
    expect(listRecipes(db).some((x) => x.slug === "nouveau-plat")).toBe(false);
    expect(importFromPreview(db, p, false, true)).toMatchObject({ ok: true, created: ["nouveau-plat"] });
    expect(listRecipes(db).some((x) => x.slug === "nouveau-plat")).toBe(true);
  });
});

describe("bases du batch", () => {
  const POULET_BASE = {
    slug: "base-poulet-roti-nature", title: "Poulet rôti nature (base)", kind: "base", base_type: "proteine", base_yield_g: 900,
    protein_main: "poulet", appliance: "four_180", oven_temp_c: 180, prep_active_min: 5, temps_cuisson_autonome_min: 35,
    ingredients: [{ name: "filets de poulet", quantity: 1200, unit: "g", store: "ferme_collonges", scope: "famille" }],
    macros_athlete: { protein_g: 31, carbs_g: 0, fat_g: 4 }, storage: { mode: "sous_vide", keeps_days: 5 },
  };
  const plat = {
    ...base, slug: "poulet-tomate", title: "Poulet sauce tomate", batch_cooking: false,
    ingredients: [{ name: "poulet rôti nature", quantity: 450, unit: "g", scope: "famille", base: "base-poulet-roti-nature" }, ...(base.ingredients as object[])],
  };

  it("plat refusé tant que la base n'existe pas, accepté ensuite ; anciennes lignes lues sans base", () => {
    const db = fresh();
    expect(saveRecipe(db, plat)).toMatchObject({ ok: false, issues: [{ path: "ingredients.0.base" }] });
    const b = saveRecipe(db, POULET_BASE);
    expect(b.ok).toBe(true);
    const p = saveRecipe(db, plat);
    expect(p.ok).toBe(true);
    if (p.ok) expect(getRecipe(db, p.id)!.ingredients.map((i) => i.base)).toEqual(["base-poulet-roti-nature", ...((base.ingredients as object[]).map(() => null))]);
    if (b.ok) expect(getRecipe(db, b.id)).toMatchObject({ kind: "base", base_type: "proteine", base_yield_g: 900, slots: [] });
    // Recette du catalogue enregistrée avant les bases : un plat, aucune ligne de base.
    const old = listRecipes(db).find((r) => r.slug === seedJson.recipes[0]!.slug)!;
    expect(old.kind).toBe("plat");
    expect(old.ingredients.every((i) => i.base === null)).toBe(true);
  });

  it("base utilisée : suppression refusée, passage « Sans conjoint » refusé tant que le plat est partageable", () => {
    const db = fresh();
    const b = saveRecipe(db, POULET_BASE);
    saveRecipe(db, plat);
    if (!b.ok) throw new Error("base");
    expect(deleteRecipe(db, b.id)).toBe(false);
    expect(getRecipe(db, b.id)).not.toBeNull();
    const eggs = saveRecipe(db, { ...POULET_BASE, egg_status: "athlete_seule", ingredients: [...POULET_BASE.ingredients, { name: "oeufs", quantity: 2, unit: "piece", store: "gms", scope: "famille" }] }, b.id);
    expect(eggs).toMatchObject({ ok: false, issues: [{ path: "egg_status" }] });
    expect(saveRecipe(db, { ...POULET_BASE, slug: "base-poulet-2" }, b.id)).toMatchObject({ ok: false, issues: [{ path: "slug" }] });
  });

  it("import : base + plat dans le même fichier", () => {
    const db = fresh();
    expect(importRecipes(db, [plat, POULET_BASE], false)).toMatchObject({ ok: true, created: ["poulet-tomate", "base-poulet-roti-nature"] });
    expect(importRecipes(fresh(), [plat], false)).toMatchObject({ ok: false });
  });
});

describe("conversion en plat d'assemblage (étape 6 bis, SQLite)", () => {
  it("le catalogue complet : une recette au poulet cuit est proposée, convertie, puis sort du filtre « À convertir »", async () => {
    const { conversionFor, convertRecipe, convertibleRecipeIds } = await import("./recipes");
    const h = openDb(":memory:");
    runMigrations(h, "./drizzle");
    loadSeedIfEmpty(h.db, "./seed_recipes.json");
    expect(saveRecipe(h.db, {
      slug: "salade-poulet-cuit", title: "Salade tiède de poulet", slots: ["dejeuner", "diner"], allowed_colors: ["vert"], protein_main: "poulet",
      appliance: "poele_fonte", prep_active_min: 10, temps_cuisson_autonome_min: 0, batch_cooking: true,
      ingredients: [
        { name: "blanc de poulet cuit", quantity: 450, unit: "g", store: "gms", scope: "famille" },
        { name: "sauce tomate", quantity: 200, unit: "ml", store: "gms", scope: "famille" },
        { name: "mozzarella", quantity: 125, unit: "g", store: "gms", scope: "famille" },
      ],
      lego: { starch_options: ["riz_basmati"], instructions: "" }, macros_athlete: { protein_g: 38, carbs_g: 10, fat_g: 9 },
    })).toMatchObject({ ok: true });
    const r = listRecipes(h.db).find((x) => x.slug === "salade-poulet-cuit")!;
    expect(convertibleRecipeIds(h.db).has(r.id)).toBe(true);
    expect(conversionFor(h.db, r).map((s) => s.index)).toEqual([0, 1]);
    // Seule la ligne du poulet est choisie ; un indice qui n'est pas proposé est ignoré.
    expect(convertRecipe(h.db, r.id, [0, 2])).toMatchObject({ ok: true });
    const after = getRecipe(h.db, r.id)!;
    expect(after.batch_cooking).toBe(false);
    expect(after.ingredients.map((i) => i.base)).toEqual(["base-poulet-roti-nature", null, null]);
    // La sauce reste proposée ; plus rien choisi → refus explicite.
    expect(conversionFor(h.db, after).map((s) => s.ingredient)).toEqual(["sauce tomate"]);
    expect(convertRecipe(h.db, r.id, [])).toMatchObject({ ok: false });
    // Le catalogue de départ n'a aucune recette à convertir (lignes crues uniquement, hors plats d'assemblage).
    expect([...convertibleRecipeIds(h.db)].map((id) => getRecipe(h.db, id)!.slug)).toEqual(["salade-poulet-cuit"]);
  });
});

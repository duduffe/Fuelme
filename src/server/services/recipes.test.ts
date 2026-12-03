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

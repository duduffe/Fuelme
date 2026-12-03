import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { emptyCatalog, parseRecipeFileText, previewRecipeImport, stripTrailingCommas } from "./recipeImport";

const seed = JSON.parse(readFileSync("src/test-fixtures/seed-minimal.json", "utf8")) as { recipes: Record<string, unknown>[] };
const good = seed.recipes[0]!;

describe("aperçu d'un import de recettes", () => {
  it("statut par recette : nouvelle, déjà présente (ignorée ou remplacée), erreur nommée par son titre", () => {
    const bad = { ...good, slug: "quiche-x", title: "Quiche du dimanche", ingredients: [{ name: "œufs", quantity: 4, unit: "piece", store: "gms", scope: "famille" }] };
    const raw = { version: 1, recipes: [good, { ...good, slug: "filet-bis", title: "Filet bis" }, bad, "n'importe quoi"] };
    const p = previewRecipeImport(raw, new Set([String(good.slug)]), false, emptyCatalog());
    expect(p.items.map((i) => [i.title, i.status])).toEqual([
      [good.title, "ignoree"],
      ["Filet bis", "nouvelle"],
      ["Quiche du dimanche", "erreur"],
      ["Recette n°4", "erreur"],
    ]);
    expect(p.items[2]!.errors.join(" ")).toMatch(/œufs|Sans conjoint/);
    expect(p.counts).toEqual({ nouvelle: 1, remplacee: 0, ignoree: 1, erreur: 2 });
    expect(p.valid.map((r) => r.slug)).toEqual(["filet-bis"]);
    expect(p.catalogAfter).toMatchObject({ dejeuner: 1, diner: 1 });
    const overwrite = previewRecipeImport(raw, new Set([String(good.slug)]), true, emptyCatalog());
    expect(overwrite.items[0]!.status).toBe("remplacee");
  });

  it("chemins d'erreur lisibles et identifiants dupliqués signalés", () => {
    const missing = { ...good, slug: "sans-macros", title: "Sans macros", macros_athlete: { protein_g: "beaucoup" } };
    const p = previewRecipeImport([good, missing, { ...good, title: "Doublon" }], new Set(), false, emptyCatalog());
    expect(p.items[1]!.errors[0]).toMatch(/^macros › protéines \(g\)/);
    expect(p.items[2]!.errors[0]).toMatch(/déjà utilisé par la recette n°1/);
  });

  it("format de fichier : tableau seul accepté, sinon message clair", () => {
    expect(previewRecipeImport([good], new Set(), false, emptyCatalog()).counts.nouvelle).toBe(1);
    expect(previewRecipeImport({ foo: 1 }, new Set(), false, emptyCatalog()).fileError).toMatch(/Format attendu/);
  });

  it("lecture du texte : BOM et virgule finale tolérés ; erreur avec numéro de ligne approximatif", () => {
    expect(parseRecipeFileText('﻿[{"a": 1},]')).toEqual({ ok: true, raw: [{ a: 1 }] });
    const bad = parseRecipeFileText('[\n{"a": 1}\n{"b": 2}\n]');
    expect(bad).toMatchObject({ ok: false });
    expect(!bad.ok && bad.error).toMatch(/pas un JSON valide/);
    expect(parseRecipeFileText("   ")).toEqual({ ok: false, error: "Fichier vide" });
  });

  it("relecture : virgules finales retirées hors des chaînes seulement ; ligne de la première erreur", () => {
    const text = '{"steps_md": "a, b, }puis c , ] fin", "list": [1, 2, ],\n}';
    expect(JSON.parse(stripTrailingCommas(text))).toEqual({ steps_md: "a, b, }puis c , ] fin", list: [1, 2] });
    expect(stripTrailingCommas('"\\"" , }')).toBe('"\\""  }');
    const bad = parseRecipeFileText('{"a":1,\n"b":2,\n}\n\n\n\n{');
    expect(!bad.ok && bad.error).toMatch(/ligne 7/);
  });

  it("relecture : recette remplacée recomptée selon ses nouveaux créneaux ; doublon signalé même si le premier est invalide ; version inconnue refusée", () => {
    const slug = String(good.slug);
    const lunchOnly = { ...good, slots: ["dejeuner"] };
    const p = previewRecipeImport([lunchOnly], new Map([[slug, ["dejeuner", "diner"] as const]]), true, { petit_dejeuner: 0, dejeuner: 1, collation: 0, diner: 1 });
    expect(p.catalogAfter).toMatchObject({ dejeuner: 1, diner: 0 });
    const d = previewRecipeImport([{ ...good, slots: [] }, good], new Set(), false, emptyCatalog());
    expect(d.items.map((i) => i.status)).toEqual(["erreur", "erreur"]);
    expect(d.items[1]!.errors[0]).toMatch(/déjà utilisé par la recette n°1/);
    expect(previewRecipeImport({ version: 2, recipes: [good] }, new Set(), false, emptyCatalog()).fileError).toMatch(/Version de fichier inconnue/);
  });
});

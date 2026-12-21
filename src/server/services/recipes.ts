import { emptyCatalog, previewRecipeImport, type ImportPreview } from "@/domain/recipeImport";
import { baseChangeIssues, baseReferenceIssues, catalogEntry, dependentsOf, type CatalogEntry } from "@/domain/bases";
import { applyConversion, conversionSuggestions, type ConversionSuggestion } from "@/domain/conversion";
import { eq, ne, and } from "drizzle-orm";
import { lintRecipe, type LintWarning } from "@/domain/recipe.lint";
import { RecipeFileSchema, RecipeSchema, type Recipe } from "@/domain/recipe.schema";
import { SEASONS, type Rating, type Retired, type Season } from "@/domain/recipeFeedback";
import type { Db } from "../db/client";
import { recipeToRow, rowToRecipe, type RecipeFeedbackFields } from "../db/recipes";
import { recipes, weeklyMenus } from "../db/schema";
import { getSetting, setSetting } from "../db/settings";

export type RecipeWithId = Recipe & { id: number } & RecipeFeedbackFields;
export interface Issue {
  path: string;
  message: string;
}
export type SaveResult = { ok: true; id: number; warnings: LintWarning[] } | { ok: false; issues: Issue[] };

/** Champ vide (formulaire) : « À remplir » plutôt que le message brut du validateur. */
const EMPTY_RE = /(null|undefined) reçu|received (null|undefined)/i;
const toIssues = (issues: readonly { path: readonly PropertyKey[]; message: string }[]): Issue[] =>
  issues.map((i) => ({ path: i.path.map(String).join("."), message: EMPTY_RE.test(i.message) ? "À remplir" : i.message }));

export function listRecipes(db: Db): RecipeWithId[] {
  return db.select().from(recipes).all().map(rowToRecipe).sort((a, b) => a.title.localeCompare(b.title, "fr"));
}

/** Bases du batch proposées dans le formulaire d'un plat. */
export function baseOptions(db: Db): { slug: string; title: string }[] {
  return listRecipes(db).filter((r) => r.kind === "base").map((r) => ({ slug: r.slug, title: r.title }));
}

/** Lignes de la recette que l'on peut prendre sur une base du batch (étape 6 bis). */
export function conversionFor(db: Db, recipe: RecipeWithId): ConversionSuggestion[] {
  return conversionSuggestions(recipe, listRecipes(db).filter((r) => r.kind === "base"));
}

/** Recettes du catalogue qui peuvent utiliser au moins une base (filtre « À convertir »). */
export function convertibleRecipeIds(db: Db): Set<number> {
  const all = listRecipes(db);
  const bases = all.filter((r) => r.kind === "base");
  return new Set(all.filter((r) => conversionSuggestions(r, bases).length > 0).map((r) => r.id));
}

/** Convertit les lignes choisies (indices encore proposés) ; enregistrement validé comme une modification. */
export function convertRecipe(db: Db, id: number, indexes: readonly number[]): SaveResult {
  const recipe = getRecipe(db, id);
  if (!recipe) return { ok: false, issues: [{ path: "", message: "Recette introuvable" }] };
  const chosen = conversionFor(db, recipe).filter((s) => indexes.includes(s.index));
  if (chosen.length === 0) return { ok: false, issues: [{ path: "", message: "Aucune ligne choisie" }] };
  return saveRecipe(db, applyConversion(recipe, chosen), id);
}

export function getRecipe(db: Db, id: number): RecipeWithId | null {
  const row = db.select().from(recipes).where(eq(recipes.id, id)).get();
  return row ? rowToRecipe(row) : null;
}

/** Création (`id` absent) ou modification, validée par Zod (règles bloquantes) + avertissements. */
export function saveRecipe(db: Db, raw: unknown, id?: number): SaveResult {
  const parsed = RecipeSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, issues: toIssues(parsed.error.issues) };
  const r = parsed.data;
  const clash = db
    .select({ id: recipes.id })
    .from(recipes)
    .where(id === undefined ? eq(recipes.slug, r.slug) : and(eq(recipes.slug, r.slug), ne(recipes.id, id)))
    .get();
  if (clash) return { ok: false, issues: [{ path: "slug", message: `Le slug « ${r.slug} » est déjà utilisé` }] };
  // Bases : références du plat, et plats qui dépendent de la base modifiée.
  const all = listRecipes(db);
  const previous = id === undefined ? undefined : all.find((x) => x.id === id);
  const catalog = new Map<string, CatalogEntry>(all.filter((x) => x.id !== id).map((x) => [x.slug, catalogEntry(x)]));
  catalog.set(r.slug, catalogEntry(r));
  const refIssues = [
    ...baseReferenceIssues(r, catalog),
    ...(previous ? baseChangeIssues(catalogEntry(previous), r, dependentsOf(previous.slug, catalog.values()).filter((d) => d.slug !== r.slug)) : []),
  ];
  if (refIssues.length > 0) return { ok: false, issues: toIssues(refIssues) };
  const now = new Date().toISOString();
  if (id === undefined) {
    const row = db.insert(recipes).values(recipeToRow(r)).returning({ id: recipes.id }).get();
    return { ok: true, id: row.id, warnings: lintRecipe(r) };
  }
  const res = db.update(recipes).set({ ...recipeToRow(r), updatedAt: now }).where(eq(recipes.id, id)).run();
  if (res.changes === 0) return { ok: false, issues: [{ path: "", message: "Recette introuvable" }] };
  return { ok: true, id, warnings: lintRecipe(r) };
}

/** Base encore utilisée par des plats : suppression refusée (message), sinon `null`. */
export function deletionBlocker(db: Db, id: number): string | null {
  const all = listRecipes(db);
  const r = all.find((x) => x.id === id);
  if (!r || r.kind !== "base") return null;
  const users = dependentsOf(r.slug, all.map(catalogEntry));
  if (users.length === 0) return null;
  return `Base utilisée par ${users.slice(0, 5).map((u) => `« ${u.title} »`).join(", ")}${users.length > 5 ? "…" : ""} : retire-la d'abord de ces plats`;
}

/** Suppression : la recette est aussi retirée des menus enregistrés (créneau vide, à « Changer »). */
export function deleteRecipe(db: Db, id: number): boolean {
  if (deletionBlocker(db, id)) return false;
  return db.transaction((tx) => {
    for (const w of tx.select().from(weeklyMenus).all()) {
      const menu = w.meals as Record<string, Record<string, { recipeId: number | null; relaxed: string[] }>>;
      let changed = false;
      for (const day of Object.values(menu))
        for (const pick of Object.values(day))
          if (pick.recipeId === id) {
            pick.recipeId = null;
            pick.relaxed = [];
            changed = true;
          }
      if (changed) tx.update(weeklyMenus).set({ meals: menu }).where(eq(weeklyMenus.weekStartDate, w.weekStartDate)).run();
    }
    return tx.delete(recipes).where(eq(recipes.id, id)).run().changes > 0;
  });
}

export function duplicateRecipe(db: Db, id: number): number | null {
  const r = getRecipe(db, id);
  if (!r) return null;
  const taken = new Set(db.select({ slug: recipes.slug }).from(recipes).all().map((x) => x.slug));
  let slug = `${r.slug}-copie`;
  for (let n = 2; taken.has(slug); n++) slug = `${r.slug}-copie-${n}`;
  const { id: _, ...rest } = r;
  const res = saveRecipe(db, { ...rest, slug, title: `${r.title} (copie)`.slice(0, 120) });
  return res.ok ? res.id : null;
}

export type ImportResult =
  | { ok: true; created: string[]; updated: string[]; skipped: string[] }
  | { ok: false; issues: Issue[] };

/**
 * Import d'un lot JSON (tableau ou `{ version: 1, recipes }`), validé en entier avant écriture.
 * Slug existant : ignoré, ou mis à jour si `overwrite`. Atomique.
 */
export function importRecipes(db: Db, raw: unknown, overwrite: boolean): ImportResult {
  const parsed = RecipeFileSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, issues: toIssues(parsed.error.issues).slice(0, 50) };
  // Références aux bases (fichier + catalogue) : même contrôle que l'aperçu d'import.
  const refErrors = previewImport(db, raw, overwrite).items.filter((i) => i.status === "erreur");
  if (refErrors.length > 0) return { ok: false, issues: refErrors.flatMap((i) => i.errors.map((message) => ({ path: i.slug ?? i.title, message }))).slice(0, 50) };
  const created: string[] = [];
  const updated: string[] = [];
  const skipped: string[] = [];
  db.transaction((tx) => {
    for (const r of parsed.data) {
      const existing = tx.select({ id: recipes.id }).from(recipes).where(eq(recipes.slug, r.slug)).get();
      if (!existing) {
        tx.insert(recipes).values(recipeToRow(r)).run();
        created.push(r.slug);
      } else if (overwrite) {
        tx.update(recipes).set({ ...recipeToRow(r), updatedAt: new Date().toISOString() }).where(eq(recipes.id, existing.id)).run();
        updated.push(r.slug);
      } else skipped.push(r.slug);
    }
  });
  return { ok: true, created, updated, skipped };
}

/** Aperçu d'un import (aucune écriture) : statut de chaque recette et catalogue après import. */
export function previewImport(db: Db, raw: unknown, overwrite: boolean): ImportPreview {
  const current = listRecipes(db);
  const catalog = emptyCatalog();
  for (const r of current) if (!r.is_sos) for (const s of r.slots) catalog[s] += 1;
  return previewRecipeImport(raw, new Map(current.map((r) => [r.slug, r.is_sos ? [] : r.slots])), overwrite, catalog, new Map(current.map((r) => [r.slug, catalogEntry(r)])));
}

/**
 * Import depuis l'aperçu : toutes les recettes valides, en une transaction. `partial` : les recettes en
 * erreur sont laissées de côté (sinon, la moindre erreur refuse tout le fichier).
 */
export function importFromPreview(db: Db, preview: ImportPreview, overwrite: boolean, partial: boolean): ImportResult {
  if (preview.fileError) return { ok: false, issues: [{ path: "fichier", message: preview.fileError }] };
  if (preview.counts.erreur > 0 && !partial)
    return { ok: false, issues: preview.items.filter((i) => i.status === "erreur").flatMap((i) => i.errors.map((message) => ({ path: i.title, message }))).slice(0, 50) };
  const created: string[] = [];
  const updated: string[] = [];
  const skipped = preview.items.filter((i) => i.status === "ignoree").map((i) => i.slug ?? i.title);
  db.transaction((tx) => {
    for (const r of preview.valid) {
      const existing = tx.select({ id: recipes.id }).from(recipes).where(eq(recipes.slug, r.slug)).get();
      if (!existing) {
        tx.insert(recipes).values(recipeToRow(r)).run();
        created.push(r.slug);
      } else if (overwrite) {
        tx.update(recipes).set({ ...recipeToRow(r), updatedAt: new Date().toISOString() }).where(eq(recipes.id, existing.id)).run();
        updated.push(r.slug);
      }
    }
  });
  return { ok: true, created, updated, skipped };
}

/** Export JSON du catalogue (même format que seed_recipes.json). */
export function exportRecipes(db: Db): { version: 1; recipes: Recipe[] } {
  return { version: 1, recipes: listRecipes(db).map(({ id: _, rating: _r, retired: _t, seasons: _s, ...r }) => r) };
}

/**
 * Fiches retirées du catalogue de départ à la demande de l'Athlète (« Enlève toutes les recettes à la basquaise »,
 * 12 décembre 2026) : supprimées une seule fois des installations existantes, comme une suppression à la main
 * (le créneau d'un menu enregistré devient vide, à « Changer »). Une fiche modifiée à la main est gardée.
 * `seed_catalog_seen` garde leur slug : elles ne reviennent pas.
 */
export const CATALOG_REMOVALS = [
  { id: "2026-12-retrait-basquaise", slugs: ["poulet-basquaise-doufeu", "poulet-poivrons-paprika-legumes-vapeur"] },
] as const;

export function applyCatalogRemovals(db: Db, removals: readonly { id: string; slugs: readonly string[] }[] = CATALOG_REMOVALS): string[] {
  const done = getSetting(db, "seed_catalog_fixes");
  const todo = removals.filter((r) => !done.includes(r.id));
  if (todo.length === 0) return [];
  const removed: string[] = [];
  for (const slug of todo.flatMap((r) => r.slugs)) {
    const row = db.select().from(recipes).where(eq(recipes.slug, slug)).get();
    if (!row || row.updatedAt !== row.createdAt) continue;
    if (deleteRecipe(db, row.id)) removed.push(slug);
  }
  setSetting(db, "seed_catalog_fixes", [...done, ...todo.map((r) => r.id)].sort());
  return removed;
}

/**
 * Avis de l'Athlète (note, retrait) : enregistré sans avancer `updated_at`, la fiche reste « jamais modifiée »
 * pour les corrections du catalogue. Une base du batch ne se retire pas.
 */
export function setRecipeFeedback(db: Db, id: number, patch: { rating?: Rating | null; retired?: Retired | null; seasons?: Season[] }): boolean {
  const row = db.select().from(recipes).where(eq(recipes.id, id)).get();
  if (!row) return false;
  if (patch.retired && row.kind === "base") return false;
  const set: { rating?: number | null; retired?: Retired | null; seasons?: Season[] | null } = {};
  if (patch.rating !== undefined) set.rating = patch.rating;
  if (patch.retired !== undefined) set.retired = patch.retired;
  if (patch.seasons !== undefined) set.seasons = patch.seasons.length === 0 || patch.seasons.length === SEASONS.length ? null : SEASONS.filter((x) => patch.seasons!.includes(x));
  if (Object.keys(set).length === 0) return false;
  return db.update(recipes).set(set).where(eq(recipes.id, id)).run().changes > 0;
}

/**
 * Saisons du catalogue de départ (Athlète, 12 décembre 2026 : « Ce qui est clairement un plat hivernal, oui classe-le
 * directement ») : mijotés, gratins, hachis, blanquette, chilis et plats en sauce crémée aux champignons ne sont
 * proposés qu'en automne et en hiver. Posées une seule fois, et seulement sur une fiche qui n'a pas encore de saison :
 * un choix fait sur la fiche n'est jamais écrasé.
 */
export const CATALOG_SEASONS: readonly { id: string; seasons: readonly Season[]; slugs: readonly string[] }[] = [
  {
    id: "2026-12-plats-hivernaux",
    seasons: ["automne", "hiver"],
    slugs: [
      "boeuf-carottes-doufeu", "effiloche-boeuf-tomate-paprika-doufeu", "boeuf-stroganoff-leger-champignons", "chili-doux-boeuf-haricots",
      "chili-dinde-haricots-rouges", "hachis-parmentier-patate-douce", "mijote-dinde-champignons-monsieur-cuisine", "mijote-porc-carottes-thym-four",
      "roti-porc-pommes-oignons-four", "blanquette-dinde-legere", "poulet-chasseur-champignons-tomate", "poulet-lentilles-carottes-doufeu",
      "gratin-jambon-brocoli-skyr", "gratin-oeufs-durs-brocoli-lentilles", "colin-gratine-moutarde-champignons",
    ],
  },
  {
    // 21 décembre 2026, saveurs à découvrir : mijotés et légumes racines d'un côté, salades fraîches de l'autre.
    id: "2026-12-saveurs-froid",
    seasons: ["automne", "hiver"],
    slugs: ["tajine-poulet-butternut-pruneaux", "goulash-boeuf-poivrons-doufeu", "porc-panais-carottes-miel-cumin", "porc-braise-cinq-epices-champignons", "soupe-turque-lentilles-corail-poulet"],
  },
  {
    id: "2026-12-saveurs-chaud",
    seasons: ["printemps", "ete"],
    slugs: ["salade-crevettes-mangue-concombre", "bo-bun-boeuf-citronnelle"],
  },
];

export function applyCatalogSeasons(db: Db, sets: typeof CATALOG_SEASONS = CATALOG_SEASONS): string[] {
  const done = getSetting(db, "seed_catalog_fixes");
  const todo = sets.filter((x) => !done.includes(x.id));
  if (todo.length === 0) return [];
  const changed: string[] = [];
  for (const set of todo)
    for (const slug of set.slugs) {
      const row = db.select().from(recipes).where(eq(recipes.slug, slug)).get();
      if (!row || (row.seasons && row.seasons.length > 0)) continue;
      db.update(recipes).set({ seasons: [...set.seasons] }).where(eq(recipes.id, row.id)).run();
      changed.push(slug);
    }
  setSetting(db, "seed_catalog_fixes", [...done, ...todo.map((x) => x.id)].sort());
  return changed;
}

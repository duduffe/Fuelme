import { RecipeSchema, type Recipe } from "./recipe.schema";
import { MEAL_SLOTS, type MealSlot } from "./types";

/** Aperçu d'un import JSON : chaque recette analysée séparément, avant toute écriture. */
export type ImportItemStatus = "nouvelle" | "remplacee" | "ignoree" | "erreur";

export interface ImportItem {
  index: number;
  slug: string | null;
  title: string;
  slots: MealSlot[];
  status: ImportItemStatus;
  /** Messages lisibles (« ingrédients n°2 › nom : … »), au plus 8 par recette. */
  errors: string[];
}

export interface ImportPreview {
  /** Erreur de lecture du fichier (JSON invalide, format inattendu) : rien à analyser. */
  fileError: string | null;
  items: ImportItem[];
  counts: Record<ImportItemStatus, number>;
  /** Recettes (hors SOS) par type de prise APRÈS import des recettes valides. */
  catalogAfter: Record<MealSlot, number>;
  /** Recettes valides prêtes à écrire (nouvelles + remplacées). */
  valid: Recipe[];
}

/** Pour une semaine complète sans répétition (cf. règles du menu). */
export const RECOMMENDED_CATALOG: Record<MealSlot, number> = { petit_dejeuner: 4, dejeuner: 7, collation: 3, diner: 7 };

const FIELD_LABEL: Record<string, string> = {
  slug: "identifiant (slug)", title: "titre", slots: "créneaux", allowed_colors: "couleurs", protein_main: "protéine",
  egg_status: "statut œufs", appliance: "appareil", oven_temp_c: "température du four", ingredients: "ingrédients",
  name: "nom", quantity: "quantité", unit: "unité", store: "enseigne", scope: "part", lego: "Lego",
  starch_options: "féculents", macros_athlete: "macros", protein_g: "protéines (g)", carbs_g: "glucides (g)",
  fat_g: "lipides (g)", storage: "conservation", steps_md: "étapes", cooked_veg_swap: "remplacement cuit",
  prep_active_min: "temps actif", temps_cuisson_autonome_min: "cuisson autonome", yield_athlete_meals: "rendement",
};

function readablePath(path: readonly PropertyKey[]): string {
  return path
    .map((p) => (typeof p === "number" ? `n°${p + 1}` : (FIELD_LABEL[String(p)] ?? String(p))))
    .join(" › ");
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/**
 * Analyse un fichier de recettes (tableau, ou `{ version: 1, recipes: [...] }`) : statut de chaque
 * recette (nouvelle, remplacée, ignorée car déjà présente, en erreur), slugs dupliqués signalés.
 */
export function previewRecipeImport(raw: unknown, existingSlugs: ReadonlySet<string>, overwrite: boolean, existingCatalog: Record<MealSlot, number>): ImportPreview {
  const empty = { nouvelle: 0, remplacee: 0, ignoree: 0, erreur: 0 };
  const list =
    Array.isArray(raw)
      ? raw
      : raw && typeof raw === "object" && Array.isArray((raw as { recipes?: unknown }).recipes)
        ? (raw as { recipes: unknown[] }).recipes
        : null;
  if (!list) return { fileError: "Format attendu : un tableau de recettes, ou { \"version\": 1, \"recipes\": [ … ] }", items: [], counts: empty, catalogAfter: existingCatalog, valid: [] };
  if (list.length > 1000) return { fileError: "Trop de recettes dans un seul fichier (1000 au maximum)", items: [], counts: empty, catalogAfter: existingCatalog, valid: [] };

  const seen = new Map<string, number>();
  const valid: Recipe[] = [];
  const catalogAfter = { ...existingCatalog };
  const items: ImportItem[] = list.map((item, index) => {
    const obj = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const title = str(obj.title) ?? str(obj.titre) ?? str(obj.slug) ?? `Recette n°${index + 1}`;
    const parsed = RecipeSchema.safeParse(item);
    if (!parsed.success) {
      const errors = parsed.error.issues.slice(0, 8).map((i) => (i.path.length ? `${readablePath(i.path)} : ${i.message}` : i.message));
      return { index, slug: str(obj.slug), title, slots: [], status: "erreur" as const, errors };
    }
    const r = parsed.data;
    const dup = seen.get(r.slug);
    if (dup !== undefined) return { index, slug: r.slug, title: r.title, slots: r.slots, status: "erreur" as const, errors: [`identifiant « ${r.slug} » déjà utilisé par la recette n°${dup + 1} du fichier`] };
    seen.set(r.slug, index);
    const exists = existingSlugs.has(r.slug);
    const status: ImportItemStatus = !exists ? "nouvelle" : overwrite ? "remplacee" : "ignoree";
    if (status !== "ignoree") {
      valid.push(r);
      if (!r.is_sos && !exists) for (const s of r.slots) catalogAfter[s] += 1;
    }
    return { index, slug: r.slug, title: r.title, slots: r.slots, status, errors: [] };
  });
  const counts = { ...empty };
  for (const i of items) counts[i.status] += 1;
  return { fileError: null, items, counts, catalogAfter, valid };
}

/** Lecture du texte d'un fichier JSON (BOM, virgules finales tolérées : messages en français). */
export function parseRecipeFileText(text: string): { ok: true; raw: unknown } | { ok: false; error: string } {
  const clean = text.replace(/^﻿/, "").trim();
  if (!clean) return { ok: false, error: "Fichier vide" };
  try {
    return { ok: true, raw: JSON.parse(clean) };
  } catch {
    try {
      // Tolérance courante : virgules finales avant } ou ].
      return { ok: true, raw: JSON.parse(clean.replace(/,\s*([}\]])/g, "$1")) };
    } catch (e) {
      const m = /position (\d+)/.exec((e as Error).message);
      const at = m ? Number(m[1]) : null;
      const line = at === null ? null : clean.slice(0, at).split("\n").length;
      return { ok: false, error: `Ce fichier n'est pas un JSON valide${line ? ` (vers la ligne ${line})` : ""}. Vérifie les guillemets, virgules et accolades.` };
    }
  }
}

export const emptyCatalog = (): Record<MealSlot, number> => Object.fromEntries(MEAL_SLOTS.map((s) => [s, 0])) as Record<MealSlot, number>;

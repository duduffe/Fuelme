import { baseChangeIssues, baseReferenceIssues, catalogEntry, dependentsOf, type CatalogEntry } from "./bases";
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
  egg_status: "statut œufs", digestion: "digestion avant séance dure", appliance: "appareil", oven_temp_c: "température du four", ingredients: "ingrédients",
  name: "nom", quantity: "quantité", unit: "unité", store: "enseigne", scope: "part", lego: "Lego",
  starch_options: "féculents", macros_athlete: "macros", protein_g: "protéines (g)", carbs_g: "glucides (g)",
  fat_g: "lipides (g)", storage: "conservation", steps_md: "étapes", cooked_veg_swap: "remplacement cuit",
  prep_active_min: "temps actif", temps_cuisson_autonome_min: "cuisson autonome", yield_athlete_meals: "rendement",
  sos_kind: "type de fiche SOS", extra_tasks: "tâches secondaires", label: "libellé", kids_task: "atelier enfants",
  office_friendly: "boîte bureau", starch_included: "plat complet", reheat_steps: "réchauffage", servings_famille: "parts famille",
  keeps_days: "jours de conservation", mode: "mode", instructions: "instructions",
  kind: "type", base: "base", base_type: "type de base", base_yield_g: "poids cuit obtenu",
};

/** Chemin d'erreur lisible (« ingrédients › n°3 › nom ») ; accepte aussi « ingredients.2.name ». */
export function readablePath(path: readonly PropertyKey[] | string): string {
  if (typeof path === "string") path = path ? path.split(".").map((p) => (/^\d+$/.test(p) ? Number(p) : p)) : [];
  return path
    .map((p) => (typeof p === "number" ? `n°${p + 1}` : (FIELD_LABEL[String(p)] ?? String(p))))
    .join(" › ");
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/**
 * Analyse un fichier de recettes (tableau, ou `{ version: 1, recipes: [...] }`) : statut de chaque
 * recette (nouvelle, remplacée, ignorée car déjà présente, en erreur), slugs dupliqués signalés.
 */
export function previewRecipeImport(
  raw: unknown,
  /** Recettes déjà en base : slug → créneaux comptés dans le catalogue (vide pour une fiche SOS). */
  existing: ReadonlyMap<string, readonly MealSlot[]> | ReadonlySet<string>,
  overwrite: boolean,
  existingCatalog: Record<MealSlot, number>,
  /** Recettes déjà en base (bases et plats qui les utilisent) : contrôle des références aux bases. */
  existingRecipes: ReadonlyMap<string, CatalogEntry> = new Map(),
): ImportPreview {
  const empty = { nouvelle: 0, remplacee: 0, ignoree: 0, erreur: 0 };
  const existingSlots = (slug: string): readonly MealSlot[] => (existing instanceof Map ? (existing.get(slug) ?? []) : []);
  const wrapped = !Array.isArray(raw) && raw && typeof raw === "object" ? (raw as { recipes?: unknown; version?: unknown }) : null;
  if (wrapped && wrapped.version !== undefined && wrapped.version !== 1)
    return { fileError: "Version de fichier inconnue (attendu : \"version\": 1)", items: [], counts: empty, catalogAfter: existingCatalog, valid: [] };
  const list = Array.isArray(raw) ? raw : wrapped && Array.isArray(wrapped.recipes) ? wrapped.recipes : null;
  if (!list) return { fileError: "Format attendu : un tableau de recettes, ou { \"version\": 1, \"recipes\": [ … ] }", items: [], counts: empty, catalogAfter: existingCatalog, valid: [] };
  if (list.length > 1000) return { fileError: "Trop de recettes dans un seul fichier (1000 au maximum)", items: [], counts: empty, catalogAfter: existingCatalog, valid: [] };

  const seen = new Map<string, number>();
  const valid: Recipe[] = [];
  const catalogAfter = { ...existingCatalog };
  const candidates: { index: number; r: Recipe }[] = [];
  const items: ImportItem[] = list.map((item, index) => {
    const obj = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const title = str(obj.title) ?? str(obj.titre) ?? str(obj.slug) ?? `Recette n°${index + 1}`;
    const parsed = RecipeSchema.safeParse(item);
    // Identifiant dupliqué : signalé même si la première occurrence est elle-même en erreur.
    const rawSlug = parsed.success ? parsed.data.slug : str(obj.slug);
    const dup = rawSlug ? seen.get(rawSlug) : undefined;
    if (rawSlug && dup === undefined) seen.set(rawSlug, index);
    if (!parsed.success) {
      const errors = parsed.error.issues.slice(0, 8).map((i) => (i.path.length ? `${readablePath(i.path)} : ${i.message}` : i.message));
      if (dup !== undefined) errors.unshift(`identifiant « ${rawSlug} » déjà utilisé par la recette n°${dup + 1} du fichier`);
      return { index, slug: rawSlug, title, slots: [], status: "erreur" as const, errors };
    }
    const r = parsed.data;
    if (dup !== undefined) return { index, slug: r.slug, title: r.title, slots: r.slots, status: "erreur" as const, errors: [`identifiant « ${r.slug} » déjà utilisé par la recette n°${dup + 1} du fichier`] };
    const exists = existing.has(r.slug);
    const status: ImportItemStatus = !exists ? "nouvelle" : overwrite ? "remplacee" : "ignoree";
    if (status !== "ignoree") candidates.push({ index, r });
    return { index, slug: r.slug, title: r.title, slots: r.slots, status, errors: [] };
  });

  // Références aux bases (catalogue après import), recalculées tant qu'une recette tombe en erreur :
  // un plat ne s'appuie jamais sur une base du fichier elle-même refusée.
  const refErrors = new Map<number, string[]>();
  for (let pass = 0; pass <= candidates.length; pass++) {
    const after = new Map(existingRecipes);
    for (const c of candidates) if (!refErrors.has(c.index)) after.set(c.r.slug, catalogEntry(c.r));
    let changed = false;
    for (const c of candidates) {
      if (refErrors.has(c.index)) continue;
      const before = existingRecipes.get(c.r.slug);
      const issues = [
        ...baseReferenceIssues(c.r, after),
        ...(before ? baseChangeIssues(before, c.r, dependentsOf(before.slug, after.values()).filter((d) => d.slug !== c.r.slug)) : []),
      ];
      if (issues.length === 0) continue;
      refErrors.set(c.index, issues.slice(0, 8).map((i) => `${readablePath(i.path)} : ${i.message}`));
      changed = true;
    }
    if (!changed) break;
  }
  for (const c of candidates) {
    const errors = refErrors.get(c.index);
    if (errors) {
      items[c.index] = { ...items[c.index]!, status: "erreur", errors };
      continue;
    }
    valid.push(c.r);
    // Recette remplacée : ses anciens créneaux sortent du décompte avant d'ajouter les nouveaux.
    for (const s of existingSlots(c.r.slug)) catalogAfter[s] -= 1;
    if (!c.r.is_sos) for (const s of c.r.slots) catalogAfter[s] += 1;
  }
  const counts = { ...empty };
  for (const i of items) counts[i.status] += 1;
  return { fileError: null, items, counts, catalogAfter, valid };
}

/** Retire les virgules finales (« , } » / « , ] ») HORS des chaînes : le contenu des textes n'est jamais touché. */
export function stripTrailingCommas(text: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (inString) {
      out += c;
      if (c === "\\") out += text[++i] ?? "";
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') {
      inString = true;
      out += c;
      continue;
    }
    if (c === ",") {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j]!)) j++;
      if (text[j] === "}" || text[j] === "]") continue; // virgule finale : ignorée
    }
    out += c;
  }
  return out;
}

/** Lecture du texte d'un fichier JSON (BOM et virgules finales tolérés ; messages en français). */
export function parseRecipeFileText(text: string): { ok: true; raw: unknown } | { ok: false; error: string } {
  const clean = text.replace(/^\uFEFF/, "");
  if (!clean.trim()) return { ok: false, error: "Fichier vide" };
  try {
    return { ok: true, raw: JSON.parse(clean) };
  } catch {
    // Les virgules finales sont retirées sans toucher aux retours à la ligne : les numéros de ligne restent justes.
    const stripped = stripTrailingCommas(clean);
    try {
      return { ok: true, raw: JSON.parse(stripped) };
    } catch (e) {
      const msg = (e as Error).message;
      const byLine = /line (\d+)/.exec(msg);
      const byPos = /position (\d+)/.exec(msg);
      const line = byLine ? Number(byLine[1]) : byPos ? stripped.slice(0, Number(byPos[1])).split("\n").length : null;
      return { ok: false, error: `Ce fichier n'est pas un JSON valide${line ? ` (vers la ligne ${line})` : ""}. Vérifie les guillemets, virgules et accolades.` };
    }
  }
}

export const emptyCatalog = (): Record<MealSlot, number> => Object.fromEntries(MEAL_SLOTS.map((s) => [s, 0])) as Record<MealSlot, number>;

"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { defaultMenuWeekFor, localNow, requireRole } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { refreshWeek } from "@/server/services/menu";
import { convertRecipe, deleteRecipe, duplicateRecipe, importFromPreview, previewImport, saveRecipe, type ImportResult, type Issue } from "@/server/services/recipes";
import { parseRecipeFileText, type ImportPreview } from "@/domain/recipeImport";
import { readFileSync } from "node:fs";
import { getEnv } from "@/server/env";
import { parseSteps } from "@/domain/cookView";
import { fireDueCookTimers, startCookTimer, stopCookTimer } from "@/server/services/cookTimers";
import { getRecipe, setRecipeFeedback } from "@/server/services/recipes";
import { isRating, SEASONS } from "@/domain/recipeFeedback";
import { getNotifier } from "@/server/telegram/notifier";

export type RecipeFormState = { issues: Issue[] } | null;
export type ImportState = (ImportResult & { parseError?: undefined }) | { ok: false; issues: Issue[]; parseError?: string } | null;

/** Une recette modifiée change la liste de courses et le batch des semaines en cours. */
function refreshMenus() {
  const db = getDb();
  const now = localNow();
  for (const w of defaultMenuWeekFor(now.date)) refreshWeek(db, w, now);
  revalidatePath("/", "layout");
}

export async function saveRecipeAction(_prev: RecipeFormState, fd: FormData): Promise<RecipeFormState> {
  await requireRole();
  let raw: unknown;
  try {
    raw = JSON.parse(String(fd.get("payload") ?? ""));
  } catch {
    return { issues: [{ path: "", message: "Formulaire illisible" }] };
  }
  const idField = fd.get("id");
  const id = idField ? z.coerce.number().int().positive().parse(idField) : undefined;
  const res = saveRecipe(getDb(), raw, id);
  if (!res.ok) return { issues: res.issues };
  refreshMenus();
  redirect(`/recettes/${res.id}?saved=1`);
}

/** Étape 6 bis : prendre des lignes de la recette sur les bases du batch (Athlète seulement). */
export async function convertRecipeAction(_prev: RecipeFormState, fd: FormData): Promise<RecipeFormState> {
  await requireRole();
  const id = z.coerce.number().int().positive().parse(fd.get("id"));
  const indexes = fd.getAll("line").map((v) => z.coerce.number().int().min(0).parse(v));
  const res = convertRecipe(getDb(), id, indexes);
  if (!res.ok) return { issues: res.issues };
  refreshMenus();
  redirect(`/recettes/${id}/modifier?converted=1`);
}

export async function deleteRecipeAction(fd: FormData) {
  await requireRole();
  deleteRecipe(getDb(), z.coerce.number().int().positive().parse(fd.get("id")));
  refreshMenus();
  redirect("/recettes");
}

/** Note de 1 à 5 (0 = effacer la note). Athlète seulement ; la fiche n'est pas modifiée. */
export async function rateRecipeAction(fd: FormData) {
  await requireRole();
  const id = z.coerce.number().int().positive().parse(fd.get("id"));
  const n = z.coerce.number().int().min(0).max(5).parse(fd.get("rating"));
  setRecipeFeedback(getDb(), id, { rating: isRating(n) ? n : null });
  revalidatePath("/", "layout");
}

/** Retrait du menu : de mon catalogue (`mine`), signalé pour le catalogue général (`general`), ou remise au menu (vide). */
export async function retireRecipeAction(fd: FormData) {
  await requireRole();
  const id = z.coerce.number().int().positive().parse(fd.get("id"));
  const retired = z.enum(["mine", "general", ""]).parse(fd.get("retired") ?? "");
  setRecipeFeedback(getDb(), id, { retired: retired === "" ? null : retired });
  revalidatePath("/", "layout");
}

/** Saisons où la recette peut être proposée (cases à cocher ; aucune ou toutes = toute l'année). */
export async function seasonsRecipeAction(fd: FormData) {
  await requireRole();
  const id = z.coerce.number().int().positive().parse(fd.get("id"));
  const seasons = z.array(z.enum(SEASONS)).parse(fd.getAll("season"));
  setRecipeFeedback(getDb(), id, { seasons });
  revalidatePath("/", "layout");
}

export async function duplicateRecipeAction(fd: FormData) {
  await requireRole();
  const copy = duplicateRecipe(getDb(), z.coerce.number().int().positive().parse(fd.get("id")));
  revalidatePath("/recettes");
  redirect(copy ? `/recettes/${copy}/modifier` : "/recettes");
}

/**
 * Catalogue de départ livré avec l'application (79 recettes dans les cibles, dont les bases du batch) : ajoute
 * celles qui manquent, sans jamais toucher aux recettes déjà présentes.
 */
export async function importStarterAction(_prev: ImportState, _fd: FormData): Promise<ImportState> {
  await requireRole();
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(getEnv().SEED_PATH, "utf8"));
  } catch {
    return { ok: false, issues: [], parseError: "Catalogue de départ introuvable sur le serveur" };
  }
  const res = importFromPreview(getDb(), previewImport(getDb(), raw, false), false, false);
  if (res.ok) refreshMenus();
  return res;
}

/** Aperçu sans écriture, envoyé au navigateur (sans le détail des recettes validées). */
export type PreviewState = { ok: true; preview: Omit<ImportPreview, "valid"> } | { ok: false; error: string } | null;

const MAX_IMPORT_BYTES = 2_000_000;

function readImport(fd: FormData): { ok: true; raw: unknown } | { ok: false; error: string } {
  const text = String(fd.get("json") ?? "");
  if (Buffer.byteLength(text, "utf8") > MAX_IMPORT_BYTES) return { ok: false, error: "Fichier trop volumineux (2 Mo max)" };
  return parseRecipeFileText(text);
}

export async function previewImportAction(_prev: PreviewState, fd: FormData): Promise<PreviewState> {
  await requireRole();
  const read = readImport(fd);
  if (!read.ok) return read;
  const { valid: _, ...preview } = previewImport(getDb(), read.raw, fd.get("overwrite") === "on");
  return { ok: true, preview };
}

/** Import : l'aperçu est recalculé côté serveur (jamais celui du navigateur). */
export async function importValidRecipesAction(_prev: ImportState, fd: FormData): Promise<ImportState> {
  await requireRole();
  const read = readImport(fd);
  if (!read.ok) return { ok: false, issues: [], parseError: read.error };
  const overwrite = fd.get("overwrite") === "on";
  const res = importFromPreview(getDb(), previewImport(getDb(), read.raw, overwrite), overwrite, fd.get("partial") === "on");
  if (res.ok) refreshMenus();
  return res;
}


/**
 * Minuteur de la vue « Cuisiner » : gardé côté serveur pour prévenir par Telegram à l'heure de fin, même
 * écran verrouillé. Le libellé vient de la fiche (jamais du navigateur). `false` : Telegram non configuré.
 */
export async function startCookTimerAction(recipeId: number, stepN: number, minutes: number): Promise<boolean> {
  await requireRole();
  const recipe = getRecipe(getDb(), recipeId);
  const step = recipe ? parseSteps(recipe.steps_md).find((s) => s.n === stepN) : undefined;
  if (!recipe || !step || !step.timers.includes(minutes)) return false;
  const endsAt = Date.now() + minutes * 60_000;
  const key = `${recipeId}:${stepN}:${minutes}`;
  startCookTimer(getDb(), { key, label: `${recipe.title} — étape ${stepN} (${minutes} min) : ${step.text}`.slice(0, 300), endsAt });
  // À l'heure exacte ; la vérification de chaque minute rattrape un redémarrage du serveur.
  setTimeout(() => void fireDueCookTimers(getDb(), getNotifier(), Date.now()).catch(() => undefined), minutes * 60_000 + 500).unref?.();
  return !!getNotifier()?.chatIds.athlete;
}

export async function stopCookTimerAction(recipeId: number, stepN: number, minutes: number): Promise<void> {
  await requireRole();
  stopCookTimer(getDb(), `${recipeId}:${stepN}:${minutes}`);
}

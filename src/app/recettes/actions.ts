"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { defaultMenuWeekFor, localNow, requireRole } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { refreshWeek } from "@/server/services/menu";
import { deleteRecipe, duplicateRecipe, importFromPreview, importRecipes, previewImport, saveRecipe, type ImportResult, type Issue } from "@/server/services/recipes";
import { parseRecipeFileText, type ImportPreview } from "@/domain/recipeImport";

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

export async function deleteRecipeAction(fd: FormData) {
  await requireRole();
  deleteRecipe(getDb(), z.coerce.number().int().positive().parse(fd.get("id")));
  refreshMenus();
  redirect("/recettes");
}

export async function duplicateRecipeAction(fd: FormData) {
  await requireRole();
  const copy = duplicateRecipe(getDb(), z.coerce.number().int().positive().parse(fd.get("id")));
  revalidatePath("/recettes");
  redirect(copy ? `/recettes/${copy}` : "/recettes");
}

/** Aperçu sans écriture, envoyé au navigateur (sans le détail des recettes validées). */
export type PreviewState = { ok: true; preview: Omit<ImportPreview, "valid"> } | { ok: false; error: string } | null;

const MAX_IMPORT_CHARS = 2_000_000;

function readImport(fd: FormData): { ok: true; raw: unknown } | { ok: false; error: string } {
  const text = String(fd.get("json") ?? "");
  if (text.length > MAX_IMPORT_CHARS) return { ok: false, error: "Fichier trop volumineux (2 Mo max)" };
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

export async function importRecipesAction(_prev: ImportState, fd: FormData): Promise<ImportState> {
  await requireRole();
  const text = String(fd.get("json") ?? "");
  if (text.length > 2_000_000) return { ok: false, issues: [], parseError: "Fichier trop volumineux (2 Mo max)" };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { ok: false, issues: [], parseError: `JSON invalide : ${(e as Error).message}` };
  }
  const res = importRecipes(getDb(), raw, fd.get("overwrite") === "on");
  if (res.ok) refreshMenus();
  return res;
}

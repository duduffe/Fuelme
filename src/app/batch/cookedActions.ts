"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { SLOT_LABEL } from "@/components/labels";
import { formatDay } from "@/components/ui";
import { isoWeekday, weekStart as mondayOf } from "@/domain/time";
import { setFlash } from "@/server/flash";
import { localNow, requireRole } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { adjustCooked, cookedDays, cookedKey, eatCookedNow } from "@/server/services/cooked";
import { getRecipe } from "@/server/services/recipes";
import { markCooked, setCookedDay, unmarkCooked } from "@/server/services/fridgeSync";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const monday = date.refine((d) => mondayOf(d) === d, "La semaine doit commencer un lundi");
const rowId = z.coerce.number().int().positive();
const Task = z.object({ recipeId: rowId, part: z.enum(["batch", "midweek"]) });
const taskOf = (fd: FormData) => Task.parse({ recipeId: fd.get("recipe"), part: fd.get("part") });

/** Batch : « Cuisiné » sur un plat ou une base (bascule). */
export async function toggleCookedAction(fd: FormData) {
  await requireRole();
  const week = monday.parse(fd.get("week"));
  const task = taskOf(fd);
  if (cookedDays(getDb(), week).has(cookedKey(task.recipeId, task.part))) unmarkCooked(getDb(), week, task, localNow());
  else markCooked(getDb(), week, [task], localNow());
  revalidatePath("/", "layout");
}

/** Batch : « Tout est cuisiné » (sauf « Pas cuisiné » et le mini-batch du mercredi). */
export async function allCookedAction(fd: FormData) {
  await requireRole();
  const n = markCooked(getDb(), monday.parse(fd.get("week")), "all", localNow());
  await setFlash(n > 0 ? `Cuisiné : ${n} préparation${n > 1 ? "s" : ""}, maintenant dans Mon frigo` : "Tout était déjà marqué");
  revalidatePath("/", "layout");
}

/** Jour de cuisson corrigé : la date limite suit. */
export async function setCookedDayAction(fd: FormData) {
  await requireRole();
  setCookedDay(getDb(), monday.parse(fd.get("week")), taskOf(fd), date.parse(fd.get("day")), localNow());
  revalidatePath("/", "layout");
}

/** Plat déjà cuisiné : un repas de plus ou de moins. */
export async function adjustCookedAction(fd: FormData) {
  await requireRole(["athlete", "conjoint"]);
  adjustCooked(getDb(), rowId.parse(fd.get("id")), fd.get("delta") === "1" ? 1 : -1);
  revalidatePath("/", "layout");
}

/** SOS : un plat déjà cuisiné passe au prochain repas d'aujourd'hui, en échange du repas où il était prévu. */
export async function eatNowAction(fd: FormData) {
  await requireRole();
  const id = rowId.parse(fd.get("recipe"));
  const res = eatCookedNow(getDb(), id, localNow());
  const title = (r: number | null) => getRecipe(getDb(), r ?? -1)?.title ?? "le plat prévu";
  const later = res?.from ? `${formatDay(res.from.date, isoWeekday(res.from.date))}, ${SLOT_LABEL[res.from.slot].toLowerCase()}` : "";
  await setFlash(!res
    ? "Ce plat ne convient plus à ce repas"
    : `${res.slot === "dejeuner" ? "Ce midi" : "Ce soir"} : ${title(id)}.${!res.from ? "" : res.moved ? ` ${title(res.replaced)} passe à ${later}.` : ` Repas libre à choisir : ${later}.`}`);
  revalidatePath("/", "layout");
}

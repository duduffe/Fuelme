"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { dishName } from "@/domain/plate";
import { weekStart } from "@/domain/time";
import { setFlash } from "@/server/flash";
import { localNow, requireRole } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { batchStartsToday } from "@/server/services/batchMove";
import { doneInBatch, startBatch, undoInBatch } from "@/server/services/batchRun";
import { armCookTimers } from "@/server/services/cookTimers";
import { toggleSkipped } from "@/server/services/fridgeSync";
import { getWeek } from "@/server/services/menu";
import { getRecipe } from "@/server/services/recipes";
import { getNotifier } from "@/server/telegram/notifier";

const monday = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => weekStart(d) === d, "La semaine doit commencer un lundi");
const weekOf = (fd: FormData) => monday.parse(fd.get("week"));

/** Les rappels suivent l'étape : le prochain part à l'heure exacte. */
function refresh() {
  armCookTimers(getDb(), getNotifier);
  revalidatePath("/", "layout");
}

/** « Je commence » : le batch, ou sa suite du mercredi. */
export async function startBatchAction(fd: FormData) {
  await requireRole(["athlete", "conjoint"]);
  const part = z.enum(["batch", "midweek"]).parse(fd.get("part"));
  if (part === "batch") batchStartsToday(getDb(), weekOf(fd), localNow());
  startBatch(getDb(), weekOf(fd), localNow(), Date.now(), part);
  refresh();
}

/** « C'est lancé », « C'est fait », « 5 min de plus » : l'un ou l'autre peut toucher le bouton. */
export async function batchStepAction(fd: FormData) {
  await requireRole(["athlete", "conjoint"]);
  doneInBatch(getDb(), weekOf(fd), z.string().max(160).parse(fd.get("step")), localNow(), Date.now());
  refresh();
}

export async function undoBatchStepAction(fd: FormData) {
  await requireRole(["athlete", "conjoint"]);
  undoInBatch(getDb(), weekOf(fd), localNow(), Date.now());
  refresh();
}

/** « Fais sans ce plat » : ses étapes disparaissent, ses repas sont remplacés le moment venu. */
export async function skipDishAction(fd: FormData) {
  await requireRole();
  const [week, recipe] = [weekOf(fd), getRecipe(getDb(), z.coerce.number().int().positive().parse(fd.get("recipe")))];
  if (!recipe || getWeek(getDb(), week)?.shopping.notCooked?.includes(recipe.id)) return;
  toggleSkipped(getDb(), week, recipe.id, localNow());
  await setFlash(`Sans « ${dishName(recipe.title)} » : ses repas seront remplacés tout seuls.`);
  refresh();
}

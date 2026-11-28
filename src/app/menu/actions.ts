"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { MEAL_SLOTS } from "@/domain/types";
import { weekStart as mondayOf } from "@/domain/time";
import { setFlash } from "@/server/flash";
import { localNow, requireRole } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { chooseMeal, generateWeek, swapMeal, toggleShoppingItem } from "@/server/services/menu";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const monday = date.refine((d) => mondayOf(d) === d, "La semaine doit commencer un lundi");

export async function generateMenuAction(fd: FormData) {
  await requireRole();
  generateWeek(getDb(), monday.parse(fd.get("week")), localNow());
  revalidatePath("/", "layout");
}

export async function swapMealAction(fd: FormData) {
  await requireRole();
  const res = swapMeal(getDb(), monday.parse(fd.get("week")), date.parse(fd.get("date")), z.enum(MEAL_SLOTS).parse(fd.get("slot")), localNow());
  if (!res) await setFlash("Menu introuvable : génère d'abord la semaine");
  revalidatePath("/", "layout");
}

export async function toggleItemAction(fd: FormData) {
  await requireRole();
  toggleShoppingItem(getDb(), monday.parse(fd.get("week")), z.string().max(200).parse(fd.get("key")));
  revalidatePath("/courses");
}

/** « Choisir un plat précis » : revalidé côté serveur (jamais une recette incompatible). */
export async function setMealAction(fd: FormData) {
  await requireRole();
  const week = monday.parse(fd.get("week"));
  const res = chooseMeal(getDb(), week, date.parse(fd.get("date")), z.enum(MEAL_SLOTS).parse(fd.get("slot")), z.coerce.number().int().positive().parse(fd.get("recipe")), localNow());
  if (res === null) await setFlash("Menu introuvable : génère d'abord la semaine");
  else if (res === "incompatible") await setFlash("Ce plat n'est pas compatible avec ce repas (couleur, bureau, allègement, allergie du conjoint ou déjà 2 plats complets cette semaine)");
  revalidatePath("/", "layout");
  redirect(`/menu?w=${week}`);
}

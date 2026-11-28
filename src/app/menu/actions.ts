"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { MEAL_SLOTS } from "@/domain/types";
import { weekStart as mondayOf } from "@/domain/time";
import { setFlash } from "@/server/flash";
import { localNow, requireRole } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { generateWeek, swapMeal, toggleShoppingItem } from "@/server/services/menu";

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

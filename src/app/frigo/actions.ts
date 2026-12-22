"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { SLOT_LABEL } from "@/components/labels";
import { formatDay } from "@/components/ui";
import { cutById } from "@/domain/purchases";
import { isoWeekday, weekStart as mondayOf } from "@/domain/time";
import { MEAL_SLOTS } from "@/domain/types";
import { setFlash } from "@/server/flash";
import { localNow, requireRole } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { addFoods, clearFridge, deleteFood, weighMeat } from "@/server/services/fridge";
import { placeMeal, startManualWeek } from "@/server/services/menu";
import { deletePurchase, PURCHASE_MAX_G } from "@/server/services/purchases";
import { getRecipe } from "@/server/services/recipes";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const monday = date.refine((d) => mondayOf(d) === d, "La semaine doit commencer un lundi");
const rowId = z.coerce.number().int().positive();

/** Le frigo se remplit depuis les deux profils ; seul l'Athlète place des plats au menu. */
export async function addFoodsAction(fd: FormData) {
  const role = await requireRole(["athlete", "conjoint"]);
  const text = z.string().max(4000).catch("").parse(fd.get("text"));
  const { added, meat } = addFoods(getDb(), text, { weekStart: monday.parse(fd.get("week")), today: localNow().date, addedBy: role });
  const names = [...meat, ...added];
  await setFlash(names.length === 0 ? "Écris au moins un aliment, par exemple « courgettes, 6 œufs, feta »" : names.length <= 3 ? `Noté : ${names.join(", ")}` : `${names.length} aliments notés`);
  revalidatePath("/", "layout");
}

export async function deleteFoodAction(fd: FormData) {
  await requireRole(["athlete", "conjoint"]);
  deleteFood(getDb(), rowId.parse(fd.get("id")));
  revalidatePath("/", "layout");
}

export async function clearFridgeAction() {
  await requireRole(["athlete", "conjoint"]);
  clearFridge(getDb());
  await setFlash("Frigo vidé (la viande achetée est gardée)");
  revalidatePath("/", "layout");
}

export async function weighMeatAction(fd: FormData) {
  const role = await requireRole(["athlete", "conjoint"]);
  const cut = z.string().max(40).parse(fd.get("cut") ?? "");
  // Grammes ou kilos : « 1,2 » ou « 1.2 » = 1,2 kg ; « 1200 » = 1 200 g.
  const raw = Number(String(fd.get("grams") ?? "").replace(",", ".").replace(/\s/g, ""));
  const grams = raw > 0 && raw < 20 ? Math.round(raw * 1000) : Math.round(raw);
  const ok = weighMeat(getDb(), rowId.parse(fd.get("id")), cut, grams, { weekStart: monday.parse(fd.get("week")), addedBy: role });
  await setFlash(ok ? `Noté : ${cutById(cut)!.label}, ${grams} g` : `Poids à indiquer en grammes (entre 1 et ${PURCHASE_MAX_G})`);
  revalidatePath("/", "layout");
}

export async function deletePurchaseAction(fd: FormData) {
  await requireRole(["athlete", "conjoint"]);
  deletePurchase(getDb(), rowId.parse(fd.get("id")), monday.parse(fd.get("week")));
  revalidatePath("/", "layout");
}

/** Place une recette sur un repas : revalidé côté serveur (mêmes contraintes que « Choisir un plat »). */
export async function placeMealAction(fd: FormData) {
  await requireRole();
  const week = monday.parse(fd.get("week"));
  const day = date.parse(fd.get("date"));
  const slot = z.enum(MEAL_SLOTS).parse(fd.get("slot"));
  const id = rowId.parse(fd.get("recipe"));
  const res = placeMeal(getDb(), week, day, slot, id, localNow());
  await setFlash(res === "incompatible"
    ? "Ce plat ne convient plus à ce repas : choisis un autre jour"
    : `Au menu : ${getRecipe(getDb(), id)?.title ?? "plat"}, ${formatDay(day, isoWeekday(day))}, ${SLOT_LABEL[slot].toLowerCase()}`);
  revalidatePath("/", "layout");
  redirect(`/frigo?w=${week}`);
}

/** « Choisir mes repas moi-même » : ouvre la semaine sans plat. */
export async function startManualWeekAction(fd: FormData) {
  await requireRole();
  const week = monday.parse(fd.get("week"));
  startManualWeek(getDb(), week, localNow());
  revalidatePath("/", "layout");
  redirect(`/menu?w=${week}`);
}

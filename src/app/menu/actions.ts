"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { dishName } from "@/domain/plate";
import { MEAL_SLOTS } from "@/domain/types";
import { isoWeekday, weekStart as mondayOf } from "@/domain/time";
import { setFlash } from "@/server/flash";
import { localNow, requireRole } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { chooseMeal, generateWeek, getWeek, swapMeal } from "@/server/services/menu";
import { cartAll, toggleCart, toggleSkipped } from "@/server/services/fridgeSync";
import { getRecipe } from "@/server/services/recipes";
import { setWeekWish } from "@/server/services/wishes";
import { parseFoods } from "@/domain/without";
import { replaceLacking } from "@/server/services/repair";
import { sendShoppingTelegram, sendShoppingTodoist, shoppingLines } from "@/server/services/shoppingExport";
import { getNotifier } from "@/server/telegram/notifier";
import { getEnv } from "@/server/env";
import { getConfig } from "@/server/connections";
import { placeTreat } from "@/server/services/treats";
import { formatDay } from "@/components/ui";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const monday = date.refine((d) => mondayOf(d) === d, "La semaine doit commencer un lundi");

export async function generateMenuAction(fd: FormData) {
  await requireRole();
  generateWeek(getDb(), monday.parse(fd.get("week")), localNow());
  revalidatePath("/", "layout");
}

/** « Semaine sans… » et « semaine pas chère ». */
export async function saveWishAction(fd: FormData) {
  await requireRole();
  const week = monday.parse(fd.get("week"));
  await setFlash(setWeekWish(getDb(), week, { without: parseFoods(fd.getAll("without").map(String)), cheap: fd.get("cheap") === "on" }, localNow()));
  revalidatePath("/", "layout");
  redirect(`/menu?w=${week}`);
}

export async function swapMealAction(fd: FormData) {
  await requireRole();
  const week = monday.parse(fd.get("week"));
  const day = date.parse(fd.get("date"));
  const slot = z.enum(MEAL_SLOTS).parse(fd.get("slot"));
  const before = getWeek(getDb(), week)?.menu[day]?.[slot]?.recipeId ?? null;
  const res = swapMeal(getDb(), week, day, slot, localNow());
  if (!res) await setFlash("Menu introuvable : génère d'abord la semaine");
  // Aucun autre plat disponible (tous déjà cuisinés cette semaine ou incompatibles) : on le dit.
  else if ((res.menu[day]?.[slot]?.recipeId ?? null) === before)
    await setFlash("Aucun autre plat disponible pour ce repas cette semaine : ajoute des recettes");
  revalidatePath("/", "layout");
}

export async function toggleItemAction(fd: FormData) {
  await requireRole();
  const list = z.enum(["cart", "home", "missing", "restock"]).catch("cart").parse(fd.get("list"));
  toggleCart(getDb(), monday.parse(fd.get("week")), z.string().max(200).parse(fd.get("key")), localNow(), list);
  revalidatePath("/", "layout");
}

/** « Tout est acheté », ou « Je n'ai pas encore fait les courses ». */
export async function finishShoppingAction(fd: FormData) {
  await requireRole();
  cartAll(getDb(), monday.parse(fd.get("week")), localNow(), fd.get("done") === "1");
  revalidatePath("/", "layout");
}

/** « Change ces repas » : un autre plat à chaque repas auquel il manque quelque chose. */
export async function fixMealsAction(fd: FormData) {
  await requireRole();
  const db = getDb();
  const { repairs, toBuy } = replaceLacking(db, monday.parse(fd.get("week")), localNow());
  const [first] = repairs;
  const more = toBuy.slice(0, 4).map((i) => i.name).join(", ") + (toBuy.length > 4 ? ` et ${toBuy.length - 4} de plus` : "");
  await setFlash(!first
    ? "Aucun autre plat ne convient. Le jour venu, touche « Un imprévu ? »."
    : `${repairs.length > 1 ? `${repairs.length} repas changés.` : `${formatDay(first.date, isoWeekday(first.date))} : ${dishName(getRecipe(db, first.after)?.title ?? "un autre plat")}.`} ${toBuy.length ? `En plus dans ta liste : ${more}.` : "Rien de plus à acheter."}`);
  revalidatePath("/", "layout");
}

/** Envoi de la liste restante sur Telegram (Athlète ou Conjoint). */
export async function sendShoppingTelegramAction(fd: FormData) {
  await requireRole();
  const week = monday.parse(fd.get("week"));
  const to = z.enum(["athlete", "conjoint"]).parse(fd.get("to"));
  const res = await sendShoppingTelegram(getDb(), getNotifier(), week, localNow(), to);
  await setFlash(res.message);
  revalidatePath("/courses");
}

/** Envoi vers Todoist (facultatif : TODOIST_API_TOKEN + TODOIST_PROJECT_ID). */
export async function sendShoppingTodoistAction(fd: FormData) {
  await requireRole();
  const week = monday.parse(fd.get("week"));
  const env = getConfig(getDb(), getEnv());
  if (!env.TODOIST_API_TOKEN || !env.TODOIST_PROJECT_ID) {
    await setFlash("Todoist non configuré (Réglages → Connexions)");
    return revalidatePath("/courses");
  }
  const lines = shoppingLines(getDb(), week, localNow());
  const res = lines ? await sendShoppingTodoist(lines, { token: env.TODOIST_API_TOKEN, projectId: env.TODOIST_PROJECT_ID }, fetch, week) : { message: "Menu introuvable : génère d'abord la semaine" };
  await setFlash(res.message);
  revalidatePath("/courses");
}

/** « Choisir un plat précis » : revalidé côté serveur (jamais une recette incompatible). */
export async function setMealAction(fd: FormData) {
  await requireRole();
  const week = monday.parse(fd.get("week"));
  const res = chooseMeal(getDb(), week, date.parse(fd.get("date")), z.enum(MEAL_SLOTS).parse(fd.get("slot")), z.coerce.number().int().positive().parse(fd.get("recipe")), localNow());
  if (res === null) await setFlash("Menu introuvable : génère d'abord la semaine");
  else if (res === "incompatible") await setFlash("Ce plat n'est pas compatible avec ce repas (couleur, bureau, allègement, allergie du conjoint, déjà prévu ce jour-là ou déjà une préparation cette semaine, ou 2 plats complets atteints)");
  revalidatePath("/", "layout");
  redirect(`/menu?w=${week}`);
}

/** Récompense gagnée : le plat remplace le dîner choisi. */
export async function placeTreatAction(fd: FormData) {
  await requireRole();
  const day = date.parse(fd.get("date"));
  const slug = z.string().max(120).parse(fd.get("plat"));
  const res = placeTreat(getDb(), slug, day, localNow());
  await setFlash(
    res.ok
      ? `🎁 ${res.title} : au dîner du ${formatDay(day, isoWeekday(day))}, courses mises à jour`
      : res.message,
  );
  revalidatePath("/", "layout");
  redirect(res.ok ? `/menu?w=${mondayOf(day)}` : `/menu/recompense?plat=${encodeURIComponent(slug)}`);
}

/** Batch : « Pas cuisiné » sur un plat ou une base de la semaine (bascule). */
export async function toggleNotCookedAction(fd: FormData) {
  await requireRole();
  toggleSkipped(getDb(), monday.parse(fd.get("week")), z.coerce.number().int().positive().parse(fd.get("recipe")), localNow());
  revalidatePath("/", "layout");
}

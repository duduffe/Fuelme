"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { MEAL_SLOTS } from "@/domain/types";
import { isoWeekday, weekStart as mondayOf } from "@/domain/time";
import { setFlash } from "@/server/flash";
import { localNow, requireRole } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { chooseMeal, generateWeek, getWeek, swapMeal, toggleShoppingItem } from "@/server/services/menu";
import { toggleCart, toggleSkipped } from "@/server/services/fridgeSync";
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

export async function swapMealAction(fd: FormData) {
  await requireRole();
  const week = monday.parse(fd.get("week"));
  const day = date.parse(fd.get("date"));
  const slot = z.enum(MEAL_SLOTS).parse(fd.get("slot"));
  // « Remplacer » un repas touché (« Pas trouvé », « Pas cuisiné ») : remplaçant sans le même problème.
  const fix = fd.get("fix") === "1";
  const before = getWeek(getDb(), week)?.menu[day]?.[slot]?.recipeId ?? null;
  const res = swapMeal(getDb(), week, day, slot, localNow(), fix);
  if (!res) await setFlash("Menu introuvable : génère d'abord la semaine");
  // Aucun autre plat disponible (tous déjà cuisinés cette semaine ou incompatibles) : on le dit.
  else if ((res.menu[day]?.[slot]?.recipeId ?? null) === before)
    await setFlash(fix ? "Aucun remplaçant sans ce problème pour ce repas : choisis un plat à la main ou ajoute des recettes" : "Aucun autre plat disponible pour ce repas cette semaine : ajoute des recettes");
  revalidatePath("/", "layout");
}

export async function toggleItemAction(fd: FormData) {
  await requireRole();
  const list = z.enum(["cart", "home", "missing"]).catch("cart").parse(fd.get("list"));
  const week = monday.parse(fd.get("week"));
  const key = z.string().max(200).parse(fd.get("key"));
  if (list === "cart") toggleCart(getDb(), week, key, localNow());
  else toggleShoppingItem(getDb(), week, key, list);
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
  const name = (d: string) => formatDay(d, isoWeekday(d));
  await setFlash(
    res.ok
      ? `🎁 ${res.title} : au dîner du ${name(day)}, courses mises à jour${res.broken.length ? `. Le déjeuner du ${res.broken.map(name).join(" et du ")} reprenait les restes du dîner remplacé : pense à le changer` : ""}`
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

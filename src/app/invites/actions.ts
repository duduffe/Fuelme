"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { GUEST_MEAL_SLOTS, validateParty, type GuestParty } from "@/domain/guests";
import { weekStart as mondayOf } from "@/domain/time";
import { setFlash } from "@/server/flash";
import { localNow, requireRole } from "@/server/guard";
import { deleteGuestMeal, deleteGuestStay, saveGuestMeal, saveGuestStay } from "@/server/guests";
import { getDb } from "@/server/runtime";
import { chooseMeal, getWeek } from "@/server/services/menu";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const count = z.coerce.number().int().min(0).max(20).catch(0);

/** Convives saisis : adultes, gros mangeurs, enfants et part enfant (facultative). */
function party(fd: FormData): GuestParty {
  const portion = Number(fd.get("child_portion"));
  return {
    adults: count.parse(fd.get("adults")),
    bigEaters: count.parse(fd.get("big_eaters")),
    children: count.parse(fd.get("children")),
    ...(fd.get("child_portion") && Number.isFinite(portion) ? { childPortion: portion } : {}),
  };
}

const label = (fd: FormData) => String(fd.get("label") ?? "").trim().slice(0, 60);

/** Invités sur une période : la routine est gardée, les quantités sont multipliées. */
export async function addGuestStayAction(fd: FormData) {
  await requireRole();
  const from = date.parse(fd.get("from"));
  const to = date.parse(fd.get("to"));
  const slots = GUEST_MEAL_SLOTS.filter((s) => fd.getAll("slots").includes(s));
  const p = party(fd);
  const error = to < from ? "La date de fin doit suivre la date de début" : slots.length === 0 ? "Choisis au moins un repas (déjeuner ou dîner)" : validateParty(p);
  if (error) {
    await setFlash(error);
    return redirect("/invites");
  }
  saveGuestStay(getDb(), { ...p, label: label(fd), from, to, slots }, localNow().date);
  await setFlash("Invités ajoutés : les courses et le batch de la période en tiennent compte");
  revalidatePath("/", "layout");
  redirect("/invites");
}

export async function deleteGuestStayAction(fd: FormData) {
  await requireRole();
  deleteGuestStay(getDb(), z.string().max(40).parse(fd.get("id")));
  revalidatePath("/", "layout");
}

/**
 * Repas invités : convives, plat (garder le plat prévu ou un plat « à partager », revalidé comme
 * « Choisir un plat ») et option « alléger les autres repas du jour ».
 */
export async function saveGuestMealAction(fd: FormData) {
  await requireRole();
  const day = date.parse(fd.get("date"));
  const slot = z.enum(GUEST_MEAL_SLOTS as ["dejeuner", "diner"]).parse(fd.get("slot"));
  const week = mondayOf(day);
  const back = `/menu/invites?w=${week}&d=${day}&slot=${slot}`;
  const p = party(fd);
  const error = validateParty(p);
  if (error) {
    await setFlash(error);
    return redirect(back);
  }
  const db = getDb();
  const now = localNow();
  const recipe = z.coerce.number().int().positive().optional().catch(undefined).parse(fd.get("recipe") || undefined);
  if (recipe !== undefined && recipe !== getWeek(db, week)?.menu[day]?.[slot]?.recipeId) {
    const res = chooseMeal(db, week, day, slot, recipe, now);
    if (res === null || res === "incompatible") {
      await setFlash(res === null ? "Menu introuvable : génère d'abord la semaine" : "Ce plat n'est plus compatible avec ce repas : choisis-en un autre");
      return redirect(back);
    }
  }
  saveGuestMeal(db, { ...p, label: label(fd), date: day, slot, lighten: fd.get("lighten") === "on" }, now.date);
  await setFlash("Repas invités enregistré : la part des invités est ajoutée aux courses");
  revalidatePath("/", "layout");
  redirect(`/menu?w=${week}`);
}

export async function deleteGuestMealAction(fd: FormData) {
  await requireRole();
  const day = date.parse(fd.get("date"));
  deleteGuestMeal(getDb(), day, z.enum(GUEST_MEAL_SLOTS as ["dejeuner", "diner"]).parse(fd.get("slot")));
  await setFlash("Repas invités retiré");
  revalidatePath("/", "layout");
  redirect(`/menu?w=${mondayOf(day)}`);
}

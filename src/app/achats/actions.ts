"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { cutById } from "@/domain/purchases";
import { weekStart as mondayOf } from "@/domain/time";
import { setFlash } from "@/server/flash";
import { localNow, requireRole } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { addPurchase, deletePurchase, PURCHASE_MAX_G } from "@/server/services/purchases";

const monday = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => mondayOf(d) === d, "La semaine doit commencer un lundi");

/**
 * « J'ai acheté » : ouvert aussi au profil Conjoint (c'est souvent lui qui passe chez le boucher).
 * Le menu n'est pas régénéré ici : l'Athlète garde la main sur ses choix (« Régénérer » sur la page).
 */
export async function addPurchaseAction(fd: FormData) {
  const role = await requireRole(["athlete", "conjoint"]);
  const week = monday.parse(fd.get("week"));
  const cut = z.string().max(40).parse(fd.get("cut") ?? "");
  // Grammes ou kilos : « 1,2 » ou « 1.2 » = 1,2 kg ; « 1200 » = 1 200 g.
  const raw = Number(String(fd.get("grams") ?? "").replace(",", ".").replace(/\s/g, ""));
  const grams = raw > 0 && raw < 20 ? Math.round(raw * 1000) : Math.round(raw);
  if (!cutById(cut)) {
    await setFlash("Choisis d'abord ce que tu as acheté");
  } else if (!(grams > 0 && grams <= PURCHASE_MAX_G)) {
    await setFlash(`Poids à indiquer en grammes (entre 1 et ${PURCHASE_MAX_G})`);
  } else {
    addPurchase(getDb(), { cut, grams, weekStart: week, boughtOn: localNow().date, addedBy: role });
    await setFlash(`Noté : ${cutById(cut)!.label}, ${grams >= 1000 ? `${(grams / 1000).toLocaleString("fr-FR")} kg` : `${grams} g`}`);
  }
  revalidatePath("/", "layout");
}

export async function deletePurchaseAction(fd: FormData) {
  await requireRole(["athlete", "conjoint"]);
  deletePurchase(getDb(), z.coerce.number().int().positive().parse(fd.get("id")), monday.parse(fd.get("week")));
  revalidatePath("/", "layout");
}

"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { setFlash } from "@/server/flash";
import { localNow, requireRole } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { refreshWeek } from "@/server/services/menu";
import { refreshUsual } from "@/server/usual";
import { createVacation, deleteVacation, stopVacation } from "@/server/vacations";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Séances habituelles, menu, courses et batch des semaines touchées sont recalculés. */
function apply(weeks: readonly string[]) {
  const now = localNow();
  refreshUsual(getDb(), now);
  for (const w of weeks) refreshWeek(getDb(), w, now);
  revalidatePath("/", "layout");
}

export async function addVacationAction(fd: FormData) {
  await requireRole();
  const res = createVacation(getDb(), date.parse(fd.get("from")), date.parse(fd.get("to")), localNow());
  if ("error" in res) await setFlash(res.error);
  else {
    apply(res.weeks);
    await setFlash("Vacances notées : pas de menu ni de batch ces jours-là, et tes séries sont en pause");
  }
  redirect("/vacances");
}

export async function stopVacationAction() {
  await requireRole();
  apply(stopVacation(getDb(), localNow()));
  await setFlash("Bon retour ! On reprend dès maintenant, sans rien rattraper");
  redirect("/");
}

export async function deleteVacationAction(fd: FormData) {
  await requireRole();
  apply(deleteVacation(getDb(), z.string().max(40).parse(fd.get("id")), localNow()));
  await setFlash("Vacances retirées : les plats déjà prévus ces jours-là sont de retour");
  redirect("/vacances");
}

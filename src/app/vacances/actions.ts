"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { setFlash } from "@/server/flash";
import { localNow, requireRole } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { getNotifier } from "@/server/telegram/notifier";
import { refreshWeek } from "@/server/services/menu";
import { refreshUsual } from "@/server/usual";
import { createVacation, deleteVacation, stopVacation } from "@/server/vacations";
import { runWeek } from "@/server/weekReady";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Séances habituelles, menu, courses et batch des semaines touchées sont recalculés ; la semaine du retour se refait aussitôt. */
async function apply(weeks: readonly string[]) {
  const now = localNow();
  refreshUsual(getDb(), now);
  for (const w of weeks) refreshWeek(getDb(), w, now);
  await runWeek(getDb(), getNotifier(), now);
  revalidatePath("/", "layout");
}

export async function addVacationAction(fd: FormData) {
  await requireRole();
  const res = createVacation(getDb(), date.parse(fd.get("from")), date.parse(fd.get("to")), localNow());
  if ("error" in res) await setFlash(res.error);
  else {
    await apply(res.weeks);
    await setFlash("Vacances notées : pas de menu ni de batch ces jours-là, et tes séries sont en pause");
  }
  redirect("/vacances");
}

export async function stopVacationAction() {
  await requireRole();
  await apply(stopVacation(getDb(), localNow()));
  await setFlash("Bon retour ! On reprend dès maintenant, sans rien rattraper");
  redirect("/");
}

export async function deleteVacationAction(fd: FormData) {
  await requireRole();
  await apply(deleteVacation(getDb(), z.string().max(40).parse(fd.get("id")), localNow()));
  await setFlash("Vacances retirées : les plats déjà prévus ces jours-là sont de retour");
  redirect("/vacances");
}

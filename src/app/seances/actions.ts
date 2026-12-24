"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { USUAL_KIND_KEYS, type UsualSession } from "@/domain/usualSessions";
import { getSetting } from "@/server/db/settings";
import { setFlash } from "@/server/flash";
import { localNow, requireRole } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { saveUsualSessions } from "@/server/usual";

const Line = z.object({
  weekday: z.coerce.number().int().min(1).max(7),
  kind: z.enum(USUAL_KIND_KEYS),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  durationMin: z.coerce.number().int().min(10).max(300),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
});

/** « C'est bon, garde ces heures » : une seule fois, puis seulement si la semaine type change. */
export async function saveUsualAction(fd: FormData) {
  await requireRole();
  const db = getDb();
  const first = getSetting(db, "usual_sessions").confirmedOn === null;
  const line = (n: string) =>
    Line.safeParse({ weekday: fd.get(`weekday_${n}`), kind: fd.get(`kind_${n}`), time: fd.get(`time_${n}`), durationMin: fd.get(`duration_${n}`), from: String(fd.get(`from_${n}`) ?? "") || null });
  const items: UsualSession[] = [];
  for (let n = 0; n < 21 && fd.has(`kind_${n}`); n++) {
    if (fd.get(`off_${n}`) === "on") continue;
    const res = line(String(n));
    if (!res.success) {
      await setFlash("Une heure ou une durée est à revoir (10 à 300 minutes)");
      redirect("/seances");
    }
    items.push(res.data);
  }
  if (fd.get("weekday_new")) {
    const added = line("new");
    if (!added.success) {
      await setFlash("Séance ajoutée : donne aussi l'heure et la durée");
      redirect("/seances");
    }
    items.push(added.data);
  }
  const failed = saveUsualSessions(db, items, localNow());
  revalidatePath("/", "layout");
  await setFlash(failed ? failed.error : first ? "C'est noté. Fuelme place tes repas autour de ces heures." : "Heures habituelles enregistrées");
  redirect(failed || !first ? "/seances" : "/");
}

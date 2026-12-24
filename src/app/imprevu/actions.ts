"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { setFlash } from "@/server/flash";
import { localNow, requireRole } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { answerSurprise } from "@/server/surprise";
import { saveSurpriseNote } from "@/server/surpriseNote";
import { getNotifier } from "@/server/telegram/notifier";

/** Un imprévu choisi : la réponse s'affiche sur l'accueil, au-dessus de la consigne suivante. */
export async function surpriseAction(fd: FormData) {
  await requireRole();
  const db = getDb();
  const now = localNow();
  const res = await answerSurprise(db, getNotifier(), now, z.string().max(60).parse(fd.get("choice")));
  if (res.ok) saveSurpriseNote(db, now, res);
  else await setFlash(res.error);
  revalidatePath("/", "layout");
  redirect(res.ok ? "/" : "/imprevu");
}

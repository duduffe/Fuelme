"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { GARMENT_FITS } from "@/domain/progress";
import { setFlash } from "@/server/flash";
import { localNow, requireRole } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { saveGarmentCheck } from "@/server/services/progress";

/** Essai du mois du vêtement repère (profil Athlète). */
export async function garmentAction(fd: FormData) {
  await requireRole();
  saveGarmentCheck(getDb(), localNow().date, z.enum(GARMENT_FITS).parse(fd.get("fit")));
  await setFlash("Essai noté");
  revalidatePath("/", "layout");
}

"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { MEAL_SLOTS, MOVEMENT_SLOTS, SESSION_TIMINGS } from "@/domain/types";
import { getSetting } from "@/server/db/settings";
import { setFlash } from "@/server/flash";
import { getEnv } from "@/server/env";
import { localNow, requireRole } from "@/server/guard";
import { intervalsClientFromEnv } from "@/server/intervals/fromEnv";
import { runSync } from "@/server/intervals/sync";
import { getDb } from "@/server/runtime";
import {
  clearMealLog, logMeal, MEAL_LOG_STATUSES, setMovementSlot, setMovementStatus, setOfficeDay, setTendonStiffness,
  setWorkoutTiming,
} from "@/server/services/day";
import { unzapWithAlerts, zapWithAlerts } from "@/server/telegram/alerts";
import { alertAllergyIfNeeded } from "@/server/telegram/runner";
import { setPartnerOverride, syncPartnerCalendar } from "@/server/partner";
import { getNotifier } from "@/server/telegram/notifier";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const id = z.coerce.number().int().positive();
const field = (fd: FormData, k: string) => fd.get(k) ?? undefined;

function done() {
  revalidatePath("/", "layout");
}

export async function zapAction(fd: FormData) {
  await requireRole();
  const wid = id.parse(field(fd, "workoutId"));
  // Alerte Telegram à l'Athlète, et au Conjoint si le dîner de ce soir change après la carte de 17h30.
  const undo = fd.get("undo") === "1";
  const res = await (undo ? unzapWithAlerts : zapWithAlerts)(getDb(), getNotifier(), wid, localNow(), { notifyAthlete: true });
  if (!res.ok) await setFlash(res.error);
  else if (res.conjointAlerted) await setFlash(`Séance ${undo ? "rétablie" : "zappée"} — Conjoint prévenu du changement de dîner`);
  done();
}

export async function timingAction(fd: FormData) {
  await requireRole();
  const timing = z.enum(SESSION_TIMINGS).nullable().parse(fd.get("timing") || null);
  const res = setWorkoutTiming(getDb(), id.parse(field(fd, "workoutId")), timing);
  if (!res.ok) await setFlash(res.error);
  done();
}

export async function officeAction(fd: FormData) {
  await requireRole();
  const value = z.enum(["bureau", "teletravail", "defaut"]).parse(fd.get("value"));
  setOfficeDay(getDb(), date.parse(fd.get("date")), value === "defaut" ? null : value === "bureau");
  done();
}

const MEAL_KINDS = [...MEAL_SLOTS, "tampon", "shaker", "pont"] as const;

export async function mealAction(fd: FormData) {
  await requireRole();
  const d = date.parse(fd.get("date"));
  const slot = z.enum(MEAL_KINDS).parse(fd.get("slot"));
  const status = fd.get("status");
  if (status === "clear") clearMealLog(getDb(), d, slot);
  else {
    const res = logMeal(getDb(), d, slot, z.enum(MEAL_LOG_STATUSES).parse(status), localNow());
    if (!res.ok) await setFlash(res.error);
  }
  done();
}

export async function movementAction(fd: FormData) {
  await requireRole();
  const d = date.parse(fd.get("date"));
  const kind = fd.get("kind");
  if (kind === "slot") setMovementSlot(getDb(), d, z.enum(MOVEMENT_SLOTS).nullable().parse(fd.get("slot") || null));
  else if (kind === "status") setMovementStatus(getDb(), d, z.enum(["pending", "done", "skipped"]).parse(fd.get("status")));
  else if (kind === "stiffness") setTendonStiffness(getDb(), d, fd.get("on") === "1");
  done();
}

/** Synchro manuelle intervals.icu + agenda du conjoint (au plus une par minute). */
export async function syncAction() {
  await requireRole();
  const env = getEnv();
  const client = intervalsClientFromEnv(env);
  if (!client && !env.PARTNER_ICAL_URL) {
    await setFlash("Ni intervals.icu ni l'agenda du conjoint ne sont configurés dans .env");
    return done();
  }
  const db = getDb();
  const last = getSetting(db, "intervals_sync_status") ?? getSetting(db, "partner_sync_status");
  if (last && Date.now() - Date.parse(last.at) < 60_000) {
    await setFlash("Synchro déjà faite il y a moins d'une minute");
    return done();
  }
  const now = localNow();
  const messages: string[] = [];
  if (client) {
    const s = await runSync(db, client, now.date);
    messages.push(s?.ok ? `Séances : ${s.message}` : `Échec séances : ${s?.message ?? "inconnu"}`);
  }
  if (env.PARTNER_ICAL_URL) {
    const s = await syncPartnerCalendar(db, env.PARTNER_ICAL_URL, now.date, env.APP_TIMEZONE);
    messages.push(s?.ok ? `Agenda : ${s.message}` : `Échec agenda : ${s?.message ?? "inconnu"}`);
    await alertAllergyIfNeeded(db, getNotifier(), now);
  }
  await setFlash(messages.join(" · "));
  done();
}

/** Bascule 1 tap « Avec conjoint / Sans conjoint / Auto » sur un déjeuner ou un dîner. */
export async function partnerAction(fd: FormData) {
  await requireRole();
  const d = date.parse(fd.get("date"));
  const slot = z.enum(["dejeuner", "diner"]).parse(fd.get("slot"));
  const value = z.enum(["avec", "sans", "auto"]).parse(fd.get("value"));
  setPartnerOverride(getDb(), d, slot, value === "auto" ? null : value === "avec");
  if (await alertAllergyIfNeeded(getDb(), getNotifier(), localNow())) await setFlash("⚠️ Conjoint prévenu : le plat prévu contient des œufs");
  done();
}

/**
 * Filet de sécurité allergie, ouvert aux DEUX profils : le conjoint signale qu'il dîne finalement
 * à la maison ce soir (le verrou allergie se réactive et l'Athlète est prévenue).
 */
export async function partnerHomeTonightAction() {
  await requireRole(["athlete", "conjoint"]);
  const now = localNow();
  setPartnerOverride(getDb(), now.date, "diner", true);
  await alertAllergyIfNeeded(getDb(), getNotifier(), now);
  await setFlash("Noté : dîner à la maison ce soir — l'Athlète est prévenue si le plat contient des œufs");
  done();
}

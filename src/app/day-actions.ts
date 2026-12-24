"use server";

import { getConfig } from "@/server/connections";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { FEELINGS } from "@/domain/feeling";
import { addDays } from "@/domain/time";
import { saveFeeling } from "@/server/services/feeling";
import { LAUNCH_CHECKS } from "@/domain/season";
import { toggleLaunchCheck } from "@/server/services/motivation";
import { EXTRA_KEY, OFF_PLAN_SIZES } from "@/domain/offPlan";
import { TASTE_EFFECT, TASTE_LABEL, TASTES } from "@/domain/recipeFeedback";
import { MEAL_SLOTS, MOVEMENT_SLOTS, SESSION_TIMINGS } from "@/domain/types";
import { getSetting } from "@/server/db/settings";
import { setFlash } from "@/server/flash";
import { getEnv } from "@/server/env";
import { localNow, requireRole } from "@/server/guard";
import { intervalsClientFromEnv } from "@/server/intervals/fromEnv";
import { runSync } from "@/server/intervals/sync";
import { getDb } from "@/server/runtime";
import {
  clearMealLog, logExtra, logMeal, MEAL_LOG_STATUSES, setMovementSlot, setCommuteMode, setMovementStatus, setTendonStiffness, setWorkMode,
  setWorkoutTiming,
} from "@/server/services/day";
import { setTaste } from "@/server/services/tastes";
import { alertConjointIfDinnerChanged, unzapWithAlerts, zapWithAlerts } from "@/server/telegram/alerts";
import { alertAllergyIfNeeded } from "@/server/telegram/runner";
import { setPartnerOverride, syncPartnerCalendar } from "@/server/partner";
import { syncAthleteCalendar } from "@/server/athleteCalendar";
import { getNotifier } from "@/server/telegram/notifier";
import { syncGarminCycle } from "@/server/garmin/sync";
import { syncWithings } from "@/server/withings/sync";
import { saveMeasure } from "@/server/services/body";
import { answerCheckpoint, autoRemoveAfterMeasure, removeCheckpointStep } from "@/server/services/checkpoint";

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
  const value = z.enum(["bureau", "teletravail", "deplacement", "defaut"]).parse(fd.get("value"));
  const mode = ({ bureau: "office", teletravail: "remote", deplacement: "travel", defaut: null } as const)[value];
  const db = getDb();
  setWorkMode(db, date.parse(fd.get("date")), mode);
  // Déplacement / retour basculé après la carte de 17h30 : le Conjoint reçoit la carte à jour ;
  // un repas devenu partagé déclenche l'alerte allergie.
  const now = localNow();
  await alertConjointIfDinnerChanged(db, getNotifier(), now);
  await alertAllergyIfNeeded(db, getNotifier(), now);
  done();
}

/** Coche ou décoche une règle du lancement. */
export async function launchCheckAction(fd: FormData) {
  await requireRole();
  toggleLaunchCheck(getDb(), date.parse(fd.get("date")), z.enum(LAUNCH_CHECKS).parse(fd.get("check")));
  done();
}

/** Bascule 1 tap Vélotaf / Voiture (jours de Bureau). */
export async function commuteAction(fd: FormData) {
  await requireRole();
  const value = z.enum(["velotaf", "voiture", "defaut"]).parse(fd.get("value"));
  setCommuteMode(getDb(), date.parse(fd.get("date")), value === "defaut" ? null : value);
  done();
}

const MEAL_KINDS = [...MEAL_SLOTS, "tampon", "tampon_seance", "shaker", "pont", EXTRA_KEY] as const;

export async function mealAction(fd: FormData) {
  await requireRole();
  const d = date.parse(fd.get("date"));
  // Clé de journal : type de prise, suffixé « #2 »… pour une 2ᵉ prise du même type le même jour.
  const slot = z.string().regex(/^[a-z_]+(#[2-9])?$/).refine((s) => (MEAL_KINDS as readonly string[]).includes(s.split("#")[0]!)).parse(fd.get("slot"));
  const status = fd.get("status");
  if (status === "clear") clearMealLog(getDb(), d, slot);
  else {
    // « hors_plan:copieux » : autre chose que prévu, avec sa taille.
    const [what, size] = String(status).split(":");
    const res = logMeal(getDb(), d, slot, z.enum(MEAL_LOG_STATUSES).parse(what), localNow(), z.enum(OFF_PLAN_SIZES).optional().parse(size));
    if (!res.ok) await setFlash(res.error);
  }
  done();
}

/** Extra pris en dehors des repas (apéro, goûter de fête). */
export async function extraAction(fd: FormData) {
  await requireRole();
  const res = logExtra(getDb(), date.parse(fd.get("date")), z.enum(OFF_PLAN_SIZES).parse(fd.get("size")), localNow());
  if (!res.ok) await setFlash(res.error);
  done();
}

const SLOT_NAME: Record<string, string> = { petit_dejeuner: "petit-déjeuner", dejeuner: "déjeuner", collation: "collation", diner: "dîner" };

/** Avis en une touche sur un plat mangé : les prochains menus en tiennent compte. */
export async function tasteAction(fd: FormData) {
  await requireRole();
  const taste = z.enum(TASTES).parse(fd.get("taste"));
  const res = setTaste(getDb(), id.parse(fd.get("id")), taste, localNow());
  if (!res) await setFlash("Recette introuvable");
  else {
    const planned = res.planned.map((m) => `${SLOT_NAME[m.slot]} du ${m.date.slice(8)}/${m.date.slice(5, 7)}`).join(", ");
    await setFlash(`${TASTE_LABEL[taste]} : ${TASTE_EFFECT[taste]}${planned ? `. Il est encore prévu (${planned}) : change-le dans Menu` : ""}`);
  }
  done();
}

/** « Faim et énergie » : une réponse par jour, modifiable le jour même et le lendemain. */
export async function feelingAction(fd: FormData) {
  await requireRole();
  const d = date.parse(fd.get("date"));
  const today = localNow().date;
  if (d > today || d < addDays(today, -1)) await setFlash("Cette question ne se remplit que pour aujourd'hui ou hier");
  else saveFeeling(getDb(), d, z.enum(FEELINGS).parse(fd.get("feeling")));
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
  const env = getConfig(getDb(), getEnv());
  const client = intervalsClientFromEnv(env);
  if (!client && !env.PARTNER_ICAL_URL && !env.ATHLETE_ICAL_URL && !env.GARMIN_PERSONAL_API_KEY && !env.WITHINGS_REFRESH_TOKEN) {
    await setFlash("Ni intervals.icu ni les agendas ne sont configurés (Réglages → Connexions)");
    return done();
  }
  const db = getDb();
  const last = getSetting(db, "intervals_sync_status") ?? getSetting(db, "partner_sync_status") ?? getSetting(db, "athlete_sync_status") ?? getSetting(db, "garmin_cycle") ?? getSetting(db, "withings_sync_status");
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
  if (env.GARMIN_PERSONAL_API_KEY) {
    const s = await syncGarminCycle(db, env.GARMIN_PERSONAL_API_KEY, now.date, { force: true });
    messages.push(s.ok ? `Cycle Garmin : ${s.message}` : `Échec cycle Garmin : ${s.message}`);
  }
  if (env.WITHINGS_REFRESH_TOKEN) {
    const s = await syncWithings(db, now.date);
    messages.push(s.ok ? `Withings : ${s.message}` : `Échec Withings : ${s.message}`);
  }
  if (env.ATHLETE_ICAL_URL) {
    const s = await syncAthleteCalendar(db, env.ATHLETE_ICAL_URL, now.date, env.APP_TIMEZONE);
    messages.push(s?.ok ? `Agenda Athlète : ${s.message}` : `Échec agenda Athlète : ${s?.message ?? "inconnu"}`);
  }
  if (env.PARTNER_ICAL_URL) {
    const s = await syncPartnerCalendar(db, env.PARTNER_ICAL_URL, now.date, env.APP_TIMEZONE);
    messages.push(s?.ok ? `Agenda : ${s.message}` : `Échec agenda : ${s?.message ?? "inconnu"}`);
  }
  // Agenda du conjoint ou Bureau / Télétravail modifiés : un repas peut être devenu partagé.
  if (env.PARTNER_ICAL_URL || env.ATHLETE_ICAL_URL) await alertAllergyIfNeeded(db, getNotifier(), now);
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

/** Mesures du jour (poids, tours de taille, hanches, cuisse, bras) : profil Athlète, champs vides ignorés. */
export async function measureAction(fd: FormData) {
  await requireRole();
  const num = (k: string) => {
    const v = String(fd.get(k) ?? "").trim().replace(",", ".");
    return v === "" ? null : Number(v);
  };
  const day = date.parse(field(fd, "date"));
  const res = saveMeasure(getDb(), { date: day, weightKg: num("weightKg"), waistCm: num("waistCm"), hipsCm: num("hipsCm"), thighCm: num("thighCm"), armCm: num("armCm"), retention: fd.get("retention") === "on" });
  const removed = res.ok && autoRemoveAfterMeasure(getDb(), day);
  await setFlash(!res.ok ? res.error : removed ? "Mesure enregistrée. Tu perds plus de 0,5 % par semaine : un cran de déficit est retiré à partir de demain" : "Mesure enregistrée");
  done();
}

/** Point des 4 semaines : réponses aux trois questions (profil Athlète). */
export async function checkpointAction(fd: FormData) {
  await requireRole();
  const yes = (k: string) => fd.get(k) === "oui";
  for (const k of ["hungry", "tired", "sessionsOk"]) if (fd.get(k) !== "oui" && fd.get(k) !== "non") { await setFlash("Réponds aux trois questions"); return done(); }
  const res = answerCheckpoint(getDb(), localNow(), { hungry: yes("hungry"), tired: yes("tired"), sessionsOk: yes("sessionsOk") });
  await setFlash(res.ok ? res.text : res.error);
  done();
}

/** Retire un cran de déficit (à partir de demain). */
export async function removeStepAction() {
  await requireRole();
  await setFlash(removeCheckpointStep(getDb(), localNow().date) ? "Un cran de déficit retiré à partir de demain" : "Aucun cran à retirer");
  done();
}

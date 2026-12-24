import { and, eq } from "drizzle-orm";
import { CATCH_UP } from "@/domain/catchUp";
import { conjointSignature } from "@/domain/dayPlan";
import { eatenBy, remainingLine, sessionChangeLines } from "@/domain/surprise";
import { clock, type HHMM, type LocalNow } from "@/domain/time";
import type { Db } from "../db/client";
import { notificationsSent, workouts } from "../db/schema";
import { mealLogsFor, moveWorkout, setEasy, unzapWorkout, zapWorkout, type Result } from "../services/day";
import { athleteRecipesForDate, loadMealPlan } from "../services/menu";
import { catchUpMissed, dropCatchUp } from "../usual";
import { loadContext } from "./context";
import { conjointMessage } from "./messages";
import { notify, type Notifier } from "./notifier";

/** Séance annulée, rétablie, déplacée : ce qui est noté, puis ce qui change à table. */
export type SessionChange = { ok: true; title: string; lines: string[]; conjointAlerted: boolean } | { ok: false; error: string };

/**
 * Alerte Conjoint si le dîner de ce soir diffère de la DERNIÈRE version qui lui a été envoyée
 * (carte de 17h30 ou alerte précédente). Rien tant que la carte de 17h30 n'est pas partie.
 */
export async function alertConjointIfDinnerChanged(db: Db, notifier: Notifier | null, now: LocalNow, force = false): Promise<boolean> {
  const where = and(eq(notificationsSent.date, now.date), eq(notificationsSent.type, "conjoint_evening"));
  const row = db.select().from(notificationsSent).where(where).get();
  if (!row) return false;
  const ctx = loadContext(db, now.date, now);
  const signature = conjointSignature(ctx.plan);
  if (!force && signature === row.payloadHash) return false;
  const ok = await notify(notifier, "conjoint", conjointMessage(ctx.card, now.date, "⚠️ Dîner modifié"));
  if (ok) db.update(notificationsSent).set({ payloadHash: signature, sentAt: new Date().toISOString() }).where(where).run();
  return ok;
}

type Change = { kind: "zap" | "unzap" | "full" } | { kind: "move"; time: HHMM };

function applyChange(db: Db, id: number, change: Change, now: LocalNow): Result {
  if (change.kind === "move") return moveWorkout(db, id, change.time, now);
  if (change.kind === "zap") return zapWorkout(db, id, now);
  return change.kind === "unzap" ? unzapWorkout(db, id) : setEasy(db, id, false);
}

async function changeSession(db: Db, notifier: Notifier | null, workoutId: number, now: LocalNow, change: Change): Promise<SessionChange> {
  const row = db.select().from(workouts).where(eq(workouts.id, workoutId)).get();
  if (!row) return { ok: false, error: "Séance introuvable" };
  const isToday = row.date === now.date;
  const before = loadMealPlan(db, now.date, now);
  const res = applyChange(db, workoutId, change, now);
  if (!res.ok) return res;
  // Une seule règle, pour ne rien avoir à décider : la muscu passe au samedi, le reste ne se rattrape pas.
  const saturday = change.kind === "zap" ? catchUpMissed(db, workoutId, now) : null;
  if (change.kind === "unzap") dropCatchUp(db, workoutId);
  const after = loadMealPlan(db, now.date, now);
  const eaten = eatenBy(before, now, new Set(mealLogsFor(db, now.date).keys()));
  // Séance de demain matin : le dîner de ce soir l'attendait peut-être déjà. Demain, lui, se lira demain.
  const lines = sessionChangeLines(before, after, athleteRecipesForDate(db, now.date), eaten, { dejeuner: "Déjeuner", diner: "Ce soir" }, after.isOfficeDay);
  if (!isToday) lines.push("Demain est déjà à jour.");
  const when = isToday ? "" : " demain";
  let title = `C'est noté : ${change.kind === "zap" ? "pas de" : "tu fais"} « ${row.title} » ${isToday ? "aujourd'hui" : "demain"}`;
  if (change.kind === "zap") {
    if (saturday) lines.unshift(`Elle passe à samedi, ${clock(CATCH_UP.time)}.`);
    else lines.push("Rien à rattraper.");
  }
  if (change.kind === "move") {
    title = `« ${row.title} » à ${clock(change.time)}${when}`;
    const rest = isToday ? remainingLine(after, now.time, eaten) : null;
    if (rest) lines.unshift(rest);
  }
  if (change.kind === "full") title = `« ${row.title} » en entier${when}`;
  const conjointAlerted = await alertConjointIfDinnerChanged(db, notifier, now);
  if (conjointAlerted) lines.push("Ton conjoint est prévenu : le dîner change.");
  return { ok: true, title, lines: lines.length ? lines : ["Rien d'autre ne change."], conjointAlerted };
}

/** Séance annulée (site ou Telegram) ; le Conjoint est prévenu si le dîner qu'on lui a envoyé change. */
export const zapWithAlerts = (db: Db, n: Notifier | null, id: number, now: LocalNow) => changeSession(db, n, id, now, { kind: "zap" });
/** Séance rétablie : mêmes alertes. */
export const unzapWithAlerts = (db: Db, n: Notifier | null, id: number, now: LocalNow) => changeSession(db, n, id, now, { kind: "unzap" });
/** Séance à une autre heure : les repas se recalent autour. */
export const moveWithAlerts = (db: Db, n: Notifier | null, id: number, time: HHMM, now: LocalNow) => changeSession(db, n, id, now, { kind: "move", time });
/** Séance complète malgré la mauvaise nuit. */
export const fullWithAlerts = (db: Db, n: Notifier | null, id: number, now: LocalNow) => changeSession(db, n, id, now, { kind: "full" });

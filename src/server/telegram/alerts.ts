import { and, eq } from "drizzle-orm";
import { conjointSignature } from "@/domain/dayPlan";
import { sessionChangeLines } from "@/domain/surprise";
import type { LocalNow } from "@/domain/time";
import type { Db } from "../db/client";
import { notificationsSent, workouts } from "../db/schema";
import { loadDayPlan } from "../plan";
import { mealLogsFor, unzapWorkout, zapWorkout } from "../services/day";
import { athleteRecipesForDate } from "../services/menu";
import { loadContext } from "./context";
import { conjointMessage } from "./messages";
import { notify, type Notifier } from "./notifier";

/** Séance annulée ou rétablie : ce qui est noté, puis ce qui change à table. */
export type SessionChange = { ok: true; title: string; lines: string[]; conjointAlerted: boolean } | { ok: false; error: string };

/**
 * Alerte Conjoint si le dîner de ce soir diffère de la DERNIÈRE version qui lui a été envoyée
 * (carte de 17h30 ou alerte précédente). Rien tant que la carte de 17h30 n'est pas partie.
 */
export async function alertConjointIfDinnerChanged(db: Db, notifier: Notifier | null, now: LocalNow): Promise<boolean> {
  const where = and(eq(notificationsSent.date, now.date), eq(notificationsSent.type, "conjoint_evening"));
  const row = db.select().from(notificationsSent).where(where).get();
  if (!row) return false;
  const ctx = loadContext(db, now.date, now);
  const signature = conjointSignature(ctx.plan);
  if (signature === row.payloadHash) return false;
  const ok = await notify(notifier, "conjoint", conjointMessage(ctx.card, now.date, "⚠️ Dîner modifié"));
  if (ok) db.update(notificationsSent).set({ payloadHash: signature, sentAt: new Date().toISOString() }).where(where).run();
  return ok;
}

const NOTHING_EATEN: ReadonlySet<string> = new Set();

async function changeSession(db: Db, notifier: Notifier | null, workoutId: number, now: LocalNow, kind: "zap" | "unzap"): Promise<SessionChange> {
  const row = db.select().from(workouts).where(eq(workouts.id, workoutId)).get();
  if (!row) return { ok: false, error: "Séance introuvable" };
  const isToday = row.date === now.date;
  const plans = () => [loadDayPlan(db, now.date, now), loadDayPlan(db, row.date, now)] as const;
  const before = plans();
  const res = kind === "zap" ? zapWorkout(db, workoutId, now) : unzapWorkout(db, workoutId);
  if (!res.ok) return res;
  const after = plans();
  const eaten = new Set(mealLogsFor(db, now.date).keys());
  // Séance de demain matin : le dîner de ce soir l'attendait peut-être déjà.
  const lines = [
    ...sessionChangeLines(before[0], after[0], athleteRecipesForDate(db, now.date), eaten, { dejeuner: "Déjeuner", diner: "Ce soir" }),
    ...(isToday ? [] : sessionChangeLines(before[1], after[1], athleteRecipesForDate(db, row.date), NOTHING_EATEN, { dejeuner: "Demain midi", diner: "Demain soir" })),
  ];
  const conjointAlerted = await alertConjointIfDinnerChanged(db, notifier, now);
  if (conjointAlerted) lines.push("Ton conjoint est prévenu : le dîner change.");
  return { ok: true, title: `C'est noté : ${kind === "zap" ? "pas de" : "tu fais"} « ${row.title} » ${isToday ? "aujourd'hui" : "demain"}`, lines: lines.length ? lines : ["Rien d'autre ne change."], conjointAlerted };
}

/** Séance annulée (site ou Telegram) ; le Conjoint est prévenu si le dîner qu'on lui a envoyé change. */
export const zapWithAlerts = (db: Db, n: Notifier | null, id: number, now: LocalNow) => changeSession(db, n, id, now, "zap");

/** Séance rétablie : mêmes alertes. */
export const unzapWithAlerts = (db: Db, n: Notifier | null, id: number, now: LocalNow) => changeSession(db, n, id, now, "unzap");

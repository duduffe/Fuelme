import { and, eq } from "drizzle-orm";
import { athleteRecipesForDate } from "../services/menu";
import { conjointSignature, dinnerSignature, type DayPlan } from "@/domain/dayPlan";
import type { LocalNow } from "@/domain/time";
import type { Db } from "../db/client";
import { notificationsSent, workouts } from "../db/schema";
import { loadDayPlan } from "../plan";
import { unzapWorkout, zapWorkout } from "../services/day";
import { loadContext } from "./context";
import type { OutgoingMessage } from "./format";
import { conjointMessage, zapAlert } from "./messages";
import { notify, type Notifier } from "./notifier";

export type ZapOutcome = { ok: true; message: OutgoingMessage; conjointAlerted: boolean } | { ok: false; error: string };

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

function tonightLine(before: DayPlan, after: DayPlan, dinnerComplete = false): string | null {
  const b = before.intakes.find((i) => i.kind === "diner")?.starch?.value;
  const a = after.intakes.find((i) => i.kind === "diner")?.starch?.value;
  if (dinnerSignature(before) === dinnerSignature(after)) return null;
  const j1 =
    before.j1.active && !after.j1.active ? "anticipation J-1 annulée" : !before.j1.active && after.j1.active ? "anticipation J-1 rétablie" : "dîner ajusté";
  return `🍽 Ce soir : ${j1}${a !== undefined && !dinnerComplete ? `, dîner ${b ?? "—"} g → <b>${a} g</b> de féculents cuits` : ""}`;
}

async function changeWithAlerts(
  db: Db,
  notifier: Notifier | null,
  workoutId: number,
  now: LocalNow,
  opts: { notifyAthlete: boolean },
  kind: "zap" | "unzap",
): Promise<ZapOutcome> {
  const row = db.select().from(workouts).where(eq(workouts.id, workoutId)).get();
  if (!row) return { ok: false, error: "Séance introuvable" };
  const beforeToday = loadDayPlan(db, now.date, now);
  const beforeDay = row.date === now.date ? beforeToday : loadDayPlan(db, row.date, now);

  const res = kind === "zap" ? zapWorkout(db, workoutId, now) : unzapWorkout(db, workoutId);
  if (!res.ok) return res;

  const afterToday = loadDayPlan(db, now.date, now);
  const afterDay = row.date === now.date ? afterToday : loadDayPlan(db, row.date, now);
  const when = row.date === now.date ? "aujourd'hui" : "demain";
  const complete = (date: string) =>
    new Set(Object.entries(athleteRecipesForDate(db, date)).filter(([, r]) => r?.starch_included).map(([slot]) => slot));
  const message = zapAlert(row.title, beforeDay, afterDay, when, kind, complete(row.date));
  const tonight = row.date !== now.date ? tonightLine(beforeToday, afterToday, complete(now.date).has("diner")) : null;
  if (tonight) message.text += `\n${tonight}`;
  if (kind === "zap") message.keyboard = { inline_keyboard: [[{ text: "↩️ Annuler, je la fais", callback_data: `unzap:${workoutId}` }]] };
  if (opts.notifyAthlete) await notify(notifier, "athlete", message);
  const conjointAlerted = await alertConjointIfDinnerChanged(db, notifier, now);
  return { ok: true, message, conjointAlerted };
}

/** Zap (web ou Telegram) : récapitulatif Athlète + alerte Conjoint si le dîner envoyé change. */
export const zapWithAlerts = (db: Db, n: Notifier | null, id: number, now: LocalNow, opts: { notifyAthlete: boolean }) =>
  changeWithAlerts(db, n, id, now, opts, "zap");

/** Annulation d'un zap : mêmes alertes (le Conjoint est prévenu si le dîner revient à l'identique). */
export const unzapWithAlerts = (db: Db, n: Notifier | null, id: number, now: LocalNow, opts: { notifyAthlete: boolean }) =>
  changeWithAlerts(db, n, id, now, opts, "unzap");

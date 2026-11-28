import { eq } from "drizzle-orm";
import { dinnerSignature } from "@/domain/dayPlan";
import type { LocalNow } from "@/domain/time";
import type { Db } from "../db/client";
import { workouts } from "../db/schema";
import { loadDayPlan } from "../plan";
import { zapWorkout } from "../services/day";
import { loadContext } from "./context";
import type { OutgoingMessage } from "./format";
import { conjointMessage, zapAlert } from "./messages";
import { notify, type Notifier } from "./notifier";
import { wasSent } from "./runner";

export type ZapOutcome = { ok: true; message: OutgoingMessage; conjointAlerted: boolean } | { ok: false; error: string };

/**
 * Zap + alertes : message récapitulatif pour l'Athlète (envoyé si `notifyAthlete`, sinon renvoyé
 * pour être affiché en réponse), et alerte Conjoint seulement si le dîner de ce soir change alors
 * que la carte de 17h30 a déjà été envoyée.
 */
export async function zapWithAlerts(
  db: Db,
  notifier: Notifier | null,
  workoutId: number,
  now: LocalNow,
  opts: { notifyAthlete: boolean },
): Promise<ZapOutcome> {
  const row = db.select().from(workouts).where(eq(workouts.id, workoutId)).get();
  if (!row) return { ok: false, error: "Séance introuvable" };
  const beforeToday = loadDayPlan(db, now.date, now);
  const beforeDay = row.date === now.date ? beforeToday : loadDayPlan(db, row.date, now);

  const res = zapWorkout(db, workoutId, now);
  if (!res.ok) return res;

  const afterToday = loadDayPlan(db, now.date, now);
  const afterDay = row.date === now.date ? afterToday : loadDayPlan(db, row.date, now);
  const message = zapAlert(row.title, beforeDay, afterDay, row.date === now.date ? "aujourd'hui" : "demain");
  const dinnerChanged = dinnerSignature(beforeToday) !== dinnerSignature(afterToday);
  if (row.date !== now.date && dinnerChanged) {
    const d = afterToday.intakes.find((i) => i.kind === "diner");
    message.text += `\n🍽 Ce soir : anticipation J-1 annulée${d?.starch ? `, dîner à <b>${d.starch.value} g</b> de féculents cuits` : ""}`;
  }
  if (opts.notifyAthlete) await notify(notifier, "athlete", message);

  let conjointAlerted = false;
  if (dinnerChanged && wasSent(db, now.date, "conjoint_evening")) {
    const ctx = loadContext(db, now.date, now);
    conjointAlerted = await notify(notifier, "conjoint", conjointMessage(ctx.card, now.date, "⚠️ Dîner modifié"));
  }
  return { ok: true, message, conjointAlerted };
}

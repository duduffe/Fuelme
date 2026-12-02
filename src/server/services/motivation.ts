import { and, gte, lte } from "drizzle-orm";
import type { DayPlan } from "@/domain/dayPlan";
import {
  computeStreaks, milestoneLines, pickMantra, streakLine, type Mantra, type MantraMoment, type Streak, type StreakDay,
} from "@/domain/motivation";
import { addDays, type LocalNow } from "@/domain/time";
import { MEAL_SLOTS, type MealSlot } from "@/domain/types";
import type { Db } from "../db/client";
import { mealLogs } from "../db/schema";
import { getSetting } from "../db/settings";
import { loadDayPlan } from "../plan";

/** Fenêtre des séries : 30 jours clos + aujourd'hui (le « record » porte sur cette période). */
export const STREAK_WINDOW_DAYS = 30;

const isSession = (c: string) => c === "cardio" || c === "strength";

/** Séries de réussites à partir des prises validées, des séances et du mouvement des 30 derniers jours. */
export function loadStreaks(db: Db, now: LocalNow, todayPlan?: DayPlan): Streak[] {
  const from = addDays(now.date, -STREAK_WINDOW_DAYS);
  const logs = db.select().from(mealLogs).where(and(gte(mealLogs.date, from), lte(mealLogs.date, now.date))).all();
  const days: StreakDay[] = [];
  for (let date = from; date <= now.date; date = addDays(date, 1)) {
    const plan = date === now.date && todayPlan ? todayPlan : loadDayPlan(db, date, now);
    const sessions = plan.sessions.filter((e) => isSession(e.category) || e.category === "skipped");
    days.push({
      date,
      mealsOnPlan: logs.filter((l) => l.date === date && MEAL_SLOTS.includes(l.slot as MealSlot) && l.status !== "hors_plan").length,
      sessionsPlanned: sessions.length,
      sessionsDone: sessions.filter((e) => isSession(e.category) && e.workout.status === "completed").length,
      movementDone: plan.movement.status === "done" || plan.movement.mode === "covered",
    });
  }
  return computeStreaks(days, now.date);
}

/** Mantra du moment (`null` si les mantras sont désactivés dans Réglages). */
export function mantraFor(db: Db, plan: DayPlan, moment: MantraMoment): Mantra | null {
  if (!getSetting(db, "mantras_enabled")) return null;
  const hasSession = plan.sessions.some((e) => isSession(e.category));
  return pickMantra(plan.date, moment, { isOfficeDay: plan.isOfficeDay, hasSession }, getSetting(db, "custom_mantras"));
}

/** Lignes de motivation d'un message Telegram : paliers atteints, séries en cours, mantra. Texte brut (à échapper). */
export function motivationLines(db: Db, plan: DayPlan, now: LocalNow, moment: MantraMoment): string[] {
  const streaks = loadStreaks(db, now, plan.date === now.date ? plan : undefined);
  const out = milestoneLines(streaks).map((l) => `🏅 ${l}`);
  const line = streakLine(streaks);
  if (line) out.push(`🔥 ${line}`);
  const mantra = mantraFor(db, plan, moment);
  if (mantra) out.push(`💬 « ${mantra.text} »`);
  return out;
}

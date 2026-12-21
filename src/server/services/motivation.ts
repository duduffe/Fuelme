import { and, eq, gte, like, lte } from "drizzle-orm";
import type { DayPlan } from "@/domain/dayPlan";
import {
  computeStreaks, pickMantra, remainingToday, stakeFor, stakeLines, streakLine,
  type Mantra, type MantraMoment, type Reward, type Stake, type Streak, type StreakDay,
} from "@/domain/motivation";
import { addDays, type IsoDate, type LocalNow } from "@/domain/time";
import { MEAL_SLOTS, type MealSlot } from "@/domain/types";
import type { Db } from "../db/client";
import { mealLogs, notificationsSent } from "../db/schema";
import { getSetting } from "../db/settings";
import { loadDayPlan } from "../plan";

/** Les séries sont calculées par tranches de 30 jours, étendues tant qu'une série court depuis le début de la période. */
export const STREAK_WINDOW_DAYS = 30;
export const STREAK_MAX_DAYS = 120;
/** Type des notifications « série complétée » (une ligne par série et par palier, le jour où il est atteint). */
export const STREAK_SENT_PREFIX = "streak:";

const isSession = (c: string) => c === "cardio" || c === "strength";

export interface Motivation {
  streaks: Streak[];
  /** La journée en cours vue par les séries. */
  today: StreakDay;
  rewards: Reward[];
  /** Enjeu du jour sur la série « Journées complètes ». */
  stake: Stake;
  /** Ce qu'il reste à faire aujourd'hui pour une journée complète. */
  remaining: string[];
}

/** Journées `from` → `to` (bornes comprises) vues par les séries. */
function streakDays(db: Db, now: LocalNow, from: IsoDate, to: IsoDate, todayPlan?: DayPlan): StreakDay[] {
  const logs = db.select().from(mealLogs).where(and(gte(mealLogs.date, from), lte(mealLogs.date, to))).all();
  const days: StreakDay[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const plan = date === now.date && todayPlan ? todayPlan : loadDayPlan(db, date, now);
    const sessions = plan.sessions.filter((e) => isSession(e.category) || e.category === "skipped");
    days.push({
      date,
      mealsOnPlan: logs.filter((l) => l.date === date && MEAL_SLOTS.includes(l.slot as MealSlot) && l.status !== "hors_plan").length,
      sessionsPlanned: sessions.length,
      sessionsDone: sessions.filter((e) => isSession(e.category) && e.workout.status === "completed").length,
      movementDone: plan.movement.status === "done",
    });
  }
  return days;
}

/** Séries de réussites, plaisirs et enjeu du jour, à partir des prises validées, des séances et du mouvement. */
export function loadMotivation(db: Db, now: LocalNow, todayPlan?: DayPlan): Motivation {
  const rewards = getSetting(db, "streak_rewards");
  let span = STREAK_WINDOW_DAYS;
  let days = streakDays(db, now, addDays(now.date, -span), now.date, todayPlan);
  let streaks = computeStreaks(days, now.date, rewards);
  // Une série jamais interrompue sur la période a peut-être commencé avant : on ajoute la tranche précédente.
  while (span < STREAK_MAX_DAYS && streaks.some((s) => s.openEnded && s.current > 0)) {
    days = [...streakDays(db, now, addDays(now.date, -span - STREAK_WINDOW_DAYS), addDays(now.date, -span - 1)), ...days];
    span += STREAK_WINDOW_DAYS;
    streaks = computeStreaks(days, now.date, rewards);
  }
  const today = days.at(-1)!;
  return { streaks, today, rewards, stake: stakeFor(streaks.find((s) => s.id === "journee")!, rewards), remaining: remainingToday(today) };
}

export const loadStreaks = (db: Db, now: LocalNow, todayPlan?: DayPlan): Streak[] => loadMotivation(db, now, todayPlan).streaks;

/** Mantra du moment (`null` si les mantras sont désactivés dans Réglages). */
export function mantraFor(db: Db, plan: DayPlan, moment: MantraMoment): Mantra | null {
  if (!getSetting(db, "mantras_enabled")) return null;
  const hasSession = plan.sessions.some((e) => isSession(e.category));
  return pickMantra(plan.date, moment, { isOfficeDay: plan.isOfficeDay, hasSession }, getSetting(db, "custom_mantras"));
}

/**
 * Motivation complète, pour « Détail » dans Telegram (texte brut, à échapper) : séries en cours, enjeu du
 * jour (« si je fais bien ma journée, je complète la série et je gagne X ») le matin et avant les
 * séances, puis le mantra. Les félicitations partent à part, une fois la série complétée.
 */
export function motivationLines(db: Db, plan: DayPlan, now: LocalNow, moment: MantraMoment): string[] {
  const m = loadMotivation(db, now, plan.date === now.date ? plan : undefined);
  const out: string[] = [];
  const line = streakLine(m.streaks);
  if (line) out.push(`🔥 ${line}`);
  if (moment !== "soir" || !m.stake.todayDone) out.push(...stakeLines(m.stake, m.remaining));
  const mantra = mantraFor(db, plan, moment);
  if (mantra) out.push(`💬 « ${mantra.text} »`);
  return out;
}

/**
 * Version courte pour les notifications : la série en cours ou le plaisir à gagner aujourd'hui (une ligne au
 * plus, ni l'un ni l'autre avant les séances), puis le mantra. Le reste est dans « Détail » et dans l'appli.
 */
export function shortMotivationLines(db: Db, plan: DayPlan, now: LocalNow, moment: MantraMoment): string[] {
  const out: string[] = [];
  if (moment !== "seance") {
    const { stake, streaks } = loadMotivation(db, now, plan.date === now.date ? plan : undefined);
    const days = streaks.find((s) => s.id === "journee")!.current;
    if (stake.today && !stake.todayDone) out.push(`🎁 Journée complète aujourd'hui = ${stake.today.reward}`);
    else if (days >= 2) out.push(`🔥 ${days} journées complètes d'affilée`);
  }
  const mantra = mantraFor(db, plan, moment);
  if (mantra) out.push(`💬 « ${mantra.text} »`);
  return out;
}

/** Plaisirs gagnés récemment (série « Journées complètes »), du plus récent au plus ancien. */
export function earnedRewards(db: Db, today: IsoDate, days = 14): { date: IsoDate; at: number; reward: string }[] {
  return db
    .select()
    .from(notificationsSent)
    .where(and(gte(notificationsSent.date, addDays(today, -days)), lte(notificationsSent.date, today), like(notificationsSent.type, `${STREAK_SENT_PREFIX}journee:%`)))
    .all()
    .filter((r) => !!r.payloadHash)
    .map((r) => ({ date: r.date, at: Number(r.type.split(":")[2]), reward: r.payloadHash! }))
    .sort((a, b) => b.date.localeCompare(a.date));
}

/** Palier déjà félicité aujourd'hui ? */
export const streakAlreadySent = (db: Db, date: IsoDate, type: string): boolean =>
  !!db.select().from(notificationsSent).where(and(eq(notificationsSent.date, date), eq(notificationsSent.type, type))).get();

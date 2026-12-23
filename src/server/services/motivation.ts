import { and, eq, gte, like, lte } from "drizzle-orm";
import type { DayPlan } from "@/domain/dayPlan";
import {
  isComeback, JOKER_POINTS, mealStreak, pickMantra, remainingToday, sessionPointLine, sportBreak, sportMissing, sportStreak, stakeFor, stakeLines,
  type Mantra, type MantraMoment, type MealStreak, type Reward, type SportDay, type Stake, type Streak, type StreakDay,
} from "@/domain/motivation";
import { recoveryStatus } from "@/domain/recovery";
import { evaluateSessions } from "@/domain/sessions";
import { addDays, weekStart, type IsoDate, type LocalNow } from "@/domain/time";
import { MEAL_SLOTS, type MealSlot, type Workout } from "@/domain/types";
import { weekGoals, type WeekGoal } from "@/domain/weekGoals";
import type { Db } from "../db/client";
import { mealLogs, notificationsSent, wellness } from "../db/schema";
import { getSetting } from "../db/settings";
import { listWorkoutsBetween } from "../db/workouts";
import { isOfficeDay, loadDayPlan } from "../plan";
import { loadVacations } from "../vacations";
import { scaledTarget, vacationOn } from "@/domain/vacation";
import { listMeasures } from "./body";

/**
 * Séries relues à partir d'un lundi (le joker se compte par semaine entière). « Repas » : un an, lu dans les prises
 * validées. « Sport » : tranches de 4 semaines, étendues tant que la série court (chaque journée est recalculée).
 */
export const MEAL_STREAK_DAYS = 364;
export const SPORT_WINDOW_DAYS = 28;
export const SPORT_MAX_DAYS = 112;
/** Type des notifications « série complétée » (une ligne par série et par palier, le jour où il est atteint). */
export const STREAK_SENT_PREFIX = "streak:";

const isSession = (c: string) => c === "cardio" || c === "strength";

export interface Motivation {
  /** Série « Repas » : 4 prises validées. */
  meals: MealStreak;
  /** Série « Sport » : séances prévues faites et mouvement du jour. */
  sport: Streak;
  /** Ce qui manque aujourd'hui pour que la journée compte dans la série « Sport ». */
  sportToday: string[];
  /** Série « Sport » à zéro : les derniers jours manqués et ce qui manquait. */
  sportBreak: { date: IsoDate; missing: string[] }[];
  rewards: Reward[];
  /** Enjeu du jour sur la série « Repas ». */
  stake: Stake;
  /** Ce qu'il reste à faire aujourd'hui pour une journée complète. */
  remaining: string[];
  /** Journée complète aujourd'hui après une journée manquée hier. */
  comeback: boolean;
  /** Un repas d'aujourd'hui est noté « Autre chose que prévu ». */
  offPlanToday: boolean;
  /** Objectifs de la semaine en cours (lundi → aujourd'hui). */
  week: WeekGoal[];
}

/** Journées `from` → `to` (bornes comprises) vues par la série « Repas », à partir des prises validées. */
function loadDays(db: Db, from: IsoDate, to: IsoDate): StreakDay[] {
  const onPlan = new Map<IsoDate, number>();
  const offPlan = new Set<IsoDate>();
  for (const l of db.select().from(mealLogs).where(and(gte(mealLogs.date, from), lte(mealLogs.date, to))).all())
    if (MEAL_SLOTS.includes(l.slot as MealSlot)) {
      if (l.status === "hors_plan") offPlan.add(l.date);
      else onPlan.set(l.date, (onPlan.get(l.date) ?? 0) + 1);
    }
  const vacations = loadVacations(db);
  const days: StreakDay[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) days.push({ date, mealsOnPlan: onPlan.get(date) ?? 0, ...(offPlan.has(date) ? { offPlan: true } : {}), ...(vacationOn(vacations, date) ? { off: true } : {}) });
  return days;
}

/** Journées `from` → `to` vues par la série « Sport ». */
function loadSportDays(db: Db, now: LocalNow, from: IsoDate, to: IsoDate, todayPlan?: DayPlan): SportDay[] {
  const health = db
    .select({ date: wellness.date, hrv: wellness.hrv, restingHr: wellness.restingHr, sleepSecs: wellness.sleepSecs, sleepScore: wellness.sleepScore })
    .from(wellness)
    .where(and(gte(wellness.date, addDays(from, -7)), lte(wellness.date, to)))
    .all();
  const vacations = loadVacations(db);
  const days: SportDay[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const plan = date === now.date && todayPlan ? todayPlan : loadDayPlan(db, date, now);
    const sessions = plan.sessions.filter((e) => isSession(e.category) || e.category === "skipped");
    days.push({
      date,
      sessionsPlanned: sessions.length,
      sessionsDone: sessions.filter((e) => isSession(e.category) && e.workout.status === "completed").length,
      sessionsSkipped: sessions.filter((e) => e.category === "skipped").length,
      movementDone: plan.movement.status === "done",
      ...(recoveryStatus(health, date).maintenance ? { restJustified: true } : {}),
      ...(vacationOn(vacations, date) ? { off: true } : {}),
    });
  }
  return days;
}

function loadSportStreak(db: Db, now: LocalNow, todayPlan?: DayPlan): Pick<Motivation, "sport" | "sportToday" | "sportBreak"> {
  let from = weekStart(addDays(now.date, -SPORT_WINDOW_DAYS));
  const oldest = addDays(from, SPORT_WINDOW_DAYS - SPORT_MAX_DAYS);
  let days = loadSportDays(db, now, from, now.date, todayPlan);
  let streak = sportStreak(days, now.date);
  while (from > oldest && streak.openEnded && streak.current > 0) {
    const before = addDays(from, -SPORT_WINDOW_DAYS);
    days = [...loadSportDays(db, now, before, addDays(from, -1)), ...days];
    from = before;
    streak = sportStreak(days, now.date);
  }
  return { sport: streak, sportToday: sportMissing(days.at(-1)!), sportBreak: sportBreak(days, now.date) };
}

/** Objectifs de la semaine de `from`, ramenés aux jours hors vacances (aucun pour une semaine entière de vacances). */
export function loadWeekGoals(db: Db, from: IsoDate, to: IsoDate): WeekGoal[] {
  const vacations = loadVacations(db);
  const openDays = Array.from({ length: 7 }, (_, i) => addDays(weekStart(from), i)).filter((d) => !vacationOn(vacations, d)).length;
  const { completeDays, weighIns } = getSetting(db, "week_targets");
  const targets = { completeDays: scaledTarget(completeDays, openDays), weighIns: scaledTarget(weighIns, openDays) };
  return weekGoals({ days: loadDays(db, from, to), measures: listMeasures(db, from, to), targets }).filter((g) => g.target > 0);
}

/** Une date par séance faite depuis le début des points (ni vélotaf, ni mouvement du jour). */
function sessionDates(db: Db, to: IsoDate): IsoDate[] {
  const byDate = new Map<IsoDate, Workout[]>();
  for (const w of listWorkoutsBetween(db, JOKER_POINTS.since, to)) if (w.status === "completed") byDate.set(w.date, [...(byDate.get(w.date) ?? []), w]);
  return [...byDate].flatMap(([date, list]) => evaluateSessions(list, isOfficeDay(db, date)).filter((e) => isSession(e.category)).map(() => date));
}

/** Série, plaisirs, enjeu du jour et objectifs de la semaine, à partir des prises validées et des pesées. */
export function loadMotivation(db: Db, now: LocalNow, todayPlan?: DayPlan): Motivation {
  const rewards = getSetting(db, "streak_rewards");
  const yearAgo = weekStart(addDays(now.date, -MEAL_STREAK_DAYS));
  // Toujours depuis le début des points : le stock de jokers se rejoue en entier.
  const days = loadDays(db, yearAgo < JOKER_POINTS.since ? yearAgo : JOKER_POINTS.since, now.date);
  const meals = mealStreak(days, now.date, rewards, sessionDates(db, now.date));
  return {
    meals, rewards,
    ...loadSportStreak(db, now, todayPlan),
    stake: stakeFor(meals, rewards),
    remaining: remainingToday(days.at(-1)!),
    comeback: isComeback(days, now.date),
    offPlanToday: !!days.at(-1)!.offPlan,
    week: loadWeekGoals(db, weekStart(now.date), now.date),
  };
}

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
  const lines = ([["Repas", m.meals], ["Sport", m.sport]] as const).filter(([, s]) => s.current >= 2).map(([label, s]) => `${label} : ${s.current} jours`);
  if (lines.length) out.push(`🔥 Séries · ${lines.join(" · ")}`);
  if (!m.offPlanToday && (moment !== "soir" || !m.stake.todayDone)) out.push(...stakeLines(m.stake, m.remaining));
  const mantra = mantraFor(db, plan, moment);
  if (mantra) out.push(`💬 « ${mantra.text} »`);
  return out;
}

/**
 * Version courte pour les notifications : la série en cours ou le plaisir à gagner aujourd'hui (une ligne au
 * plus ; avant une séance, le point de joker qu'elle rapporte), puis le mantra. Le reste est dans « Détail » et dans l'appli.
 */
export function shortMotivationLines(db: Db, plan: DayPlan, now: LocalNow, moment: MantraMoment): string[] {
  const out: string[] = [];
  if (moment === "seance") {
    const line = sessionPointLine(loadMotivation(db, now, plan.date === now.date ? plan : undefined).meals.earned);
    if (line) out.push(line);
  } else {
    const { stake, meals, offPlanToday } = loadMotivation(db, now, plan.date === now.date ? plan : undefined);
    if (stake.today && !stake.todayDone && !offPlanToday) out.push(`🎁 Tes 4 prises aujourd'hui = ${stake.today.reward}`);
    else if (meals.current >= 2) out.push(`🔥 Série repas : ${meals.current} jours`);
  }
  const mantra = mantraFor(db, plan, moment);
  if (mantra) out.push(`💬 « ${mantra.text} »`);
  return out;
}

/** Plaisirs gagnés récemment (série « Repas »), du plus récent au plus ancien. */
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

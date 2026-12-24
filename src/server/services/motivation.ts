import { and, eq, gte, like, lte } from "drizzle-orm";
import type { DayPlan } from "@/domain/dayPlan";
import {
  dayComplete, isComeback, mealStreak, pickMantra, remainingToday, sportWeeks, stakeFor, stakeLines,
  type Mantra, type MantraMoment, type Reward, type SportDay, type SportWeeks, type Stake, type Streak, type StreakDay,
} from "@/domain/motivation";
import { movementStatus } from "@/domain/movement";
import { coveredFreeMeals, launchDay, launchReview, launchReviewLines, SEASON_RULES, seasonPhaseOn, waterLossOn, type LaunchCheck } from "@/domain/season";
import { evaluateSessions } from "@/domain/sessions";
import { addDays, weekStart, type IsoDate, type LocalNow } from "@/domain/time";
import { MEAL_SLOTS, type MealSlot, type Workout } from "@/domain/types";
import { weekGoals, type WeekGoal } from "@/domain/weekGoals";
import type { Db } from "../db/client";
import { dayOverrides, mealLogs, notificationsSent } from "../db/schema";
import { getSetting, setSetting } from "../db/settings";
import { listWorkoutsBetween } from "../db/workouts";
import { isOfficeDay } from "../plan";
import { loadVacations } from "../vacations";
import { scaledTarget, vacationOn } from "@/domain/vacation";
import { listMeasures } from "./body";

/** Séries relues à partir d'un lundi (tout se compte par semaine entière) : un an pour les repas, six mois pour le sport. */
export const MEAL_STREAK_DAYS = 364;
export const SPORT_STREAK_DAYS = 182;
/** Type des notifications « série complétée » (une ligne par série et par palier, le jour où il est atteint). */
export const STREAK_SENT_PREFIX = "streak:";

const isSession = (c: string) => c === "cardio" || c === "strength";

export interface FreeMeals {
  used: number;
  allowed: number;
  /** Le repas copieux de la semaine est pris. */
  copieuxUsed: boolean;
}

export interface Motivation {
  /** Série « Repas » : 4 prises validées, en jours. */
  meals: Streak;
  /** Série « Sport » : en semaines. */
  sport: SportWeeks;
  /** Repas libres de la semaine, `null` hors du plan de saison. */
  freeMeals: FreeMeals | null;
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

interface OtherMeal {
  date: IsoDate;
  slot: string;
  order: number;
  copieux: boolean;
}

/** Repas « autre chose » couverts par les repas libres de leur semaine. `meals` : semaines entières. */
function coveredMeals(db: Db, meals: readonly OtherMeal[]): OtherMeal[] {
  const season = getSetting(db, "season_plan");
  const weeks = new Map<IsoDate, OtherMeal[]>();
  for (const m of meals) if (seasonPhaseOn(season, m.date)) weeks.set(weekStart(m.date), [...(weeks.get(weekStart(m.date)) ?? []), m]);
  return [...weeks].flatMap(([monday, list]) => coveredFreeMeals(list, freeMealsAllowed(db, monday)));
}

/** Repas libres d'une semaine : l'étape de son dernier jour fait foi (la semaine où le plan commence compte). */
const freeMealsAllowed = (db: Db, monday: IsoDate): number => seasonPhaseOn(getSetting(db, "season_plan"), addDays(monday, 6))?.freeMeals ?? 0;

const otherMeals = (db: Db, from: IsoDate, to: IsoDate): OtherMeal[] =>
  db.select().from(mealLogs).where(and(gte(mealLogs.date, from), lte(mealLogs.date, to), eq(mealLogs.status, "hors_plan"))).all()
    .filter((l) => MEAL_SLOTS.includes(l.slot as MealSlot))
    .map((l) => ({ date: l.date, slot: l.slot, order: MEAL_SLOTS.indexOf(l.slot as MealSlot), copieux: (l.snapshot as { offPlan?: unknown }).offPlan === "copieux" }));

function loadFreeMeals(db: Db, date: IsoDate): FreeMeals | null {
  if (!seasonPhaseOn(getSetting(db, "season_plan"), date)) return null;
  const monday = weekStart(date);
  const used = coveredMeals(db, otherMeals(db, monday, date));
  return { used: used.length, allowed: freeMealsAllowed(db, monday), copieuxUsed: used.some((m) => m.copieux) };
}

/** Journées `from` → `to` (bornes comprises) vues par la série « Repas », à partir des prises validées. */
function loadDays(db: Db, from: IsoDate, to: IsoDate): StreakDay[] {
  const onPlan = new Map<IsoDate, number>();
  const add = (date: IsoDate) => onPlan.set(date, (onPlan.get(date) ?? 0) + 1);
  for (const l of db.select().from(mealLogs).where(and(gte(mealLogs.date, from), lte(mealLogs.date, to))).all())
    if (MEAL_SLOTS.includes(l.slot as MealSlot) && l.status !== "hors_plan") add(l.date);
  // Un repas libre compte comme une prise validée ; au-delà, l'écart est seulement noté. Semaine relue depuis son lundi.
  const others = otherMeals(db, weekStart(from), to);
  const covered = new Set(coveredMeals(db, others));
  const offPlan = new Set<IsoDate>();
  for (const m of others) if (m.date >= from) (covered.has(m) ? add : (d: IsoDate) => offPlan.add(d))(m.date);
  const vacations = loadVacations(db);
  const days: StreakDay[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) days.push({ date, mealsOnPlan: onPlan.get(date) ?? 0, ...(offPlan.has(date) ? { offPlan: true } : {}), ...(vacationOn(vacations, date) ? { off: true } : {}) });
  return days;
}

/** Journées `from` → `to` vues par la série « Sport » : une séance faite (ni vélotaf) ou le mouvement du jour. */
function loadSportDays(db: Db, from: IsoDate, to: IsoDate): SportDay[] {
  const byDate = new Map<IsoDate, Workout[]>();
  for (const w of listWorkoutsBetween(db, from, to)) byDate.set(w.date, [...(byDate.get(w.date) ?? []), w]);
  const manual = new Map(db.select().from(dayOverrides).where(and(gte(dayOverrides.date, from), lte(dayOverrides.date, to))).all().map((o) => [o.date, o.movementStatus]));
  const vacations = loadVacations(db);
  const days: SportDay[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const done = (byDate.get(date) ?? []).filter((w) => w.status === "completed");
    const active =
      movementStatus(manual.get(date) ?? "pending", done, "run_walk") === "done" ||
      (done.length > 0 && evaluateSessions(done, isOfficeDay(db, date)).some((e) => isSession(e.category)));
    days.push({ date, active, ...(vacationOn(vacations, date) ? { off: true } : {}) });
  }
  return days;
}

/** Jours de sport visés la semaine de ce lundi (4 hors du plan de saison). */
const sportTarget = (db: Db) => {
  const season = getSetting(db, "season_plan");
  return (monday: IsoDate) => seasonPhaseOn(season, addDays(monday, 6))?.sportDays ?? 4;
};

/** Semaine en cours lue jusqu'au dimanche : des vacances à venir allègent déjà l'objectif. */
const loadSport = (db: Db, today: IsoDate): SportWeeks =>
  sportWeeks(loadSportDays(db, weekStart(addDays(today, -SPORT_STREAK_DAYS)), addDays(weekStart(today), 6)), today, sportTarget(db));

/** Lancement : jour, règles du jour, et bilan à partir du 7ᵉ jour (gardé une semaine après la fin). */
export interface Launch {
  /** 1 à 14, `null` une fois terminé. */
  day: number | null;
  complete: boolean;
  checks: LaunchCheck[];
  review: string[];
}

export function loadLaunch(db: Db, date: IsoDate): Launch | null {
  const season = getSetting(db, "season_plan");
  const day = launchDay(season, date);
  if (day === null && !(waterLossOn(season, date))) return null;
  const last = [date, addDays(season.launch, SEASON_RULES.launchDays - 1)].sort()[0]!;
  const days = loadDays(db, season.launch, last);
  const active = new Map(loadSportDays(db, season.launch, last).map((d) => [d.date, d.active]));
  const all = getSetting(db, "launch_checks");
  const measures = listMeasures(db, season.launch, date).filter((m) => !m.retention).sort((a, b) => a.date.localeCompare(b.date));
  const review = launchReview({
    days: days.map((d) => ({ complete: dayComplete(d), active: !!active.get(d.date) || !!all[d.date]?.includes("bouger") })),
    weightsKg: measures.flatMap((m) => (m.weightKg === null ? [] : [m.weightKg])),
    waistsCm: measures.flatMap((m) => (m.waistCm === null ? [] : [m.waistCm])),
  });
  const checks = new Set(all[date] ?? []);
  if (active.get(date)) checks.add("bouger");
  return { day, complete: dayComplete(days.at(-1)!), checks: [...checks], review: days.length >= 7 ? launchReviewLines(review) : [] };
}

export function toggleLaunchCheck(db: Db, date: IsoDate, check: LaunchCheck): boolean {
  if (launchDay(getSetting(db, "season_plan"), date) === null) return false;
  const all = getSetting(db, "launch_checks");
  const day = all[date] ?? [];
  setSetting(db, "launch_checks", { ...all, [date]: day.includes(check) ? day.filter((c) => c !== check) : [...day, check] });
  return true;
}

/** Objectifs de la semaine de `from`, ramenés aux jours hors vacances (aucun pour une semaine entière de vacances). */
export function loadWeekGoals(db: Db, from: IsoDate, to: IsoDate): WeekGoal[] {
  const vacations = loadVacations(db);
  const openDays = Array.from({ length: 7 }, (_, i) => addDays(weekStart(from), i)).filter((d) => !vacationOn(vacations, d)).length;
  const { completeDays, weighIns } = getSetting(db, "week_targets");
  const targets = { completeDays: scaledTarget(completeDays, openDays), weighIns: scaledTarget(weighIns, openDays) };
  return weekGoals({ days: loadDays(db, from, to), measures: listMeasures(db, from, to), targets }).filter((g) => g.target > 0);
}

/** Série, plaisirs, enjeu du jour et objectifs de la semaine, à partir des prises validées et des pesées. */
export function loadMotivation(db: Db, now: LocalNow): Motivation {
  const rewards = getSetting(db, "streak_rewards");
  const days = loadDays(db, weekStart(addDays(now.date, -MEAL_STREAK_DAYS)), now.date);
  const meals = mealStreak(days, now.date, rewards);
  return {
    meals, rewards,
    sport: loadSport(db, now.date),
    freeMeals: loadFreeMeals(db, now.date),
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
  const m = loadMotivation(db, now);
  const out: string[] = [];
  const lines = ([["Repas", m.meals, "jours"], ["Sport", m.sport, "semaines"]] as const).filter(([, s]) => s.current >= 2).map(([label, s, unit]) => `${label} : ${s.current} ${unit}`);
  if (lines.length) out.push(`🔥 Séries · ${lines.join(" · ")}`);
  if (!m.offPlanToday && (moment !== "soir" || !m.stake.todayDone)) out.push(...stakeLines(m.stake, m.remaining));
  const mantra = mantraFor(db, plan, moment);
  if (mantra) out.push(`💬 « ${mantra.text} »`);
  return out;
}

/**
 * Version courte pour les notifications : la série en cours ou le plaisir à gagner aujourd'hui (une ligne au
 * plus ; rien avant une séance), puis le mantra. Le reste est dans « Détail » et dans l'appli.
 */
export function shortMotivationLines(db: Db, plan: DayPlan, now: LocalNow, moment: MantraMoment): string[] {
  const out: string[] = [];
  if (moment !== "seance") {
    const { stake, meals, offPlanToday } = loadMotivation(db, now);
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

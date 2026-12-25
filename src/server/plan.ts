import { seasonGoal, seasonPhaseOn, waterLossOn } from "@/domain/season";
import { and, count, gte, lte, eq, max } from "drizzle-orm";
import { computeDayPlan, type DayPlan } from "@/domain/dayPlan";
import { isRaceA } from "@/domain/riche";
import { effectiveStart } from "@/domain/sessions";
import { SKIPPED } from "@/domain/offPlan";
import { EVENING_RULES } from "@/domain/evening";
import { dinnerAfterTrip } from "@/domain/steps";
import { addDays, isoWeekday, type IsoDate, type LocalNow } from "@/domain/time";
import { workModeFromAgenda, type WorkMode } from "@/domain/workMode";
import { isRetentionPhase, lutealState, type LutealState } from "@/domain/luteal";
import type { CommuteMode } from "@/domain/constants";
import { athleteAgendaIsFresh, athleteEventsOn } from "./athleteCalendar";
import type { Db } from "./db/client";
import { dayOverrides, mealLogs, wellness, workouts as workoutsTable } from "./db/schema";
import { stepsOn } from "@/domain/checkpoint";
import { retentionFromCycle } from "@/domain/cycle";
import { recoveryStatus } from "@/domain/recovery";
import type { EaStatus } from "@/domain/ea";
import type { GoalInput } from "@/domain/goal";
import { weekdayTrip } from "./services/batchState";
import { loadEaTrend } from "./services/ea";
import { lossRate } from "./services/body";
import { getSetting } from "./db/settings";
import { listWorkoutsBetween } from "./db/workouts";
import { lightenForGuests } from "@/domain/guests";
import { feelingPauseUntil } from "@/domain/feeling";
import { listFeelings } from "./services/feeling";
import { isVacation } from "./vacations";

export interface OfficeDayInfo {
  mode: WorkMode;
  office: boolean;
  travel: boolean;
  /** Congés notés dans l'agenda : traités comme un jour à la maison, affichés « Congés ». */
  leave?: true;
  source: "manuel" | "agenda" | "defaut" | "vacances";
  reason: string | null;
  /**
   * Agenda Athlète configuré mais en échec / périmé : le mode par défaut sert au plan, mais la présence
   * du conjoint n'applique PAS « Bureau → déjeuner sans conjoint » (dans le doute, verrou allergie actif).
   */
  uncertain: boolean;
}

/** Vacances (jamais au Bureau), puis bascule manuelle > agenda Athlète à jour (< 6 h) > jours par défaut. */
export function officeDayInfo(db: Db, date: IsoDate): OfficeDayInfo {
  const o = db.select().from(dayOverrides).where(eq(dayOverrides.date, date)).get();
  const vacation = isVacation(db, date);
  const info = (mode: WorkMode, source: OfficeDayInfo["source"], reason: string | null, uncertain = false): OfficeDayInfo => ({
    mode, office: mode === "office", travel: mode === "travel", source, reason, uncertain,
  });
  if (vacation) return info("remote", "vacances", null);
  const manual = o?.workMode ?? (o?.isOfficeDay === null || o?.isOfficeDay === undefined ? null : o.isOfficeDay ? "office" : "remote");
  if (manual) return info(manual, "manuel", null);
  const fresh = athleteAgendaIsFresh(db);
  if (fresh) {
    const s = workModeFromAgenda(
      date,
      athleteEventsOn(db, date),
      getSetting(db, "athlete_remote_keywords"),
      getSetting(db, "athlete_office_keywords"),
      getSetting(db, "athlete_travel_keywords"),
    );
    if (s) return { ...info(s.mode, "agenda", s.reason), ...(s.leave ? { leave: true } : {}) };
  }
  // Statut présent = ATHLETE_ICAL_URL configuré (effacé quand le lien est retiré).
  const configured = getSetting(db, "athlete_sync_status") !== null;
  const office = getSetting(db, "office_default_weekdays").includes(isoWeekday(date));
  return info(office ? "office" : "remote", "defaut", null, configured && !fresh && office);
}

/** Phase lutéale du jour : bascule des Réglages (prioritaire, « Forcer actif » ≤ 14 j) puis intervals.icu. */
export function lutealFor(db: Db, date: IsoDate): LutealState {
  const w = db
    .select({ phase: wellness.menstrualPhase, predicted: wellness.menstrualPhasePredicted })
    .from(wellness)
    .where(eq(wellness.date, date))
    .get();
  return lutealState({ date, mode: getSetting(db, "luteal_mode"), forcedAt: getSetting(db, "luteal_forced_at"), phase: w?.phase, predicted: w?.predicted });
}

/** Case « Rétention d'eau » précochée : cycle lu dans Garmin Connect, phase lutéale (réglage ou intervals.icu) ou règles saisies dans intervals.icu. */
export function retentionLikely(db: Db, date: IsoDate): boolean {
  const w = db.select({ phase: wellness.menstrualPhase, predicted: wellness.menstrualPhasePredicted }).from(wellness).where(eq(wellness.date, date)).get();
  if (retentionFromCycle(getSetting(db, "garmin_cycle")?.cycle, date)) return true;
  return lutealFor(db, date).active || isRetentionPhase(w?.phase) || (!w?.phase && isRetentionPhase(w?.predicted));
}

/** Horaires d'un jour de Bureau ; courses en rentrant : le dîner attend le retour. */
function officeMeals(db: Db, date: IsoDate) {
  const meals = getSetting(db, "meal_schedule_office");
  const later = dinnerAfterTrip({ ...EVENING_RULES, ...getSetting(db, "evening_kitchen") }.officeHomeAt);
  return later > meals.diner && weekdayTrip(db, date) ? { ...meals, diner: later } : meals;
}

/** Transport d'un jour de Bureau : bascule 1 tap > défaut du jour (Réglages), ou courses en rentrant > vélotaf. */
export function commuteFor(db: Db, date: IsoDate): { mode: CommuteMode; source: "manuel" | "defaut" } {
  const o = db.select().from(dayOverrides).where(eq(dayOverrides.date, date)).get();
  if (o?.commuteMode) return { mode: o.commuteMode, source: "manuel" };
  return { mode: getSetting(db, "car_default_weekdays").includes(isoWeekday(date)) || weekdayTrip(db, date) ? "voiture" : "velotaf", source: "defaut" };
}

export function isOfficeDay(db: Db, date: IsoDate): boolean {
  return officeDayInfo(db, date).office;
}

/**
 * Énergie disponible des 7 derniers jours clos, pour la pause automatique de « m'affiner ». Calcul coûteux (14 jours
 * de journal) : gardé en mémoire tant que la date et le journal des prises et les séances réalisées ne changent pas.
 */
const eaStatusCache = new WeakMap<Db, { key: string; status: EaStatus }>();
function eaStatusFor(db: Db, today: IsoDate): EaStatus {
  const logs = db.select({ n: count(), at: max(mealLogs.updatedAt) }).from(mealLogs).get();
  const done = db.select({ n: count() }).from(workoutsTable).where(eq(workoutsTable.status, "completed")).get()?.n ?? 0;
  const key = `${today}|${logs?.n ?? 0}|${logs?.at ?? ""}|${done}`;
  const hit = eaStatusCache.get(db);
  if (hit?.key === key) return hit.status;
  const status = loadEaTrend(db, today).status;
  eaStatusCache.set(db, { key, status });
  return status;
}

/**
 * Objectif « m'affiner » (Réglages) et données des pauses automatiques : compétition A ou B dans les 7 jours,
 * énergie disponible basse sur 7 jours, perte de poids trop rapide. Pour un jour passé, on lit ce qui était connu
 * ce jour-là ; pour un jour à venir, ce qui est connu aujourd'hui.
 */
export function goalFor(db: Db, date: IsoDate, now: LocalNow): Omit<GoalInput, "date" | "recoveryTriggered"> {
  const asOf = date < now.date ? date : now.date;
  const raceSoon = listWorkoutsBetween(db, addDays(date, 1), addDays(date, 7)).some((w) => w.isRace && w.status !== "skipped" && w.raceCategory !== "C");
  const checkpoint = getSetting(db, "deficit_checkpoint");
  const season = getSetting(db, "season_plan");
  const phase = seasonPhaseOn(season, date);
  return {
    setting: seasonGoal(season, getSetting(db, "body_goal"), date),
    deficitSteps: stepsOn(checkpoint, date) + (phase?.steps ?? 0),
    seasonPause: phase?.noDeficit ?? false,
    waterLoss: waterLossOn(season, date),
    checkpointPauseUntil: checkpoint.pauseUntil,
    raceSoon,
    feelingPause: feelingPauseUntil(listFeelings(db, asOf), date) !== null,
    vacation: isVacation(db, date),
    eaStatus: date >= now.date ? eaStatusFor(db, now.date) : null,
    lossPctPerWeek: lossRate(db, asOf),
  };
}

/** Petit-déjeuner noté « pas pris » : réparti sur le déjeuner et la collation. */
function breakfastSkippedOn(db: Db, date: IsoDate): boolean {
  const log = db.select({ status: mealLogs.status, snapshot: mealLogs.snapshot }).from(mealLogs).where(and(eq(mealLogs.date, date), eq(mealLogs.slot, "petit_dejeuner"))).get();
  return log?.status === "hors_plan" && (log.snapshot as { offPlan?: unknown }).offPlan === SKIPPED;
}

/** Données du matin (sommeil, variabilité, cœur au repos) du jour et des 7 précédents. */
const morningSeries = (db: Db, date: IsoDate) =>
  db
    .select({ date: wellness.date, hrv: wellness.hrv, restingHr: wellness.restingHr, sleepSecs: wellness.sleepSecs, sleepScore: wellness.sleepScore })
    .from(wellness)
    .where(and(gte(wellness.date, addDays(date, -7)), lte(wellness.date, date)))
    .all();

/** Récupération mesurée ce matin-là, quelle que soit la couleur de la journée. */
export const recoveryOn = (db: Db, date: IsoDate) => recoveryStatus(morningSeries(db, date), date);

/** Plan du jour recalculé à la volée (aucun cache) à partir des séances + choix locaux. */
export function loadDayPlan(db: Db, date: IsoDate, now: LocalNow): DayPlan {
  const y = addDays(date, -1);
  const t = addDays(date, 1);
  const all = listWorkoutsBetween(db, y, t);
  const override = db.select().from(dayOverrides).where(eq(dayOverrides.date, date)).get();

  const today = officeDayInfo(db, date);
  const tomorrow = officeDayInfo(db, t);
  const plan = computeDayPlan({
    date,
    now,
    workouts: {
      yesterday: all.filter((w) => w.date === y),
      today: all.filter((w) => w.date === date),
      tomorrow: all.filter((w) => w.date === t),
    },
    office: { yesterday: isOfficeDay(db, y), today: today.office, tomorrow: tomorrow.office },
    ...(today.leave ? { leave: true } : {}),
    travel: { today: today.travel, tomorrow: tomorrow.travel },
    commute: commuteFor(db, date).mode,
    commuteAround: { yesterday: commuteFor(db, y).mode, tomorrow: commuteFor(db, t).mode },
    hrvSeries: morningSeries(db, date),
    // Cadre Riché : compétition à J+2 (fenêtre de 48 h ; J+1 est déjà dans `tomorrow`).
    upcomingRaces: listWorkoutsBetween(db, addDays(date, 2), addDays(date, 2))
      .filter((w) => isRaceA(w) && w.status !== "skipped")
      .map((w) => ({ date: w.date, start: effectiveStart(w), title: w.title })),
    movementManualStatus: override?.movementStatus ?? "pending",
    schedules: { office: officeMeals(db, date), remote: getSetting(db, "meal_schedule_remote") },
    ...(override?.mealTimes ? { mealTimes: override.mealTimes } : {}),
    ...(date <= now.date && breakfastSkippedOn(db, date) ? { breakfastSkipped: true } : {}),
    options: {
      shakerProteinG: getSetting(db, "shaker_protein_g"),
      // Garde-fou récupération : le jour même seulement (wellness du matin) ; jamais pour les courses à venir.
      recoveryGuard: date === now.date,
      badNight: override?.badNight ?? false,
      luteal: lutealFor(db, date).active,
      leanMassKg: getSetting(db, "athlete_ffm_kg"),
      goal: goalFor(db, date, now),
    },
  });
  // Repas invités avec l'option « alléger les autres repas du jour ».
  return getSetting(db, "guest_meals")
    .filter((m) => m.date === date && m.lighten)
    .reduce((p, m) => lightenForGuests(p, m), plan);
}

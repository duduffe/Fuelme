import { and, gte, lte, eq } from "drizzle-orm";
import { computeDayPlan, type DayPlan } from "@/domain/dayPlan";
import { addDays, isoWeekday, type IsoDate, type LocalNow } from "@/domain/time";
import { workModeFromAgenda } from "@/domain/workMode";
import { lutealState, type LutealState } from "@/domain/luteal";
import { athleteAgendaIsFresh, athleteEventsOn } from "./athleteCalendar";
import type { Db } from "./db/client";
import { dayOverrides, wellness } from "./db/schema";
import { getSetting } from "./db/settings";
import { listWorkoutsBetween } from "./db/workouts";

export interface OfficeDayInfo {
  office: boolean;
  source: "manuel" | "agenda" | "defaut";
  reason: string | null;
  /**
   * Agenda Athlète configuré mais en échec / périmé : le mode par défaut sert au plan, mais la présence
   * du conjoint n'applique PAS « Bureau → déjeuner sans conjoint » (dans le doute, verrou allergie actif).
   */
  uncertain: boolean;
}

/** Bureau / Télétravail : bascule manuelle > agenda Athlète à jour (< 6 h) > jours par défaut. */
export function officeDayInfo(db: Db, date: IsoDate): OfficeDayInfo {
  const o = db.select().from(dayOverrides).where(eq(dayOverrides.date, date)).get();
  if (o?.isOfficeDay !== null && o?.isOfficeDay !== undefined) return { office: o.isOfficeDay, source: "manuel", reason: null, uncertain: false };
  const fresh = athleteAgendaIsFresh(db);
  if (fresh) {
    const s = workModeFromAgenda(date, athleteEventsOn(db, date), getSetting(db, "athlete_remote_keywords"), getSetting(db, "athlete_office_keywords"));
    if (s) return { office: s.office, source: "agenda", reason: s.reason, uncertain: false };
  }
  // Statut présent = ATHLETE_ICAL_URL configuré (effacé quand le lien est retiré).
  const configured = getSetting(db, "athlete_sync_status") !== null;
  const office = getSetting(db, "office_default_weekdays").includes(isoWeekday(date));
  return { office, source: "defaut", reason: null, uncertain: configured && !fresh && office };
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

export function isOfficeDay(db: Db, date: IsoDate): boolean {
  return officeDayInfo(db, date).office;
}

/** Plan du jour recalculé à la volée (aucun cache) à partir des séances + choix locaux. */
export function loadDayPlan(db: Db, date: IsoDate, now: LocalNow): DayPlan {
  const y = addDays(date, -1);
  const t = addDays(date, 1);
  const all = listWorkoutsBetween(db, y, t);
  const override = db.select().from(dayOverrides).where(eq(dayOverrides.date, date)).get();
  const hrvSeries = db
    .select({ date: wellness.date, hrv: wellness.hrv, restingHr: wellness.restingHr, sleepSecs: wellness.sleepSecs, sleepScore: wellness.sleepScore })
    .from(wellness)
    .where(and(gte(wellness.date, addDays(date, -7)), lte(wellness.date, date)))
    .all();

  return computeDayPlan({
    date,
    now,
    workouts: {
      yesterday: all.filter((w) => w.date === y),
      today: all.filter((w) => w.date === date),
      tomorrow: all.filter((w) => w.date === t),
    },
    office: { yesterday: isOfficeDay(db, y), today: isOfficeDay(db, date), tomorrow: isOfficeDay(db, t) },
    hrvSeries,
    tendonStiffness: override?.tendonStiffness ?? false,
    movementSlot: override?.movementSlot ?? null,
    movementManualStatus: override?.movementStatus ?? "pending",
    schedules: { office: getSetting(db, "meal_schedule_office"), remote: getSetting(db, "meal_schedule_remote") },
    options: {
      shakerProteinG: getSetting(db, "shaker_protein_g"),
      // Garde-fou récupération : le jour même seulement (wellness du matin) ; jamais pour les courses à venir.
      recoveryGuard: date === now.date,
      luteal: lutealFor(db, date).active,
    },
  });
}

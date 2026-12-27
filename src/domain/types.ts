import type { HHMM, IsoDate } from "./time";

export const DAY_COLORS = ["vert", "jaune", "rouge"] as const;
export type DayColor = (typeof DAY_COLORS)[number];

export const DISCIPLINES = ["ride", "run", "swim", "brick", "walk", "strength", "other"] as const;
export type Discipline = (typeof DISCIPLINES)[number];

/** Moment présumé d'une séance sans heure (cf. arbitrage J-1 : « matin » par défaut). */
export const SESSION_TIMINGS = ["matin", "midi", "soir"] as const;
export type SessionTiming = (typeof SESSION_TIMINGS)[number];

/**
 * Séance telle que vue par le moteur, après déduplication events/activities
 * et application des choix locaux (zappée, moment forcé).
 */
export interface Workout {
  id: string;
  date: IsoDate;
  /** Heure de début locale, `null` si l'event intervals.icu n'a pas d'heure. */
  startTime: HHMM | null;
  /** Moment forcé par l'utilisatrice pour une séance sans heure. */
  timingOverride?: SessionTiming | null;
  title: string;
  description?: string | null;
  discipline: Discipline;
  /** Durée de mouvement (TSS, seuils de durée). */
  durationMin: number;
  /** Durée écoulée, arrêts compris (chronologie : fin de séance, transitions de Brick). */
  elapsedMin?: number | null;
  /** Compétition (event RACE_A/B/C) : toujours traitée comme intense. */
  isRace?: boolean;
  /** Priorité de la compétition (RACE_A/B/C) ; `null` = inconnue (traitée comme A, par prudence). */
  raceCategory?: "A" | "B" | "C" | null;
  tssPlanned: number | null;
  tssActual: number | null;
  /** `completed` = activité réalisée (prime sur l'event planifié). */
  status: "planned" | "completed" | "skipped";
  /** Instant local où la séance a été zappée (pour la règle des 19h00). */
  skippedAt?: { date: IsoDate; time: HHMM } | null;
  /** Flag `commute` éventuellement fourni par l'API. */
  commuteFlag?: boolean;
  /** Activité réalisée sans séance planifiée correspondante (ex. trajet enregistré par la montre). */
  unplanned?: boolean;
  /** Heure d'avant, quand « Un imprévu ? » l'a déplacée (`null` : elle n'en avait pas). */
  movedFrom?: HHMM | null;
  /** Version facile après une mauvaise nuit : ce que la séance devait être (`domain/easySession.ts`). */
  eased?: { title: string; durationMin: number };
  /**
   * Décision de Velocity pour ce jour (`domain/velocity.ts`), lue seulement s'il est choisi pour alléger les séances.
   * `recovery` : allégée pour mauvaise récupération, le déficit du jour s'arrête.
   */
  coach?: { decision: "normale" | "allegee" | "complete"; recovery: boolean };
}

export const MEAL_SLOTS = ["petit_dejeuner", "dejeuner", "collation", "diner"] as const;
export type MealSlot = (typeof MEAL_SLOTS)[number];

export type MovementMode = "walk" | "covered";
export type MovementStatus = "pending" | "done" | "skipped";

export interface WellnessPoint {
  date: IsoDate;
  hrv: number | null;
  restingHr?: number | null;
  sleepSecs?: number | null;
  sleepScore?: number | null;
}

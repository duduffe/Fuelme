import type { SyncEvent } from "./intervals";
import { addDays, isoWeekday, weekStart, type HHMM, type IsoDate, type LocalNow } from "./time";
import type { Workout } from "./types";

/**
 * Séance pas faite (24 décembre 2026) : une seule règle, pour ne rien avoir à décider. La musculation manquée du lundi
 * au vendredi se fait le samedi à 11 h ; les autres séances ne se rattrapent pas.
 */
export const CATCH_UP = { weekday: 6, time: "11:00" as HHMM } as const;

export const MOVED_PREFIX = "move:";
export const movedId = (workoutId: string) => `${MOVED_PREFIX}${workoutId}`;
export const isMoved = (eventId: string | null) => eventId?.startsWith(MOVED_PREFIX) ?? false;

/** Ce que le rattrapage doit savoir d'une séance : la sienne propre (`moved`) ne se rattrape pas une seconde fois. */
export type CatchUpSession = Pick<Workout, "id" | "date" | "title" | "description" | "discipline" | "durationMin" | "tssPlanned" | "status"> & { moved?: boolean };

/**
 * La même musculation, samedi à 11 h ; `null` si elle ne se rattrape pas : autre discipline, HIIT, week-end, samedi
 * déjà pris par une séance (une balade cède sa place), vacances ou déplacement ce samedi-là.
 */
export function catchUpEvent(input: { missed: CatchUpSession; saturday: readonly CatchUpSession[]; now: LocalNow; away: (date: IsoDate) => boolean }): SyncEvent | null {
  const { missed: w } = input;
  if (w.discipline !== "strength" || /\bhiit\b/i.test(w.title) || w.moved || isoWeekday(w.date) >= CATCH_UP.weekday) return null;
  const date = addDays(weekStart(w.date), CATCH_UP.weekday - 1);
  if (date <= input.now.date || input.away(date)) return null;
  if (input.saturday.some((s) => s.date === date && s.status !== "skipped" && s.discipline !== "walk")) return null;
  return { id: movedId(w.id), date, startTime: CATCH_UP.time, title: w.title, description: w.description ?? null, discipline: "strength", durationMin: w.durationMin, load: w.tssPlanned };
}

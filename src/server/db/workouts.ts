import { and, gte, lte, eq } from "drizzle-orm";
import { easySession } from "@/domain/easySession";
import type { HHMM, IsoDate } from "@/domain/time";
import type { Workout } from "@/domain/types";
import { withUsualTimes } from "@/domain/usualSessions";
import type { Db } from "./client";
import { workoutOverrides, workouts } from "./schema";
import { getSetting } from "./settings";

type Row = typeof workouts.$inferSelect;
type OverrideRow = typeof workoutOverrides.$inferSelect;

function parseLocalInstant(s: string | null | undefined): { date: IsoDate; time: HHMM } | null {
  if (!s) return null;
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(s);
  return m ? { date: m[1] as IsoDate, time: m[2] as HHMM } : null;
}

/** Ligne SQLite + choix locaux → séance du moteur. Une activité réalisée annule un zap, une heure changée et la version facile. */
export function toDomainWorkout(row: Row, override: OverrideRow | null): Workout {
  const w = planOf(row, override);
  return (override?.easy ? easySession(w) : null) ?? w;
}

function planOf(row: Row, override: OverrideRow | null): Workout {
  const skippedAt = parseLocalInstant(override?.skippedAt);
  const status: Workout["status"] = row.status === "completed" ? "completed" : skippedAt ? "skipped" : "planned";
  // Heure changée par « Un imprévu ? » ; une activité réalisée garde son heure réelle.
  const moved = status === "completed" ? null : (override?.startTime ?? null);
  return {
    id: String(row.id),
    date: row.date,
    startTime: moved ?? row.startTime,
    ...(moved ? { movedFrom: row.startTime } : {}),
    timingOverride: override?.timing ?? null,
    title: row.title,
    description: row.description,
    discipline: row.discipline,
    durationMin: row.durationMin,
    elapsedMin: row.elapsedMin,
    isRace: row.isRace,
    raceCategory: row.raceCategory ?? null,
    tssPlanned: row.tssPlanned,
    tssActual: row.tssActual,
    status,
    skippedAt: status === "skipped" ? skippedAt : null,
    commuteFlag: row.commuteFlag,
    unplanned: row.eventId === null && status === "completed",
  };
}

/** Seul point de lecture des séances : heures habituelles et choix locaux sont déjà appliqués. */
export function listWorkoutsBetween(db: Db, from: IsoDate, to: IsoDate): Workout[] {
  const list = db
    .select()
    .from(workouts)
    .leftJoin(workoutOverrides, eq(workoutOverrides.workoutId, workouts.id))
    .where(and(gte(workouts.date, from), lte(workouts.date, to)))
    .all()
    .map((r) => toDomainWorkout(r.workouts, r.workout_overrides));
  const untimed = (w: Workout) => w.startTime === null || w.movedFrom === null;
  if (!list.some(untimed)) return list;
  const { confirmedOn, items } = getSetting(db, "usual_sessions");
  if (!confirmedOn) return list;
  // Séance sans heure déplacée à la main : son heure habituelle est celle « d'avant ».
  return withUsualTimes(list, items).map((w) => (w.movedFrom === null ? { ...w, movedFrom: withUsualTimes([{ ...w, startTime: null }], items)[0]!.startTime } : w));
}

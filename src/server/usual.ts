import { and, eq, gte, isNotNull, lte } from "drizzle-orm";
import { COMMUTE_RULES } from "@/domain/constants";
import type { MergedWorkout, SyncActivity, SyncEvent } from "@/domain/intervals";
import { catchUpEvent, isMoved, movedId } from "@/domain/catchUp";
import { normalizeText } from "@/domain/text";
import { addDays, type IsoDate, type LocalNow } from "@/domain/time";
import { coachDecision } from "@/domain/velocity";
import { habitEvents, isHabit, usualSessionsError, type KnownSession, type UsualSession } from "@/domain/usualSessions";
import type { Db } from "./db/client";
import { workoutOverrides, workouts } from "./db/schema";
import { getSetting, setSetting } from "./db/settings";
import { listWorkoutsBetween } from "./db/workouts";
import { applyWorkouts, syncWindow } from "./intervals/apply";
import { officeDayInfo } from "./plan";
import { isVacation } from "./vacations";

/** Séances tenues par Fuelme (habitudes, muscu replacée au samedi) : intervals.icu ne les connaît pas. */
export const isLocal = (eventId: string | null) => isHabit(eventId) || isMoved(eventId);

type Row = typeof workouts.$inferSelect;
const rowsIn = (db: Db, w: { oldest: IsoDate; newest: IsoDate }): Row[] =>
  db.select().from(workouts).where(and(gte(workouts.date, w.oldest), lte(workouts.date, w.newest))).all();

const asEvent = (r: Row): SyncEvent => ({
  id: r.eventId!, date: r.date, startTime: r.startTime, title: r.title, description: r.description, discipline: r.discipline,
  durationMin: r.durationMin, load: r.tssPlanned, isRace: r.isRace, raceCategory: r.raceCategory ?? null,
});

const known = (x: { date: IsoDate; discipline: Row["discipline"]; title: string; durationMin: number; isRace?: boolean; commute?: boolean }): KnownSession => ({
  date: x.date, discipline: x.discipline, title: x.title, durationMin: x.durationMin, isRace: x.isRace,
  commute: x.commute || (x.discipline === "ride" && (x.durationMin <= COMMUTE_RULES.maxDurationMin || COMMUTE_RULES.titleRe.test(normalizeText(x.title)))),
});

/**
 * Séances tenues par Fuelme à joindre à celles d'intervals.icu : celles déjà en place (une activité peut les
 * compléter), et les habitudes qui manquent d'ici la fin de la fenêtre.
 */
export function localEvents(db: Db, now: LocalNow, planned: readonly SyncEvent[], activities: readonly SyncActivity[]): SyncEvent[] {
  const window = syncWindow(now.date);
  const local = rowsIn(db, window).filter((r) => isLocal(r.eventId));
  const habits = local.filter((r) => isHabit(r.eventId));
  const usual = getSetting(db, "usual_sessions");
  const existing = new Set(habits.map((r) => r.eventId!));
  // Un HIIT que Velocity a changé en marche n'est pas un HIIT manquant : rien de neuf ne s'ajoute ce jour-là.
  const eased = new Set(getSetting(db, "session_easing") === "velocity" ? planned.filter((p) => coachDecision(p.description, p.date)?.decision === "allegee").map((p) => p.date) : []);
  const wanted = usual.confirmedOn
    ? habitEvents({
        items: usual.items,
        now,
        to: window.newest,
        planned: planned.map(known),
        unplannedDone: activities.filter((a) => !a.pairedEventId).map(known),
        skip: (d) => isVacation(db, d) || officeDayInfo(db, d).travel,
        existing,
      }).filter((e) => !eased.has(e.date) || existing.has(e.id))
    : [];
  const ids = new Set(wanted.map((e) => e.id));
  const skipped = new Set(db.select({ id: workoutOverrides.workoutId }).from(workoutOverrides).where(isNotNull(workoutOverrides.skippedAt)).all().map((o) => movedId(String(o.id))));
  // Séances faites et jours passés : la ligne reste, pour que l'activité garde sa séance (sauf si intervals.icu prévoit la
  // même). Muscu replacée : tant que celle qu'elle remplace est notée « pas faite ».
  const stays = (r: Row) =>
    r.status === "completed" || r.date < now.date ? !planned.some((p) => p.date === r.date && p.discipline === r.discipline) : isMoved(r.eventId) && skipped.has(r.eventId!);
  return [...local.filter((r) => !ids.has(r.eventId!) && stays(r)).map(asEvent), ...wanted];
}

/** Même calcul sans intervals.icu (non configuré, en panne, ou juste après la confirmation), à partir de la base. */
export function refreshUsual(db: Db, now: LocalNow, at = new Date().toISOString()): void {
  const window = syncWindow(now.date);
  const rows = rowsIn(db, window);
  const planned = rows.filter((r) => r.eventId && !isLocal(r.eventId)).map(asEvent);
  const activities = rows.filter((r) => r.activityId && (!r.eventId || isLocal(r.eventId))).map(
    (r): SyncActivity => ({ id: r.activityId!, date: r.date, startTime: r.startTime ?? "12:00", title: r.title, description: null, discipline: r.discipline, durationMin: r.durationMin, load: null, kcal: null, commute: r.commuteFlag, pairedEventId: r.eventId }),
  );
  const events = localEvents(db, now, planned, activities);
  const wanted = new Map(events.map((e) => [e.id, e]));
  const merged: MergedWorkout[] = rows
    .filter((r) => !isLocal(r.eventId) || r.status === "completed" || wanted.has(r.eventId!))
    .map((r) => {
      const e = r.status === "completed" ? undefined : wanted.get(r.eventId ?? "");
      return { ...r, startTime: e?.startTime ?? r.startTime, durationMin: e?.durationMin ?? r.durationMin, raceCategory: r.raceCategory ?? null };
    });
  const inPlace = new Set(merged.map((m) => m.eventId));
  for (const e of events)
    if (!inPlace.has(e.id))
      merged.push({
        eventId: e.id, activityId: null, date: e.date, startTime: e.startTime, title: e.title, description: e.description, discipline: e.discipline, durationMin: e.durationMin,
        elapsedMin: null, isRace: false, raceCategory: null, tssPlanned: e.load, tssActual: null, kcalActive: null, commuteFlag: false, status: "planned",
      });
  applyWorkouts(db, merged, window, at);
}

/** Confirmation (ou modification) des heures habituelles : effet immédiat sur les quinze jours qui viennent. */
export function saveUsualSessions(db: Db, items: readonly UsualSession[], now: LocalNow): { error: string } | null {
  const error = usualSessionsError(items);
  if (error) return { error };
  setSetting(db, "usual_sessions", { confirmedOn: now.date, items: [...items] });
  refreshUsual(db, now);
  return null;
}

/** Muscu pas faite : la même, samedi à 11 h. Rend le jour choisi, ou `null` si la séance ne se rattrape pas. */
export function catchUpMissed(db: Db, workoutId: number, now: LocalNow, at = new Date().toISOString()): IsoDate | null {
  const row = db.select().from(workouts).where(eq(workouts.id, workoutId)).get();
  const missed = row && listWorkoutsBetween(db, row.date, row.date).find((w) => w.id === String(row.id));
  if (!row || !missed) return null;
  const event = catchUpEvent({
    missed: { ...missed, title: row.title, durationMin: row.durationMin, tssPlanned: row.tssPlanned, moved: isMoved(row.eventId) },
    saturday: listWorkoutsBetween(db, addDays(row.date, 1), addDays(row.date, 6)),
    now,
    away: (d) => isVacation(db, d) || officeDayInfo(db, d).travel,
  });
  if (!event) return null;
  const { load, id, ...rest } = event;
  db.insert(workouts).values({ ...rest, eventId: id, tssPlanned: load, isRace: false, raceCategory: null, syncedAt: at }).onConflictDoNothing().run();
  return event.date;
}

/** Finalement faite : la séance de rattrapage n'a plus lieu d'être (sauf si elle est déjà faite). */
export function dropCatchUp(db: Db, workoutId: number): void {
  db.delete(workouts).where(and(eq(workouts.eventId, movedId(String(workoutId))), eq(workouts.status, "planned"))).run();
}

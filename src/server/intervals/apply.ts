import { and, eq, gte, inArray, lte, or } from "drizzle-orm";
import type { MergedWorkout } from "@/domain/intervals";
import { addDays, type IsoDate } from "@/domain/time";
import type { Db } from "../db/client";
import { workoutOverrides, workouts } from "../db/schema";

/** Fenêtre de synchro : J-8 (VFC 7 j + veille) → J+14 (menu de la semaine suivante). */
export function syncWindow(today: IsoDate): { oldest: IsoDate; newest: IsoDate } {
  return { oldest: addDays(today, -8), newest: addDays(today, 14) };
}

/**
 * Applique le résultat dédupliqué dans `workouts` (transaction).
 * - Une ligne existante est retrouvée par event_id puis activity_id → son id (et donc les choix
 *   locaux : zap, moment) est conservé quand une activité vient compléter une séance planifiée.
 * - Les lignes de la fenêtre absentes d'intervals.icu (event supprimé/déplacé) sont supprimées.
 */
export function applyWorkouts(db: Db, merged: readonly MergedWorkout[], window: { oldest: IsoDate; newest: IsoDate }, syncedAt: string) {
  db.transaction((tx) => {
    const eventIds = merged.map((m) => m.eventId).filter((x): x is string => x !== null);
    const activityIds = merged.map((m) => m.activityId).filter((x): x is string => x !== null);
    const existing = tx
      .select()
      .from(workouts)
      .where(
        or(
          and(gte(workouts.date, window.oldest), lte(workouts.date, window.newest)),
          eventIds.length ? inArray(workouts.eventId, eventIds) : undefined,
          activityIds.length ? inArray(workouts.activityId, activityIds) : undefined,
        ),
      )
      .all();
    const byEvent = new Map(existing.filter((r) => r.eventId).map((r) => [r.eventId as string, r]));
    const byActivity = new Map(existing.filter((r) => r.activityId).map((r) => [r.activityId as string, r]));

    const claimed = new Map<number, MergedWorkout>();
    const inserts: MergedWorkout[] = [];
    for (const m of merged) {
      const candidates = [m.eventId ? byEvent.get(m.eventId) : undefined, m.activityId ? byActivity.get(m.activityId) : undefined];
      const row = candidates.find((r) => r !== undefined && !claimed.has(r.id));
      if (row) claimed.set(row.id, m);
      else inserts.push(m);
    }

    // Libère d'abord les identifiants externes (évite les collisions d'unicité lors des ré-appariements).
    const claimedIds = [...claimed.keys()];
    if (claimedIds.length) tx.update(workouts).set({ eventId: null, activityId: null }).where(inArray(workouts.id, claimedIds)).run();
    const stale = existing.filter((r) => !claimed.has(r.id)).map((r) => r.id);
    if (stale.length) tx.delete(workouts).where(inArray(workouts.id, stale)).run();

    const values = (m: MergedWorkout) => ({
      eventId: m.eventId,
      activityId: m.activityId,
      date: m.date,
      startTime: m.startTime,
      title: m.title,
      description: m.description,
      discipline: m.discipline,
      durationMin: m.durationMin,
      elapsedMin: m.elapsedMin,
      isRace: m.isRace,
      raceCategory: m.raceCategory,
      tssPlanned: m.tssPlanned,
      tssActual: m.tssActual,
      kcalActive: m.kcalActive,
      commuteFlag: m.commuteFlag,
      status: m.status,
      syncedAt,
      updatedAt: syncedAt,
    });
    const before = new Map(existing.map((r) => [r.id, r]));
    for (const [id, m] of claimed) {
      tx.update(workouts).set(values(m)).where(eq(workouts.id, id)).run();
      const old = before.get(id)!;
      // Séance déplacée à un autre jour dans intervals.icu : ni le zap ni la version facile ne la suivent.
      if (old.date !== m.date) tx.update(workoutOverrides).set({ skippedAt: null, easy: null, startTime: null }).where(eq(workoutOverrides.workoutId, id)).run();
      // Nouvelle heure dans intervals.icu : elle remplace celle donnée par « Un imprévu ? ».
      else if (old.startTime !== m.startTime) tx.update(workoutOverrides).set({ startTime: null }).where(eq(workoutOverrides.workoutId, id)).run();
    }
    for (const m of inserts) tx.insert(workouts).values(values(m)).run();
  });
}

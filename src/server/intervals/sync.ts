import { and, eq, gte, inArray, lte, or } from "drizzle-orm";
import { dedupe, type MergedWorkout } from "@/domain/intervals";
import { addDays, type IsoDate } from "@/domain/time";
import type { Db } from "../db/client";
import { wellness, workoutOverrides, workouts } from "../db/schema";
import { getSetting, setSetting, type SyncStatus } from "../db/settings";
import type { IntervalsClient, WellnessRow } from "./client";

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
    const previousDate = new Map(existing.map((r) => [r.id, r.date]));
    for (const [id, m] of claimed) {
      tx.update(workouts).set(values(m)).where(eq(workouts.id, id)).run();
      // Séance déplacée à un autre jour dans intervals.icu : le zap ne la suit pas.
      if (previousDate.get(id) !== m.date)
        tx.update(workoutOverrides).set({ skippedAt: null }).where(eq(workoutOverrides.workoutId, id)).run();
    }
    for (const m of inserts) tx.insert(workouts).values(values(m)).run();
  });
}

export function applyWellness(db: Db, rows: readonly WellnessRow[], syncedAt: string) {
  db.transaction((tx) => {
    for (const r of rows) {
      const v = {
        hrv: r.hrv,
        restingHr: r.restingHr,
        sleepSecs: r.sleepSecs === null || r.sleepSecs === undefined ? null : Math.round(r.sleepSecs),
        sleepScore: r.sleepScore ?? null,
        menstrualPhase: r.menstrualPhase ?? null,
        menstrualPhasePredicted: r.menstrualPhasePredicted ?? null,
        syncedAt,
      };
      tx.insert(wellness)
        .values({ date: r.date, ...v })
        .onConflictDoUpdate({ target: wellness.date, set: v })
        .run();
    }
  });
}

const g = globalThis as unknown as { __fuelmeSyncRunning?: boolean };

/** Synchro complète (events + activities + wellness). Ne lève jamais : l'état est enregistré dans `settings`. */
export async function runSync(db: Db, client: IntervalsClient, today: IsoDate, now = new Date()): Promise<SyncStatus> {
  if (g.__fuelmeSyncRunning) return getSetting(db, "intervals_sync_status");
  g.__fuelmeSyncRunning = true;
  const at = now.toISOString();
  let status: SyncStatus;
  try {
    const window = syncWindow(today);
    const [ev, ac, wl] = await Promise.all([
      // Events dès la veille de la fenêtre : une activité passée minuit garde son event apparié.
      client.events(addDays(window.oldest, -1), window.newest),
      client.activities(window.oldest, today),
      client.wellness(window.oldest, today),
    ]);
    const merged = dedupe(ev.events, ac.activities);
    applyWorkouts(db, merged, window, at);
    applyWellness(db, wl, at);
    const skipped = ev.skipped + ac.skipped;
    status = {
      at,
      ok: true,
      message: `${merged.length} séance(s) synchronisée(s)${skipped ? `, ${skipped} élément(s) ignoré(s)` : ""}`,
      counts: { workouts: merged.length, wellness: wl.length, skipped },
    };
  } catch (e) {
    status = { at, ok: false, message: (e as Error).message };
    console.error("[fuelme] synchro intervals.icu :", (e as Error).message);
  } finally {
    g.__fuelmeSyncRunning = false;
  }
  setSetting(db, "intervals_sync_status", status);
  return status;
}

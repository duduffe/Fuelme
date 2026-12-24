import { dedupe } from "@/domain/intervals";
import { addDays, type IsoDate, type LocalNow } from "@/domain/time";
import type { Db } from "../db/client";
import { wellness } from "../db/schema";
import { getSetting, setSetting, type SyncStatus } from "../db/settings";
import { localEvents, refreshUsual } from "../usual";
import { applyWorkouts, syncWindow } from "./apply";
import type { IntervalsClient, WellnessRow } from "./client";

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
export async function runSync(db: Db, client: IntervalsClient, local: LocalNow, now = new Date()): Promise<SyncStatus> {
  const today = local.date;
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
    // Séances habituelles et muscu replacée : jointes aux séances prévues, une activité les complète comme les autres.
    const merged = dedupe([...ev.events, ...localEvents(db, local, ev.events, ac.activities)], ac.activities);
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
    refreshUsual(db, local, at);
  } finally {
    g.__fuelmeSyncRunning = false;
  }
  setSetting(db, "intervals_sync_status", status);
  return status;
}

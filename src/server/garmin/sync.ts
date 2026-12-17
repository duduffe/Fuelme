import type { IsoDate } from "@/domain/time";
import type { Db } from "../db/client";
import { getSetting, setSetting } from "../db/settings";
import { fetchGarminCycle, type GarminCycleResult } from "./client";

/** Au plus une lecture toutes les 6 h (Garmin ne publie pas de limite : on reste discret). */
export const GARMIN_MIN_INTERVAL_MS = 6 * 3600 * 1000;

/**
 * Lit le cycle dans Garmin Connect et le range dans le réglage `garmin_cycle`. En cas d'échec, le dernier cycle lu
 * est conservé (la prédiction continue) et l'erreur est notée pour l'affichage dans Réglages.
 */
export async function syncGarminCycle(
  db: Db,
  apiKey: string,
  today: IsoDate,
  opts: { force?: boolean; nowMs?: number; fetcher?: (key: string, date: IsoDate) => Promise<GarminCycleResult> } = {},
): Promise<{ ok: boolean; message: string; skipped?: boolean }> {
  const nowMs = opts.nowMs ?? Date.now();
  const before = getSetting(db, "garmin_cycle");
  if (!opts.force && before?.at && nowMs - Date.parse(before.at) < GARMIN_MIN_INTERVAL_MS) return { ok: before.error === null, message: "lecture récente", skipped: true };
  const res = await (opts.fetcher ?? fetchGarminCycle)(apiKey, today);
  const at = new Date(nowMs).toISOString();
  if (!res.ok) {
    setSetting(db, "garmin_cycle", { cycle: before?.cycle ?? null, at, error: res.error });
    return { ok: false, message: res.error };
  }
  setSetting(db, "garmin_cycle", { cycle: res.cycle, at, error: null });
  return { ok: true, message: `cycle de ${res.cycle.cycleLengthDays} jours, règles du ${res.cycle.startDate}` };
}

/** Clé retirée : on oublie le cycle lu. */
export function clearGarminCycle(db: Db): void {
  if (getSetting(db, "garmin_cycle")) setSetting(db, "garmin_cycle", null);
}

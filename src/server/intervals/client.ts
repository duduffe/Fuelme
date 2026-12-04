import { z } from "zod";
import { mapIntervalsType, type SyncActivity, type SyncEvent } from "@/domain/intervals";
import type { HHMM, IsoDate } from "@/domain/time";

export const INTERVALS_BASE_URL = "https://intervals.icu/api/v1";

export class IntervalsError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "IntervalsError";
  }
}

const num = z.number().finite().nullable().optional().catch(null);
const str = z.string().nullable().optional().catch(null);

/** Schémas tolérants : on ne lit que les champs utiles, les inconnus sont ignorés. */
const RawEvent = z.object({
  id: z.union([z.number(), z.string()]).transform(String),
  start_date_local: z.string(),
  category: str,
  name: str,
  description: str,
  type: str,
  moving_time: num,
  elapsed_time: num,
  icu_training_load: num,
});

const RawActivity = z.object({
  id: z.union([z.number(), z.string()]).transform(String),
  start_date_local: z.string().optional(),
  name: str,
  description: str,
  type: str,
  moving_time: num,
  elapsed_time: num,
  icu_training_load: num,
  calories: num,
  commute: z.boolean().nullable().optional().catch(null),
  paired_event_id: z.union([z.number(), z.string()]).nullable().optional().catch(null),
});

const RawWellness = z.object({
  id: z.string(),
  hrv: num,
  restingHR: num,
  sleepSecs: num,
  sleepScore: num,
  menstrualPhase: str,
  menstrualPhasePredicted: str,
});

export interface WellnessRow {
  date: IsoDate;
  hrv: number | null;
  restingHr: number | null;
  sleepSecs?: number | null;
  sleepScore?: number | null;
  menstrualPhase?: string | null;
  menstrualPhasePredicted?: string | null;
}

const LOCAL_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/;

export function splitLocal(s: string): { date: IsoDate; time: HHMM } | null {
  const m = LOCAL_RE.exec(s);
  return m ? { date: m[1] as IsoDate, time: `${m[2]}:${m[3]}` } : null;
}

const minutes = (sec: number | null | undefined) => (sec && sec > 0 ? Math.round(sec / 60) : 0);
const positive = (n: number | null | undefined) => (n && n > 0 ? n : null);

const KEPT_CATEGORIES = new Set(["WORKOUT", "RACE_A", "RACE_B", "RACE_C"]);

export function toSyncEvent(raw: z.output<typeof RawEvent>): SyncEvent | null {
  if (raw.category && !KEPT_CATEGORIES.has(raw.category)) return null;
  const local = splitLocal(raw.start_date_local);
  if (!local) return null;
  const title = raw.name?.trim() || raw.type || "Séance";
  return {
    id: raw.id,
    date: local.date,
    // 00:00 = event sans heure dans intervals.icu
    startTime: local.time === "00:00" ? null : local.time,
    title,
    description: raw.description ?? null,
    discipline: mapIntervalsType(raw.type, title),
    durationMin: minutes(positive(raw.moving_time) ?? raw.elapsed_time),
    load: raw.icu_training_load ?? null,
    isRace: raw.category?.startsWith("RACE_") ?? false,
    raceCategory: raw.category === "RACE_A" ? "A" : raw.category === "RACE_B" ? "B" : raw.category === "RACE_C" ? "C" : null,
  };
}

export function toSyncActivity(raw: z.output<typeof RawActivity>): SyncActivity | null {
  // Activités Strava : intervals.icu ne les expose pas via l'API (champs vides) → ignorées.
  const local = raw.start_date_local ? splitLocal(raw.start_date_local) : null;
  if (!local || !raw.type) return null;
  const title = raw.name?.trim() || raw.type;
  return {
    id: raw.id,
    date: local.date,
    startTime: local.time,
    title,
    description: raw.description ?? null,
    discipline: mapIntervalsType(raw.type, title),
    durationMin: minutes(positive(raw.moving_time) ?? raw.elapsed_time),
    elapsedMin: raw.elapsed_time && raw.elapsed_time > 0 ? minutes(raw.elapsed_time) : null,
    load: raw.icu_training_load ?? null,
    kcal: raw.calories ?? null,
    commute: raw.commute ?? false,
    pairedEventId: raw.paired_event_id === null || raw.paired_event_id === undefined ? null : String(raw.paired_event_id),
  };
}

export interface IntervalsClientConfig {
  apiKey: string;
  athleteId: string;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
}

export function createIntervalsClient(cfg: IntervalsClientConfig) {
  const doFetch = cfg.fetchImpl ?? fetch;
  const base = cfg.baseUrl ?? INTERVALS_BASE_URL;
  const auth = `Basic ${Buffer.from(`API_KEY:${cfg.apiKey}`).toString("base64")}`;

  async function get<T>(path: string, item: z.ZodType<T>): Promise<{ items: T[]; skipped: number }> {
    const url = `${base}/athlete/${encodeURIComponent(cfg.athleteId)}${path}`;
    let res: Response;
    try {
      res = await doFetch(url, {
        headers: { Authorization: auth, Accept: "application/json" },
        signal: AbortSignal.timeout(cfg.timeoutMs ?? 15_000),
        cache: "no-store",
      });
    } catch (e) {
      throw new IntervalsError(`intervals.icu injoignable : ${(e as Error).message}`);
    }
    if (res.status === 401 || res.status === 403)
      throw new IntervalsError("intervals.icu : clé API ou identifiant athlète refusé", res.status);
    if (!res.ok) throw new IntervalsError(`intervals.icu : HTTP ${res.status}`, res.status);
    const body: unknown = await res.json();
    if (!Array.isArray(body)) throw new IntervalsError("intervals.icu : réponse inattendue");
    const items: T[] = [];
    let skipped = 0;
    for (const raw of body) {
      const parsed = item.safeParse(raw);
      if (parsed.success) items.push(parsed.data);
      else skipped += 1;
    }
    return { items, skipped };
  }

  const range = (oldest: IsoDate, newest: IsoDate) => `oldest=${oldest}&newest=${newest}`;

  return {
    async events(oldest: IsoDate, newest: IsoDate) {
      const { items, skipped } = await get(`/events?${range(oldest, newest)}`, RawEvent);
      const events = items.map(toSyncEvent).filter((e): e is SyncEvent => e !== null);
      return { events, skipped: skipped + items.length - events.length };
    },
    async activities(oldest: IsoDate, newest: IsoDate) {
      const { items, skipped } = await get(`/activities?${range(oldest, newest)}`, RawActivity);
      const activities = items.map(toSyncActivity).filter((a): a is SyncActivity => a !== null);
      return { activities, skipped: skipped + items.length - activities.length };
    },
    async wellness(oldest: IsoDate, newest: IsoDate): Promise<WellnessRow[]> {
      const { items } = await get(`/wellness?${range(oldest, newest)}`, RawWellness);
      return items
        .filter((w) => /^\d{4}-\d{2}-\d{2}$/.test(w.id))
        .map((w) => ({
          date: w.id,
          hrv: w.hrv ?? null,
          restingHr: w.restingHR ?? null,
          sleepSecs: w.sleepSecs ?? null,
          sleepScore: w.sleepScore ?? null,
          menstrualPhase: w.menstrualPhase?.slice(0, 40) ?? null,
          menstrualPhasePredicted: w.menstrualPhasePredicted?.slice(0, 40) ?? null,
        }));
    },
  };
}

export type IntervalsClient = ReturnType<typeof createIntervalsClient>;

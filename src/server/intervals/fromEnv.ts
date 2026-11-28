import type { Env } from "../env";
import { createIntervalsClient, type IntervalsClient } from "./client";

/** Client intervals.icu si INTERVALS_API_KEY et INTERVALS_ATHLETE_ID sont renseignés, sinon `null`. */
export function intervalsClientFromEnv(env: Env): IntervalsClient | null {
  if (!env.INTERVALS_API_KEY || !env.INTERVALS_ATHLETE_ID) return null;
  return createIntervalsClient({
    apiKey: env.INTERVALS_API_KEY,
    athleteId: env.INTERVALS_ATHLETE_ID,
    ...(env.INTERVALS_BASE_URL ? { baseUrl: env.INTERVALS_BASE_URL } : {}),
  });
}

import { parseGarminCycle, type CycleInfo } from "@/domain/cycle";
import type { IsoDate } from "@/domain/time";

/**
 * Garmin Connect, clé personnelle (« Personal API », octobre 2026) : lecture seule du cycle.
 * La clé s'échange contre un jeton de 24 h (`Authorization: ApiKey …`), puis `GET menstrualcycle/dayview/{date}`.
 * Chemins repris du client officiel `garmin/connect-personal-api-python`. La clé et le jeton ne sont jamais journalisés.
 */
export const GARMIN_BASE_URL = "https://personal.connectapi.garmin.com";
const TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token";
const TIMEOUT_MS = 20_000;

export type GarminCycleResult = { ok: true; cycle: CycleInfo } | { ok: false; error: string };

const httpError = (step: string, status: number) =>
  status === 401 || status === 403 ? `clé Garmin refusée ou expirée (${step}, ${status})` : status === 429 ? "trop de requêtes Garmin, nouvel essai plus tard" : `Garmin a répondu ${status} (${step})`;

export async function fetchGarminCycle(apiKey: string, date: IsoDate, fetchImpl: typeof fetch = fetch, baseUrl: string = GARMIN_BASE_URL): Promise<GarminCycleResult> {
  try {
    const t = await fetchImpl(`${baseUrl}${TOKEN_PATH}`, { method: "POST", headers: { Accept: "*/*", Authorization: `ApiKey ${apiKey}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!t.ok) return { ok: false, error: httpError("jeton", t.status) };
    const token = (await t.text()).trim();
    if (!token || /\s/.test(token)) return { ok: false, error: "jeton Garmin illisible" };
    const r = await fetchImpl(`${baseUrl}/periodichealth-service/menstrualcycle/dayview/${date}?todayDate=${date}`, {
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (r.status === 204 || r.status === 404) return { ok: false, error: "aucun suivi du cycle dans Garmin Connect" };
    if (!r.ok) return { ok: false, error: httpError("cycle", r.status) };
    const cycle = parseGarminCycle(await r.json().catch(() => null));
    return cycle ? { ok: true, cycle } : { ok: false, error: "réponse Garmin sans date de début ni longueur de cycle" };
  } catch {
    return { ok: false, error: "Garmin injoignable" };
  }
}

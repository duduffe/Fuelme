/**
 * Withings (API publique, OAuth2) : lecture seule des pesées. Autorisation donnée une fois par l'Athlète ; le jeton
 * de rafraîchissement (1 an, renouvelé à chaque usage) est chiffré en base. Jetons et secret jamais journalisés.
 * Référence : https://developer.withings.com (authorize2, v2/oauth2 requesttoken, measure getmeas).
 */
export const WITHINGS_AUTHORIZE_URL = "https://account.withings.com/oauth2_user/authorize2";
export const WITHINGS_API_URL = "https://wbsapi.withings.net";
export const WITHINGS_SCOPE = "user.metrics";
const TIMEOUT_MS = 20_000;
/** Types de mesure Withings : poids et composition corporelle (balance à impédance). */
const WEIGHT_TYPE = 1;
const TYPES = { leanMassKg: 5, fatPct: 6, fatMassKg: 8, muscleKg: 76, waterKg: 77, boneKg: 88 } as const;
export type CompositionKey = keyof typeof TYPES;
const BOUNDS: Record<CompositionKey, readonly [number, number]> = { leanMassKg: [20, 150], fatPct: [3, 70], fatMassKg: [1, 150], muscleKg: [10, 120], waterKg: [10, 120], boneKg: [0.5, 10] };

export interface WithingsApp {
  clientId: string;
  clientSecret: string;
}
export interface WithingsTokens {
  accessToken: string;
  refreshToken: string;
  /** Durée de vie du jeton d'accès (secondes, 3 h en général). */
  expiresIn: number;
}
export type WithingsResult<T> = { ok: true; value: T } | { ok: false; error: string; /** Autorisation à redonner. */ reauthorize?: boolean };

/** Adresse où l'Athlète autorise la lecture de ses mesures. */
export function withingsAuthorizeUrl(clientId: string, redirectUri: string, state: string): string {
  const q = new URLSearchParams({ response_type: "code", client_id: clientId, scope: WITHINGS_SCOPE, redirect_uri: redirectUri, state });
  return `${WITHINGS_AUTHORIZE_URL}?${q}`;
}

const STATUS_TEXT: Record<number, string> = {
  100: "aucune donnée",
  293: "adresse de retour différente de celle déclarée chez Withings",
  304: "code d'autorisation expiré (30 s) : recommencer",
  342: "identifiant ou secret de l'application Withings incorrect",
  343: "autorisation Withings expirée ou retirée",
  601: "trop de requêtes Withings, nouvel essai plus tard",
};
const REAUTH = new Set([342, 343, 401]);

async function call(path: string, params: Record<string, string>, bearer: string | null, fetchImpl: typeof fetch): Promise<WithingsResult<Record<string, unknown>>> {
  try {
    const res = await fetchImpl(`${WITHINGS_API_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return { ok: false, error: `Withings a répondu ${res.status}` };
    const json = (await res.json().catch(() => null)) as { status?: unknown; body?: unknown } | null;
    const status = typeof json?.status === "number" ? json.status : -1;
    if (status !== 0) return { ok: false, error: STATUS_TEXT[status] ?? `erreur Withings ${status}`, ...(REAUTH.has(status) ? { reauthorize: true } : {}) };
    return { ok: true, value: json?.body && typeof json.body === "object" ? (json.body as Record<string, unknown>) : {} };
  } catch {
    return { ok: false, error: "Withings injoignable" };
  }
}

function tokens(body: Record<string, unknown>): WithingsResult<WithingsTokens> {
  const { access_token: a, refresh_token: r, expires_in: e } = body;
  if (typeof a !== "string" || typeof r !== "string" || !a || !r) return { ok: false, error: "réponse Withings sans jeton" };
  return { ok: true, value: { accessToken: a, refreshToken: r, expiresIn: typeof e === "number" && e > 0 ? e : 10_800 } };
}

/** Échange le code d'autorisation (valable 30 s) contre les jetons. */
export async function withingsExchangeCode(app: WithingsApp, code: string, redirectUri: string, fetchImpl: typeof fetch = fetch): Promise<WithingsResult<WithingsTokens>> {
  const r = await call("/v2/oauth2", { action: "requesttoken", grant_type: "authorization_code", client_id: app.clientId, client_secret: app.clientSecret, code, redirect_uri: redirectUri }, null, fetchImpl);
  return r.ok ? tokens(r.value) : r;
}

/** Nouveau jeton d'accès ; le jeton de rafraîchissement change à chaque appel et doit être réenregistré. */
export async function withingsRefresh(app: WithingsApp, refreshToken: string, fetchImpl: typeof fetch = fetch): Promise<WithingsResult<WithingsTokens>> {
  const r = await call("/v2/oauth2", { action: "requesttoken", grant_type: "refresh_token", client_id: app.clientId, client_secret: app.clientSecret, refresh_token: refreshToken }, null, fetchImpl);
  return r.ok ? tokens(r.value) : r;
}

export interface WithingsWeighIn {
  /** Instant de la pesée (secondes Unix). */
  at: number;
  weightKg: number;
  /** Composition corporelle de la même pesée, quand la balance la mesure. */
  composition: Partial<Record<CompositionKey, number>>;
}

/** Pesées réelles (pas les objectifs) entre deux instants, par ordre chronologique. */
export async function withingsWeights(accessToken: string, fromSec: number, toSec: number, fetchImpl: typeof fetch = fetch): Promise<WithingsResult<WithingsWeighIn[]>> {
  const out: WithingsWeighIn[] = [];
  let offset: number | null = null;
  for (let page = 0; page < 10; page++) {
    const r = await call(
      "/measure",
      { action: "getmeas", meastypes: [WEIGHT_TYPE, ...Object.values(TYPES)].join(","), category: "1", startdate: String(fromSec), enddate: String(toSec), ...(offset !== null ? { offset: String(offset) } : {}) },
      accessToken,
      fetchImpl,
    );
    if (!r.ok) return r;
    const groups = Array.isArray(r.value.measuregrps) ? (r.value.measuregrps as Record<string, unknown>[]) : [];
    for (const g of groups) {
      if (typeof g?.date !== "number" || (typeof g.category === "number" && g.category !== 1) || !Array.isArray(g.measures)) continue;
      const value = (type: number): number | null => {
        const m = (g.measures as Record<string, unknown>[]).find((x) => x?.type === type && typeof x.value === "number" && typeof x.unit === "number");
        return m ? Math.round((m.value as number) * 10 ** (m.unit as number) * 100) / 100 : null;
      };
      const kg = value(WEIGHT_TYPE);
      if (kg === null || kg < 30 || kg > 200) continue;
      const composition: WithingsWeighIn["composition"] = {};
      for (const k of Object.keys(TYPES) as CompositionKey[]) {
        const v = value(TYPES[k]);
        if (v !== null && v >= BOUNDS[k][0] && v <= BOUNDS[k][1]) composition[k] = v;
      }
      out.push({ at: g.date, weightKg: kg, composition });
    }
    if (r.value.more !== 1 && r.value.more !== true) break;
    offset = typeof r.value.offset === "number" ? r.value.offset : null;
    if (offset === null) break;
  }
  return { ok: true, value: out.sort((a, b) => a.at - b.at) };
}

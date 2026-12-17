import { withBase } from "@/basePath";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const WITHINGS_STATE_COOKIE = "fuelme_withings_state";
/** Chemin de retour, préfixé quand l'appli est hébergée sous un sous-chemin (`FUELME_BASE_PATH`). */
export const WITHINGS_CALLBACK_PATH = withBase("/api/withings/callback");
/** Page Réglages → Connexions, où revient l'Athlète après l'autorisation. */
export const settingsUrl = (origin: string, query: string) => `${origin}${withBase("/reglages")}?${query}#connexions`;
/** L'autorisation doit aboutir dans les 10 minutes. */
export const WITHINGS_STATE_MAX_AGE_S = 600;

/**
 * Adresse publique de l'appli vue par le navigateur (derrière le tunnel Cloudflare : en-têtes transmis).
 * Sert seulement à construire l'adresse de retour, que Withings compare à celle déclarée dans l'application.
 */
export function publicOrigin(h: { get(name: string): string | null }, fallback: string): string {
  const host = (h.get("x-forwarded-host") ?? h.get("host") ?? "").split(",")[0]!.trim();
  if (!/^[A-Za-z0-9.-]+(:\d{1,5})?$/.test(host)) return fallback;
  const proto = (h.get("x-forwarded-proto") ?? "").split(",")[0]!.trim();
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  return `${proto === "http" && local ? "http" : local && proto !== "https" ? "http" : "https"}://${host}`;
}

export const withingsRedirectUri = (origin: string) => `${origin}${WITHINGS_CALLBACK_PATH}`;

/** État anti-CSRF : aléa signé avec la clé secrète de l'appli, comparé au retour de Withings. */
export function newWithingsState(secret: string): string {
  const nonce = randomBytes(16).toString("hex");
  return `${nonce}.${createHmac("sha256", secret).update(`withings:${nonce}`).digest("hex")}`;
}

export function withingsStateValid(state: string | null | undefined, cookie: string | null | undefined, secret: string): boolean {
  if (!state || !cookie || state.length !== cookie.length || state.length > 200) return false;
  if (!timingSafeEqual(Buffer.from(state), Buffer.from(cookie))) return false;
  const [nonce, mac] = state.split(".");
  if (!nonce || !mac) return false;
  const expected = createHmac("sha256", secret).update(`withings:${nonce}`).digest("hex");
  return mac.length === expected.length && timingSafeEqual(Buffer.from(mac), Buffer.from(expected));
}

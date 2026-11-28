import { createHash, timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTVerifyGetKey } from "jose";

export const ROLES = ["athlete", "conjoint"] as const;
export type Role = (typeof ROLES)[number];
export const isRole = (v: unknown): v is Role => v === "athlete" || v === "conjoint";

export const SESSION_COOKIE = "fuelme_session";
export const VIEW_COOKIE = "fuelme_view";
export const SESSION_TTL_S = 60 * 60 * 24 * 30;

// --- Cookie de session signé (HS256) ---------------------------------------------------

const key = (secret: string) => new TextEncoder().encode(secret);

/**
 * Version de session dérivée du PIN du rôle : changer un PIN invalide immédiatement
 * toutes les sessions existantes de ce rôle (révocation sans table de sessions).
 */
export function sessionVersion(secret: string, pin: string | undefined): string {
  return createHash("sha256").update(`${secret}:${pin ?? ""}`).digest("hex").slice(0, 16);
}

export async function signSession(
  role: Role,
  secret: string,
  version: string,
  nowS = Math.floor(Date.now() / 1000),
): Promise<string> {
  return new SignJWT({ role, v: version })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("fuelme")
    .setIssuedAt(nowS)
    .setExpirationTime(nowS + SESSION_TTL_S)
    .sign(key(secret));
}

export async function verifySession(
  token: string | undefined,
  secret: string,
  versionFor: (role: Role) => string,
  now?: Date,
): Promise<Role | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(secret), {
      issuer: "fuelme",
      algorithms: ["HS256"],
      ...(now ? { currentDate: now } : {}),
    });
    if (!isRole(payload.role)) return null;
    return payload.v === versionFor(payload.role) ? payload.role : null;
  } catch {
    return null;
  }
}

// --- PIN ---------------------------------------------------------------------------------

const digest = (s: string) => createHash("sha256").update(s).digest();

/** Comparaison à temps constant ; le PIN saisi détermine le rôle. */
export function roleForPin(pin: string, pins: { athlete?: string; conjoint?: string }): Role | null {
  const input = digest(pin.trim());
  let found: Role | null = null;
  for (const role of ROLES) {
    const expected = pins[role];
    if (expected && timingSafeEqual(input, digest(expected))) found = role;
  }
  return found;
}

/**
 * Limite les essais de PIN : `max` échecs par fenêtre glissante, par clé.
 * Utilisé deux fois : par IP (5 / 15 min) et globalement (20 / 15 min, clé unique) pour
 * contrer la rotation d'adresses. Les compteurs ne sont jamais remis à zéro par un succès.
 */
export class LoginRateLimiter {
  private failures = new Map<string, number[]>();
  constructor(
    private readonly max = 5,
    private readonly windowMs = 15 * 60_000,
    private readonly now: () => number = Date.now,
    private readonly maxKeys = 10_000,
  ) {}

  private recent(k: string): number[] {
    const cutoff = this.now() - this.windowMs;
    const list = (this.failures.get(k) ?? []).filter((t) => t > cutoff);
    if (list.length) this.failures.set(k, list);
    else this.failures.delete(k);
    return list;
  }
  isBlocked(k: string): boolean {
    return this.recent(k).length >= this.max;
  }
  recordFailure(k: string): void {
    const list = [...this.recent(k), this.now()];
    this.failures.delete(k);
    this.failures.set(k, list);
    // Mémoire bornée : on évince les clés les plus anciennes.
    while (this.failures.size > this.maxKeys) {
      const oldest = this.failures.keys().next().value;
      if (oldest === undefined) break;
      this.failures.delete(oldest);
    }
  }
  get size(): number {
    return this.failures.size;
  }
}

// --- Cloudflare Access -------------------------------------------------------------------

export function roleForEmail(email: string | undefined, lists: { athlete: string[]; conjoint: string[] }): Role | null {
  if (!email) return null;
  const e = email.trim().toLowerCase();
  if (lists.athlete.includes(e)) return "athlete";
  if (lists.conjoint.includes(e)) return "conjoint";
  return null;
}

const jwksCache = new Map<string, JWTVerifyGetKey>();

/**
 * Vérifie le JWT `Cf-Access-Jwt-Assertion` (signature JWKS de l'équipe, audience AUD, émetteur).
 * L'en-tête e-mail seul n'est jamais pris en compte : il serait usurpable.
 */
export async function verifyCfAccessJwt(
  token: string | undefined,
  cfg: { teamDomain: string; aud: string },
  getKey?: JWTVerifyGetKey,
): Promise<string | null> {
  if (!token) return null;
  const issuer = `https://${cfg.teamDomain.replace(/^https?:\/\//, "").replace(/\/$/, "")}`;
  let jwks = getKey ?? jwksCache.get(issuer);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
    jwksCache.set(issuer, jwks);
  }
  try {
    const { payload } = await jwtVerify(token, jwks, { issuer, audience: cfg.aud, algorithms: ["RS256"] });
    return typeof payload.email === "string" ? payload.email : null;
  } catch {
    return null;
  }
}

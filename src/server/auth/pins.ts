import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { authPins } from "../db/schema";
import type { Env } from "../env";
import { ROLES, roleForPin, sessionVersion, type Role } from "./core";

/**
 * PIN d'accès choisis sur le site (page d'installation, puis Réglages → Sécurité).
 * Stockés hachés (scrypt, sel par PIN, clé secrète de l'installation en poivre), jamais en clair.
 * Repli : `ATHLETE_PIN` / `CONJOINT_PIN` de l'environnement pour une installation existante.
 */
export const PIN_RE = /^\d{6,12}$/;

const pepper = (secret: string) => createHash("sha256").update(`fuelme-pin-v1:${secret}`).digest();

export function hashPin(pin: string, secret: string, salt: Buffer = randomBytes(16)): string {
  const hash = scryptSync(pin, Buffer.concat([salt, pepper(secret)]), 32);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export function verifyPinHash(pin: string, stored: string, secret: string): boolean {
  const [scheme, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  const actual = scryptSync(pin, Buffer.concat([Buffer.from(salt, "base64"), pepper(secret)]), 32);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function storedHashes(db: Db): Partial<Record<Role, string>> {
  return Object.fromEntries(db.select().from(authPins).all().map((r) => [r.role, r.hash]));
}

/** D'où vient le PIN d'un rôle : choisi sur le site, variable d'environnement, ou aucun. */
export function pinSources(db: Db, env: Env): Record<Role, "site" | "env" | "aucun"> {
  const h = storedHashes(db);
  const of = (role: Role) => (h[role] ? "site" : (role === "athlete" ? env.ATHLETE_PIN : env.CONJOINT_PIN) ? "env" : "aucun");
  return { athlete: of("athlete"), conjoint: of("conjoint") };
}

/** Première installation : aucun PIN Athlète (ni sur le site, ni dans l'environnement). */
export function setupNeeded(db: Db, env: Env): boolean {
  return env.AUTH_MODE === "pin" && pinSources(db, env).athlete === "aucun";
}

/** Rôle correspondant au PIN saisi (les deux rôles sont toujours vérifiés). */
export function roleForPinInput(db: Db, env: Env, input: string): Role | null {
  const pin = input.trim();
  const h = storedHashes(db);
  let found: Role | null = null;
  for (const role of ROLES) {
    const stored = h[role];
    const ok = stored
      ? verifyPinHash(pin, stored, env.SESSION_SECRET)
      : roleForPin(pin, role === "athlete" ? { athlete: env.ATHLETE_PIN } : { conjoint: env.CONJOINT_PIN }) === role;
    if (ok) found = role;
  }
  return found;
}

/** Version de session par rôle : changer un PIN déconnecte aussitôt les sessions de ce rôle. */
export function versionForRole(db: Db, env: Env): (role: Role) => string {
  const h = storedHashes(db);
  return (role) => sessionVersion(env.SESSION_SECRET, h[role] ?? (role === "athlete" ? env.ATHLETE_PIN : env.CONJOINT_PIN));
}

export type SetPinsResult = { ok: true } | { ok: false; error: string };

/**
 * Enregistre un ou deux PIN (6 à 12 chiffres, différents l'un de l'autre). Le PIN d'un rôle non
 * modifié est comparé au nouveau PIN de l'autre rôle : deux rôles ne partagent jamais le même PIN.
 */
export function setPins(db: Db, env: Env, pins: Partial<Record<Role, string>>): SetPinsResult {
  const next: Partial<Record<Role, string>> = {};
  for (const role of ROLES) {
    const pin = pins[role]?.trim();
    if (!pin) continue;
    if (!PIN_RE.test(pin)) return { ok: false, error: `PIN ${role === "athlete" ? "Athlète" : "Conjoint"} : 6 à 12 chiffres` };
    next[role] = pin;
  }
  if (next.athlete && next.conjoint && next.athlete === next.conjoint) return { ok: false, error: "Les deux PIN doivent être différents" };
  for (const role of ROLES) {
    const other: Role = role === "athlete" ? "conjoint" : "athlete";
    if (next[role] && !next[other] && roleForPinInput(db, env, next[role]) === other) return { ok: false, error: "Les deux PIN doivent être différents" };
  }
  db.transaction((tx) => {
    for (const role of ROLES) {
      const pin = next[role];
      if (!pin) continue;
      const row = { hash: hashPin(pin, env.SESSION_SECRET), updatedAt: new Date().toISOString() };
      tx.insert(authPins).values({ role, ...row }).onConflictDoUpdate({ target: authPins.role, set: row }).run();
    }
  });
  return { ok: true };
}

/** Retire le PIN d'un rôle choisi sur le site (ex. Conjoint) : ce profil ne peut plus se connecter. */
export function clearPin(db: Db, role: Role): void {
  db.delete(authPins).where(eq(authPins.role, role)).run();
}

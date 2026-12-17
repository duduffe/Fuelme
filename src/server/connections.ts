import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Db } from "./db/client";
import { connections } from "./db/schema";
import { getSetting } from "./db/settings";
import { getEnv, type Env } from "./env";

/**
 * Connexions saisissables dans Réglages (à la place de `.env`). La valeur de l'interface l'emporte sur
 * `.env`. Chiffrées en base (AES-256-GCM, clé dérivée de SESSION_SECRET), jamais réaffichées ni journalisées.
 */
export const CONNECTION_KEYS = [
  "INTERVALS_API_KEY",
  "INTERVALS_ATHLETE_ID",
  "ATHLETE_ICAL_URL",
  "PARTNER_ICAL_URL",
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_ATHLETE_CHAT_ID",
  "TELEGRAM_CONJOINT_CHAT_ID",
  "GARMIN_PERSONAL_API_KEY",
  "WITHINGS_CLIENT_ID",
  "WITHINGS_CLIENT_SECRET",
  "WITHINGS_REFRESH_TOKEN",
  "TODOIST_API_TOKEN",
  "TODOIST_PROJECT_ID",
] as const;
export type ConnectionKey = (typeof CONNECTION_KEYS)[number];

const PRIVATE_HOST_RE = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?$|\[?f[cd][0-9a-f]{2}:)/i;

type Check = (v: string) => { ok: true; value: string } | { ok: false; error: string };
const re =
  (pattern: RegExp, error: string): Check =>
  (v) =>
    pattern.test(v) ? { ok: true, value: v } : { ok: false, error };

const ical: Check = (raw) => {
  const v = raw.replace(/^webcal:\/\//i, "https://");
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    return { ok: false, error: "lien iCal invalide" };
  }
  if (url.protocol !== "https:") return { ok: false, error: "lien iCal : https obligatoire" };
  if (PRIVATE_HOST_RE.test(url.hostname)) return { ok: false, error: "lien iCal : adresse locale refusée" };
  if (v.length > 2000) return { ok: false, error: "lien iCal trop long" };
  return { ok: true, value: v };
};

export const CONNECTION_RULES: Record<ConnectionKey, { label: string; check: Check; hint: (v: string) => string }> = {
  INTERVALS_API_KEY: { label: "Clé API intervals.icu", check: re(/^[A-Za-z0-9_-]{8,200}$/, "clé API intervals.icu invalide"), hint: last4 },
  INTERVALS_ATHLETE_ID: { label: "Identifiant athlète intervals.icu", check: re(/^[A-Za-z0-9]{1,20}$/, "identifiant athlète invalide (ex. i123456)"), hint: last4 },
  ATHLETE_ICAL_URL: { label: "Mon agenda (lien secret iCal)", check: ical, hint: host },
  PARTNER_ICAL_URL: { label: "Agenda du conjoint (lien secret iCal)", check: ical, hint: host },
  TELEGRAM_BOT_TOKEN: { label: "Jeton du bot Telegram", check: re(/^\d{5,}:[A-Za-z0-9_-]{20,}$/, "jeton Telegram invalide (format 123456:ABC… de BotFather)"), hint: last4 },
  TELEGRAM_ATHLETE_CHAT_ID: { label: "chat_id Telegram — Athlète", check: re(/^\d{1,20}$/, "chat_id d'une conversation privée (nombre positif) attendu"), hint: last4 },
  TELEGRAM_CONJOINT_CHAT_ID: { label: "chat_id Telegram — Conjoint", check: re(/^\d{1,20}$/, "chat_id d'une conversation privée (nombre positif) attendu"), hint: last4 },
  GARMIN_PERSONAL_API_KEY: { label: "Clé personnelle Garmin Connect", check: re(/^[\x21-\x7E]{16,2000}$/, "clé Garmin invalide (à copier telle quelle, sans espace)"), hint: last4 },
  WITHINGS_CLIENT_ID: { label: "Withings — Client ID", check: re(/^[A-Za-z0-9]{20,128}$/, "Client ID Withings invalide"), hint: last4 },
  WITHINGS_CLIENT_SECRET: { label: "Withings — Secret", check: re(/^[A-Za-z0-9]{20,128}$/, "secret Withings invalide"), hint: last4 },
  // Écrit par l'autorisation Withings (jamais saisi à la main) et renouvelé à chaque lecture.
  WITHINGS_REFRESH_TOKEN: { label: "Withings — autorisation", check: re(/^[A-Za-z0-9._-]{20,400}$/, "jeton Withings invalide"), hint: () => "····" },
  TODOIST_API_TOKEN: { label: "Jeton d'API Todoist", check: re(/^[A-Za-z0-9]{20,100}$/, "jeton Todoist invalide"), hint: last4 },
  TODOIST_PROJECT_ID: { label: "Identifiant du projet Todoist", check: re(/^[A-Za-z0-9]{1,40}$/, "identifiant de projet Todoist invalide"), hint: last4 },
};

function last4(v: string): string {
  return v.length > 8 ? `····${v.slice(-4)}` : "····";
}
function host(v: string): string {
  try {
    return new URL(v).hostname;
  } catch {
    return "····";
  }
}

// --- Chiffrement -----------------------------------------------------------------------------

const keyCache = new Map<string, Buffer>();
function keyFor(secret: string): Buffer {
  let k = keyCache.get(secret);
  if (!k) {
    k = scryptSync(secret, "fuelme-connections-v1", 32);
    keyCache.set(secret, k);
  }
  return k;
}

/** `iv(12) | tag(16) | chiffré`, en base64 ; le nom de la clé est authentifié (pas d'échange de lignes). */
export function encryptValue(name: string, value: string, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFor(secret), iv, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(name));
  const ct = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString("base64");
}

/** `null` si la valeur est illisible (SESSION_SECRET changé, ligne altérée). */
export function decryptValue(name: string, blob: string, secret: string): string | null {
  try {
    const raw = Buffer.from(blob, "base64");
    if (raw.length < 28) return null; // iv (12) + étiquette complète (16)
    const decipher = createDecipheriv("aes-256-gcm", keyFor(secret), raw.subarray(0, 12), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(name));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

// --- Lecture / écriture ----------------------------------------------------------------------

function stored(db: Db, secret: string): Partial<Record<ConnectionKey, string | null>> {
  const out: Partial<Record<ConnectionKey, string | null>> = {};
  for (const row of db.select().from(connections).all())
    if ((CONNECTION_KEYS as readonly string[]).includes(row.key)) out[row.key as ConnectionKey] = decryptValue(row.key, row.ciphertext, secret);
  return out;
}

/** Configuration effective : `.env`, surchargé par les connexions saisies dans Réglages. */
export function getConfig(db: Db, env: Env = getEnv()): Env {
  const over = stored(db, env.SESSION_SECRET);
  const out = { ...env };
  for (const k of CONNECTION_KEYS) {
    const v = over[k];
    if (v) out[k] = v;
  }
  // Fuseau horaire choisi dans Réglages (prioritaire sur APP_TIMEZONE).
  out.APP_TIMEZONE = getSetting(db, "app_timezone") ?? env.APP_TIMEZONE;
  return out;
}

export interface ConnectionStatus {
  key: ConnectionKey;
  label: string;
  /** D'où vient la valeur utilisée. `illisible` : enregistrée mais indéchiffrable (SESSION_SECRET changé). */
  source: "interface" | "env" | "aucune" | "illisible";
  hint: string | null;
}

/** État de chaque connexion pour l'affichage (jamais la valeur). */
export function connectionStatus(db: Db, env: Env = getEnv()): ConnectionStatus[] {
  const rows = new Map(db.select().from(connections).all().map((r) => [r.key, r]));
  const over = stored(db, env.SESSION_SECRET);
  return CONNECTION_KEYS.map((key) => {
    const { label, hint } = CONNECTION_RULES[key];
    const row = rows.get(key);
    if (row && over[key]) return { key, label, source: "interface", hint: row.hint };
    const fromEnv = env[key];
    if (row && !over[key]) return { key, label, source: fromEnv ? "env" : "illisible", hint: fromEnv ? hint(fromEnv) : null };
    return fromEnv ? { key, label, source: "env", hint: hint(fromEnv) } : { key, label, source: "aucune", hint: null };
  });
}

export type SaveConnectionsResult = { ok: true; changed: ConnectionKey[] } | { ok: false; error: string };

/**
 * Enregistre les connexions : champ vide = inchangé, `clear` = retour à `.env` (ou à rien).
 * Tout est validé avant d'écrire (atomique).
 */
export function saveConnections(
  db: Db,
  input: Partial<Record<ConnectionKey, string>>,
  clear: readonly ConnectionKey[],
  env: Env = getEnv(),
): SaveConnectionsResult {
  const values: [ConnectionKey, string][] = [];
  for (const key of CONNECTION_KEYS) {
    const raw = input[key]?.trim();
    if (!raw || clear.includes(key)) continue;
    const res = CONNECTION_RULES[key].check(raw);
    if (!res.ok) return { ok: false, error: `${CONNECTION_RULES[key].label} : ${res.error}` };
    values.push([key, res.value]);
  }
  const changed: ConnectionKey[] = [];
  db.transaction((tx) => {
    for (const key of clear) {
      if (!tx.select().from(connections).where(eq(connections.key, key)).get()) continue;
      tx.delete(connections).where(eq(connections.key, key)).run();
      changed.push(key);
    }
    for (const [key, value] of values) {
      const row = { ciphertext: encryptValue(key, value, env.SESSION_SECRET), hint: CONNECTION_RULES[key].hint(value), updatedAt: new Date().toISOString() };
      tx.insert(connections).values({ key, ...row }).onConflictDoUpdate({ target: connections.key, set: row }).run();
      changed.push(key);
    }
  });
  return { ok: true, changed };
}

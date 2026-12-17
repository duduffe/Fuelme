import { randomBytes } from "node:crypto";
import { linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

const csv = z
  .string()
  .default("")
  .transform((s) =>
    s
      .split(",")
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean),
  );
const optionalStr = z
  .string()
  .optional()
  .transform((s) => (s && s.trim() !== "" ? s.trim() : undefined));

export const EnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
    APP_TIMEZONE: z.string().default("Europe/Paris"),
    DATABASE_PATH: z.string().default("./data/fuelme.db"),
    MIGRATIONS_DIR: z.string().default("./drizzle"),
    SEED_PATH: z.string().default("./seed_recipes.json"),

    AUTH_MODE: z.enum(["pin", "cloudflare"]).default("pin"),
    /** Facultatif : sinon généré au premier démarrage dans `fuelme.key`, à côté de la base. */
    SESSION_SECRET: z
      .string()
      .optional()
      .transform((s) => (s && s.trim() !== "" ? s.trim() : undefined))
      .refine((s) => s === undefined || s.length >= 32, "SESSION_SECRET : 32 caractères minimum"),
    COOKIE_SECURE: z
      .enum(["true", "false"])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === "true")),
    ATHLETE_PIN: optionalStr,
    CONJOINT_PIN: optionalStr,
    CF_ACCESS_TEAM_DOMAIN: optionalStr,
    CF_ACCESS_AUD: optionalStr,
    CF_ACCESS_ATHLETE_EMAILS: csv,
    CF_ACCESS_CONJOINT_EMAILS: csv,

    // Jalon 2
    INTERVALS_API_KEY: optionalStr,
    INTERVALS_ATHLETE_ID: optionalStr,
    /** Avancé (tests locaux) : URL de l'API, par défaut https://intervals.icu/api/v1. */
    INTERVALS_BASE_URL: z
      .string()
      .url()
      .refine((u) => {
        const { protocol, hostname } = new URL(u);
        return protocol === "https:" || hostname === "localhost" || hostname === "127.0.0.1";
      }, "https obligatoire (la clé API y est envoyée)")
      .optional(),
    /** Lien secret iCal (Google Agenda → Paramètres → « Adresse secrète au format iCal »). */
    PARTNER_ICAL_URL: z
      .string()
      .transform((u) => u.trim().replace(/^webcal:\/\//i, "https://"))
      .refine((u) => u === "" || /^https:\/\//i.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)[:/]/i.test(u), "https obligatoire")
      .optional()
      .transform((u) => (u ? u : undefined)),
    /** Lien secret iCal de l'Athlète (facultatif) : Bureau / Télétravail détectés automatiquement. */
    ATHLETE_ICAL_URL: z
      .string()
      .transform((u) => u.trim().replace(/^webcal:\/\//i, "https://"))
      .refine((u) => u === "" || /^https:\/\//i.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)[:/]/i.test(u), "https obligatoire")
      .optional()
      .transform((u) => (u ? u : undefined)),
    /** Facultatif : clé personnelle Garmin Connect (lecture du cycle pour le suivi du poids). */
    GARMIN_PERSONAL_API_KEY: optionalStr,
    /** Facultatif : application Withings (developer.withings.com) pour importer le poids. L'autorisation se donne dans Réglages. */
    WITHINGS_CLIENT_ID: optionalStr,
    WITHINGS_CLIENT_SECRET: optionalStr,
    WITHINGS_REFRESH_TOKEN: optionalStr,
    /** Facultatif : export de la liste de courses vers Todoist (bouton visible seulement si renseigné). */
    TODOIST_API_TOKEN: optionalStr,
    TODOIST_PROJECT_ID: optionalStr,
    // Jalon 4
    TELEGRAM_BOT_TOKEN: optionalStr,
    TELEGRAM_ATHLETE_CHAT_ID: optionalStr,
    TELEGRAM_CONJOINT_CHAT_ID: optionalStr,
    /** Avancé (tests locaux) : racine de l'API Bot, par défaut https://api.telegram.org. */
    TELEGRAM_API_ROOT: z
      .string()
      .url()
      .refine((u) => {
        const { protocol, hostname } = new URL(u);
        return protocol === "https:" || hostname === "localhost" || hostname === "127.0.0.1";
      }, "https obligatoire (le token y est envoyé)")
      .optional(),
  })
  .superRefine((e, ctx) => {
    // Conversations privées uniquement (un groupe a un identifiant négatif : tous ses membres seraient autorisés).
    const chatRe = /^\d{1,20}$/;
    for (const k of ["TELEGRAM_ATHLETE_CHAT_ID", "TELEGRAM_CONJOINT_CHAT_ID"] as const)
      if (e[k] && !chatRe.test(e[k])) ctx.addIssue({ code: "custom", path: [k], message: "chat_id d'une conversation privée (nombre positif) attendu" });
    // Jeton sans chat_id Athlète : accepté (le chat_id peut être saisi dans Réglages → Connexions).
    const pinRe = /^\d{6,12}$/;
    if (e.AUTH_MODE === "pin") {
      // PIN facultatifs ici : ils se choisissent sur la page d'installation du site (stockés hachés).
      for (const k of ["ATHLETE_PIN", "CONJOINT_PIN"] as const) {
        if (e[k] && !pinRe.test(e[k])) ctx.addIssue({ code: "custom", path: [k], message: "PIN de 6 à 12 chiffres attendu" });
      }
      if (e.ATHLETE_PIN && e.ATHLETE_PIN === e.CONJOINT_PIN)
        ctx.addIssue({ code: "custom", path: ["CONJOINT_PIN"], message: "Les deux PIN doivent être différents" });
    } else {
      if (!e.CF_ACCESS_TEAM_DOMAIN) ctx.addIssue({ code: "custom", path: ["CF_ACCESS_TEAM_DOMAIN"], message: "requis en mode cloudflare" });
      if (!e.CF_ACCESS_AUD) ctx.addIssue({ code: "custom", path: ["CF_ACCESS_AUD"], message: "requis en mode cloudflare" });
      if (e.CF_ACCESS_ATHLETE_EMAILS.length === 0)
        ctx.addIssue({ code: "custom", path: ["CF_ACCESS_ATHLETE_EMAILS"], message: "au moins un e-mail" });
    }
  });

export type RawEnv = z.output<typeof EnvSchema>;
/** Configuration résolue : la clé secrète est toujours présente (variable d'environnement ou fichier généré). */
export type Env = Omit<RawEnv, "SESSION_SECRET"> & { SESSION_SECRET: string };

/** Fichier de la clé secrète, à côté de la base (volume `/data`) : jamais dans la base elle-même. */
export const secretKeyPath = (databasePath: string) => join(dirname(databasePath), "fuelme.key");

/**
 * Clé secrète de l'installation (signature des sessions, chiffrement des connexions, poivre des PIN) :
 * variable d'environnement si elle existe, sinon fichier `fuelme.key` créé au premier démarrage
 * (48 octets aléatoires, lisible par le seul propriétaire).
 */
export function loadOrCreateSecret(databasePath: string, fromEnv?: string): string {
  if (fromEnv) return fromEnv;
  const file = secretKeyPath(databasePath);
  const read = (): string | null => {
    try {
      return readFileSync(file, "utf8").trim();
    } catch {
      return null;
    }
  };
  const check = (value: string): string => {
    // Jamais de clé courte ou vide (fichier tronqué, disque plein) : on s'arrête plutôt que de signer avec.
    if (value.length < 32) throw new Error(`Clé secrète illisible ou trop courte : ${file}. Restaurer ce fichier depuis une sauvegarde, ou le supprimer pour repartir d'une installation neuve.`);
    return value;
  };
  const existing = read();
  if (existing !== null) return check(existing);
  const secret = randomBytes(48).toString("base64url");
  mkdirSync(dirname(file), { recursive: true });
  // Création atomique : fichier temporaire complet, puis lien vers le nom final (échoue s'il existe déjà).
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, `${secret}\n`, { mode: 0o600 });
  try {
    linkSync(tmp, file);
    createdKeys.add(file);
    return secret;
  } catch {
    return check(read() ?? "");
  } finally {
    rmSync(tmp, { force: true });
  }
}

const createdKeys = new Set<string>();
/** La clé vient-elle d'être générée par ce processus (et non relue) ? Sert à détecter une clé perdue. */
export const secretWasJustCreated = (databasePath: string) => createdKeys.has(secretKeyPath(databasePath));

/** Reprise d'une installation `.env` : la clé fournie est copiée dans `fuelme.key` (si absent). */
export function persistSecret(databasePath: string, secret: string): boolean {
  const file = secretKeyPath(databasePath);
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${secret}\n`, { mode: 0o600, flag: "wx" });
    return true;
  } catch {
    return false;
  }
}

/** Complète une configuration validée avec la clé secrète (tests : clé fournie). */
export function resolveEnv(raw: RawEnv, secret = loadOrCreateSecret(raw.DATABASE_PATH, raw.SESSION_SECRET)): Env {
  return { ...raw, SESSION_SECRET: secret };
}

let cached: Env | undefined;

/** Lecture paresseuse : jamais évaluée au build (`next build` importe les modules de route). */
export function getEnv(): Env {
  if (!cached) {
    const parsed = EnvSchema.safeParse(process.env);
    if (!parsed.success) {
      const details = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
      throw new Error(`Configuration invalide :\n${details}`);
    }
    cached = resolveEnv(parsed.data);
  }
  return cached;
}

/**
 * Cookie « Secure » : forcé par COOKIE_SECURE s'il est défini ; toujours vrai en production (les
 * navigateurs l'acceptent aussi sur http://localhost) ; en développement, selon `X-Forwarded-Proto`.
 */
export function cookieSecure(env: Env, forwardedProto?: string | null): boolean {
  if (env.COOKIE_SECURE !== undefined) return env.COOKIE_SECURE;
  // Production : toujours « Secure » (jamais de cookie de 30 jours en clair, même si une visite arrive en http).
  if (env.NODE_ENV === "production") return true;
  return forwardedProto ? forwardedProto.split(",")[0]!.trim() === "https" : false;
}

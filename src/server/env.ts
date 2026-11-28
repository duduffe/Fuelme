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
    SESSION_SECRET: z.string().min(32, "SESSION_SECRET : 32 caractères minimum"),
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
    if (e.TELEGRAM_BOT_TOKEN && !e.TELEGRAM_ATHLETE_CHAT_ID)
      ctx.addIssue({ code: "custom", path: ["TELEGRAM_ATHLETE_CHAT_ID"], message: "requis quand TELEGRAM_BOT_TOKEN est défini" });
    const pinRe = /^\d{6,12}$/;
    if (e.AUTH_MODE === "pin") {
      for (const k of ["ATHLETE_PIN", "CONJOINT_PIN"] as const) {
        if (!e[k] || !pinRe.test(e[k])) ctx.addIssue({ code: "custom", path: [k], message: "PIN de 6 à 12 chiffres requis" });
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

export type Env = z.output<typeof EnvSchema>;

let cached: Env | undefined;

/** Lecture paresseuse : jamais évaluée au build (`next build` importe les modules de route). */
export function getEnv(): Env {
  if (!cached) {
    const parsed = EnvSchema.safeParse(process.env);
    if (!parsed.success) {
      const details = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
      throw new Error(`Configuration .env invalide :\n${details}`);
    }
    cached = parsed.data;
  }
  return cached;
}

export function cookieSecure(env: Env): boolean {
  return env.COOKIE_SECURE ?? env.NODE_ENV === "production";
}

import { describe, expect, it } from "vitest";
import { EnvSchema } from "./env";

const base = { SESSION_SECRET: "s".repeat(32), ATHLETE_PIN: "123456", CONJOINT_PIN: "567890" };

describe("validation .env", () => {
  it("mode PIN valide avec valeurs par défaut", () => {
    const e = EnvSchema.parse(base);
    expect(e).toMatchObject({ AUTH_MODE: "pin", APP_TIMEZONE: "Europe/Paris", DATABASE_PATH: "./data/fuelme.db" });
  });
  it("refuse un secret trop court, des PIN identiques ou non numériques", () => {
    expect(EnvSchema.safeParse({ ...base, SESSION_SECRET: "court" }).success).toBe(false);
    expect(EnvSchema.safeParse({ ...base, CONJOINT_PIN: "123456" }).success).toBe(false);
    expect(EnvSchema.safeParse({ ...base, ATHLETE_PIN: "abcdef" }).success).toBe(false);
    expect(EnvSchema.safeParse({ ...base, ATHLETE_PIN: "1234" }).success).toBe(false);
  });
  it("mode cloudflare : domaine, AUD et e-mails requis", () => {
    expect(EnvSchema.safeParse({ SESSION_SECRET: base.SESSION_SECRET, AUTH_MODE: "cloudflare" }).success).toBe(false);
    const ok = EnvSchema.parse({
      SESSION_SECRET: base.SESSION_SECRET, AUTH_MODE: "cloudflare", CF_ACCESS_TEAM_DOMAIN: "t.cloudflareaccess.com",
      CF_ACCESS_AUD: "aud", CF_ACCESS_ATHLETE_EMAILS: "A@x.fr, b@x.fr",
    });
    expect(ok.CF_ACCESS_ATHLETE_EMAILS).toEqual(["a@x.fr", "b@x.fr"]);
  });

  it("INTERVALS_BASE_URL : https obligatoire hors localhost", () => {
    expect(EnvSchema.safeParse({ ...base, INTERVALS_BASE_URL: "http://evil.example/api" }).success).toBe(false);
    expect(EnvSchema.safeParse({ ...base, INTERVALS_BASE_URL: "http://127.0.0.1:4010/api/v1" }).success).toBe(true);
    expect(EnvSchema.safeParse({ ...base, INTERVALS_BASE_URL: "https://intervals.icu/api/v1" }).success).toBe(true);
  });

  it("Telegram : chat_id numériques ; jeton seul accepté (chat_id saisi dans Réglages)", () => {
    expect(EnvSchema.safeParse({ ...base, TELEGRAM_BOT_TOKEN: "1:abc", TELEGRAM_ATHLETE_CHAT_ID: "abc" }).success).toBe(false);
    // Jeton seul accepté : le chat_id peut être saisi dans Réglages → Connexions.
    expect(EnvSchema.safeParse({ ...base, TELEGRAM_BOT_TOKEN: "1:abc" }).success).toBe(true);
    expect(EnvSchema.safeParse({ ...base, TELEGRAM_BOT_TOKEN: "1:abc", TELEGRAM_ATHLETE_CHAT_ID: "123456789", TELEGRAM_CONJOINT_CHAT_ID: "987" }).success).toBe(true);
    expect(EnvSchema.safeParse({ ...base, TELEGRAM_BOT_TOKEN: "1:abc", TELEGRAM_ATHLETE_CHAT_ID: "-100987" }).success).toBe(false);
  });
});

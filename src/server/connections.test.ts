import { describe, expect, it } from "vitest";
import { CONNECTION_KEYS, connectionStatus, decryptValue, encryptValue, getConfig, saveConnections } from "./connections";
import { openDb, runMigrations } from "./db/client";
import { connections } from "./db/schema";
import { EnvSchema, resolveEnv } from "./env";
import { restartScheduler } from "./scheduler";

const SECRET = "s".repeat(32);
const env = (over: Record<string, string> = {}) => resolveEnv(EnvSchema.parse({ SESSION_SECRET: SECRET, ATHLETE_PIN: "123456", CONJOINT_PIN: "567890", ...over }));
const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  return h;
};
const TOKEN = "123456789:AAH-abcdefghijklmnopqrstuvwxyz012345";
const ICAL = "https://calendar.google.com/calendar/ical/moi%40gmail.com/private-0123456789abcdef/basic.ics";

describe("chiffrement des connexions", () => {
  it("aller-retour ; illisible avec un autre SESSION_SECRET ou une autre clé (AAD) ; chiffré différent à chaque fois", () => {
    const blob = encryptValue("TODOIST_API_TOKEN", "abc123", SECRET);
    expect(decryptValue("TODOIST_API_TOKEN", blob, SECRET)).toBe("abc123");
    expect(decryptValue("TODOIST_API_TOKEN", blob, "x".repeat(32))).toBeNull();
    expect(decryptValue("TELEGRAM_BOT_TOKEN", blob, SECRET)).toBeNull();
    expect(decryptValue("TODOIST_API_TOKEN", "n'importe quoi", SECRET)).toBeNull();
    expect(encryptValue("TODOIST_API_TOKEN", "abc123", SECRET)).not.toBe(blob);
    expect(blob).not.toContain("abc123");
    // Étiquette GCM tronquée (4 octets) : refusée.
    const raw = Buffer.from(blob, "base64");
    expect(decryptValue("TODOIST_API_TOKEN", Buffer.concat([raw.subarray(0, 12), raw.subarray(12, 16)]).toString("base64"), SECRET)).toBeNull();
  });
});

describe("connexions saisies dans Réglages", () => {
  it("la valeur de l'interface l'emporte sur .env ; « Effacer » rend la main à .env", () => {
    const { db } = fresh();
    const e = env({ TODOIST_API_TOKEN: "envtokenenvtokenenvtoken", TODOIST_PROJECT_ID: "111" });
    expect(getConfig(db, e).TODOIST_API_TOKEN).toBe("envtokenenvtokenenvtoken");
    expect(saveConnections(db, { TODOIST_API_TOKEN: "uitokenuitokenuitokenui99", TELEGRAM_BOT_TOKEN: ` ${TOKEN} ` }, [], e)).toEqual({ ok: true, changed: ["TELEGRAM_BOT_TOKEN", "TODOIST_API_TOKEN"] });
    const cfg = getConfig(db, e);
    expect(cfg).toMatchObject({ TODOIST_API_TOKEN: "uitokenuitokenuitokenui99", TODOIST_PROJECT_ID: "111", TELEGRAM_BOT_TOKEN: TOKEN });
    expect(saveConnections(db, {}, ["TODOIST_API_TOKEN"], e)).toEqual({ ok: true, changed: ["TODOIST_API_TOKEN"] });
    expect(getConfig(db, e).TODOIST_API_TOKEN).toBe("envtokenenvtokenenvtoken");
    expect(saveConnections(db, {}, [], e)).toEqual({ ok: true, changed: [] });
  });

  it("jamais de valeur en clair en base ni dans l'état affiché (aperçu : 4 derniers caractères, hôte pour un lien iCal)", () => {
    const { db, sqlite } = fresh();
    const e = env();
    saveConnections(db, { TELEGRAM_BOT_TOKEN: TOKEN, ATHLETE_ICAL_URL: ICAL, TELEGRAM_ATHLETE_CHAT_ID: "987654321" }, [], e);
    const dump = JSON.stringify(sqlite.prepare("select * from connections").all());
    for (const secret of [TOKEN, "private-0123456789abcdef", "987654321"]) expect(dump).not.toContain(secret);
    const status = connectionStatus(db, e);
    expect(status.map((s) => s.key)).toEqual([...CONNECTION_KEYS]);
    expect(status.find((s) => s.key === "TELEGRAM_BOT_TOKEN")).toMatchObject({ source: "interface", hint: "····2345" });
    expect(status.find((s) => s.key === "ATHLETE_ICAL_URL")).toMatchObject({ source: "interface", hint: "calendar.google.com" });
    expect(status.find((s) => s.key === "TODOIST_API_TOKEN")).toMatchObject({ source: "aucune", hint: null });
    expect(JSON.stringify(status)).not.toContain("private-0123456789abcdef");
    expect(JSON.stringify(status)).not.toContain(TOKEN);
  });

  it("validation : tout est refusé si un champ est invalide (rien n'est écrit)", () => {
    const { db } = fresh();
    const e = env();
    const bad = (input: Record<string, string>) => saveConnections(db, { TODOIST_PROJECT_ID: "42", ...input }, [], e);
    expect(bad({ TELEGRAM_BOT_TOKEN: "pas un jeton" })).toMatchObject({ ok: false, error: expect.stringContaining("Jeton du bot Telegram") });
    expect(bad({ TELEGRAM_ATHLETE_CHAT_ID: "-100123" })).toMatchObject({ ok: false });
    expect(bad({ ATHLETE_ICAL_URL: "http://calendar.google.com/x.ics" })).toMatchObject({ ok: false, error: expect.stringContaining("https") });
    expect(bad({ PARTNER_ICAL_URL: "https://localhost/x.ics" })).toMatchObject({ ok: false, error: expect.stringContaining("locale") });
    expect(bad({ PARTNER_ICAL_URL: "https://192.168.1.10/x.ics" })).toMatchObject({ ok: false });
    expect(bad({ PARTNER_ICAL_URL: "file:///etc/passwd" })).toMatchObject({ ok: false });
    expect(db.select().from(connections).all()).toEqual([]);
    // Le message d'erreur ne répète jamais la valeur saisie.
    const res = saveConnections(db, { TODOIST_API_TOKEN: "court-secret!" }, [], e);
    expect(JSON.stringify(res)).not.toContain("court-secret");
    expect(saveConnections(db, { ATHLETE_ICAL_URL: ICAL.replace("https://", "webcal://") }, [], e)).toMatchObject({ ok: true });
    expect(getConfig(db, e).ATHLETE_ICAL_URL).toBe(ICAL);
  });

  it("SESSION_SECRET changé : valeur ignorée (retour à .env) et signalée « illisible »", () => {
    const { db } = fresh();
    saveConnections(db, { TODOIST_API_TOKEN: "uitokenuitokenuitokenui99" }, [], env());
    const other = resolveEnv(EnvSchema.parse({ SESSION_SECRET: "z".repeat(32), ATHLETE_PIN: "123456", CONJOINT_PIN: "567890" }));
    expect(getConfig(db, other).TODOIST_API_TOKEN).toBeUndefined();
    expect(connectionStatus(db, other).find((s) => s.key === "TODOIST_API_TOKEN")?.source).toBe("illisible");
  });

  it("redémarrage du planificateur : sans effet s'il n'a jamais démarré (tests, build)", async () => {
    await expect(restartScheduler()).resolves.toBeUndefined();
    await expect(Promise.all([restartScheduler(), restartScheduler()])).resolves.toEqual([undefined, undefined]);
  });
});

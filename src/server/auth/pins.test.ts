import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDb, runMigrations } from "../db/client";
import { authPins } from "../db/schema";
import { connectionStatus, getConfig } from "../connections";
import { setSetting } from "../db/settings";
import { cookieSecure, EnvSchema, loadOrCreateSecret, resolveEnv, secretKeyPath } from "../env";
import { adoptEnv } from "../runtime";
import { signSession, verifySession } from "./core";
import { hashPin, pinSources, roleForPinInput, setPins, setupNeeded, verifyPinHash, versionForRole } from "./pins";

const SECRET = "k".repeat(40);
const env = (over: Record<string, string> = {}) => resolveEnv(EnvSchema.parse(over), SECRET);
const fresh = () => {
  const h = openDb(":memory:");
  runMigrations(h, "./drizzle");
  return h;
};

describe("PIN hachés", () => {
  it("scrypt salé + poivre : jamais en clair, sel différent à chaque fois, clé secrète nécessaire", () => {
    const a = hashPin("123456", SECRET);
    expect(a).toMatch(/^scrypt\$/);
    expect(a).not.toContain("123456");
    expect(hashPin("123456", SECRET)).not.toBe(a);
    expect(verifyPinHash("123456", a, SECRET)).toBe(true);
    expect(verifyPinHash("123457", a, SECRET)).toBe(false);
    expect(verifyPinHash("123456", a, "autre-cle-secrete-de-plus-de-32-caracteres")).toBe(false);
    expect(verifyPinHash("123456", "n'importe quoi", SECRET)).toBe(false);
  });
});

describe("installation sans fichier .env", () => {
  it("aucune variable : configuration valide, installation requise jusqu'au choix du PIN Athlète", () => {
    const { db, sqlite } = fresh();
    const e = env();
    expect(setupNeeded(db, e)).toBe(true);
    expect(roleForPinInput(db, e, "123456")).toBeNull();
    expect(setPins(db, e, { athlete: "123456", conjoint: "654321" })).toEqual({ ok: true });
    expect(setupNeeded(db, e)).toBe(false);
    expect(roleForPinInput(db, e, " 123456 ")).toBe("athlete");
    expect(roleForPinInput(db, e, "654321")).toBe("conjoint");
    expect(roleForPinInput(db, e, "000000")).toBeNull();
    expect(JSON.stringify(sqlite.prepare("select * from auth_pins").all())).not.toMatch(/123456|654321/);
    expect(pinSources(db, e)).toEqual({ athlete: "site", conjoint: "site" });
  });

  it("validation : 6 à 12 chiffres, PIN différents (y compris face au PIN existant de l'autre profil)", () => {
    const { db } = fresh();
    const e = env();
    expect(setPins(db, e, { athlete: "12345" })).toMatchObject({ ok: false });
    expect(setPins(db, e, { athlete: "abcdef" })).toMatchObject({ ok: false });
    expect(setPins(db, e, { athlete: "123456", conjoint: "123456" })).toMatchObject({ ok: false, error: "Les deux PIN doivent être différents" });
    expect(db.select().from(authPins).all()).toEqual([]);
    setPins(db, e, { athlete: "123456", conjoint: "654321" });
    expect(setPins(db, e, { conjoint: "123456" })).toMatchObject({ ok: false });
    expect(setPins(db, e, { athlete: "654321" })).toMatchObject({ ok: false });
    expect(setPins(db, e, { conjoint: "777777" })).toEqual({ ok: true });
    expect(roleForPinInput(db, e, "654321")).toBeNull();
  });

  it("changer un PIN déconnecte les sessions de ce profil, pas celles de l'autre", async () => {
    const { db } = fresh();
    const e = env();
    setPins(db, e, { athlete: "123456", conjoint: "654321" });
    const athlete = await signSession("athlete", SECRET, versionForRole(db, e)("athlete"));
    const conjoint = await signSession("conjoint", SECRET, versionForRole(db, e)("conjoint"));
    setPins(db, e, { conjoint: "777777" });
    expect(await verifySession(athlete, SECRET, versionForRole(db, e))).toBe("athlete");
    expect(await verifySession(conjoint, SECRET, versionForRole(db, e))).toBeNull();
  });

  it("clé secrète générée une fois dans fuelme.key (lisible par le seul propriétaire), puis relue", () => {
    const dir = mkdtempSync(join(tmpdir(), "fuelme-key-"));
    const dbPath = join(dir, "fuelme.db");
    const a = loadOrCreateSecret(dbPath);
    expect(a.length).toBeGreaterThanOrEqual(48);
    expect(loadOrCreateSecret(dbPath)).toBe(a);
    expect(readFileSync(secretKeyPath(dbPath), "utf8").trim()).toBe(a);
    expect(statSync(secretKeyPath(dbPath)).mode & 0o077).toBe(0);
    expect(loadOrCreateSecret(dbPath, "variable-d-environnement-de-plus-de-32-car")).toBe("variable-d-environnement-de-plus-de-32-car");
  });

  it("clé tronquée ou vide : erreur explicite, jamais de signature avec une clé faible", () => {
    for (const content of ["short", "", "   \n"]) {
      const dir = mkdtempSync(join(tmpdir(), "fuelme-badkey-"));
      const dbPath = join(dir, "fuelme.db");
      writeFileSync(secretKeyPath(dbPath), content);
      expect(() => loadOrCreateSecret(dbPath)).toThrow(/Clé secrète illisible ou trop courte/);
    }
  });

  it("cookie « Secure » : toujours en production, selon l'en-tête en développement, COOKIE_SECURE prioritaire", () => {
    const prod = env({ NODE_ENV: "production" });
    expect(cookieSecure(prod, "http")).toBe(true);
    expect(cookieSecure(prod, null)).toBe(true);
    expect(cookieSecure(env({ NODE_ENV: "production", COOKIE_SECURE: "false" }), "https")).toBe(false);
    const dev = env();
    expect(cookieSecure(dev, "https")).toBe(true);
    expect(cookieSecure(dev, "http, https")).toBe(false);
    expect(cookieSecure(dev, undefined)).toBe(false);
  });
});

describe("reprise d'une installation .env existante", () => {
  it("PIN, clé secrète et connexions repris une fois ; le site garde la priorité ensuite", () => {
    const dir = mkdtempSync(join(tmpdir(), "fuelme-adopt-"));
    const raw = EnvSchema.parse({
      DATABASE_PATH: join(dir, "fuelme.db"), SESSION_SECRET: "ancienne-cle-secrete-du-fichier-env-0123456789", ATHLETE_PIN: "123456", CONJOINT_PIN: "654321",
      TODOIST_API_TOKEN: "envtokenenvtokenenvtoken", TODOIST_PROJECT_ID: "111", INTERVALS_API_KEY: "cleintervals123", INTERVALS_ATHLETE_ID: "i12345",
    });
    const e = resolveEnv(raw);
    const { db } = fresh();
    expect(roleForPinInput(db, e, "123456")).toBe("athlete"); // avant reprise : lu dans l'environnement
    expect(adoptEnv(db, e, raw.SESSION_SECRET)).toEqual(["clé secrète", "PIN", "4 connexion(s)"]);
    expect(adoptEnv(db, e, raw.SESSION_SECRET)).toEqual([]);
    // Le .env est supprimé : tout continue de fonctionner.
    const bare = resolveEnv(EnvSchema.parse({ DATABASE_PATH: join(dir, "fuelme.db") }));
    expect(bare.SESSION_SECRET).toBe("ancienne-cle-secrete-du-fichier-env-0123456789");
    expect(setupNeeded(db, bare)).toBe(false);
    expect(roleForPinInput(db, bare, "654321")).toBe("conjoint");
    expect(getConfig(db, bare)).toMatchObject({ TODOIST_API_TOKEN: "envtokenenvtokenenvtoken", INTERVALS_ATHLETE_ID: "i12345" });
    expect(connectionStatus(db, bare).filter((s) => s.source === "interface")).toHaveLength(4);
  });

  it("fuseau horaire : réglage du site prioritaire, Europe/Paris par défaut, valeur inconnue refusée", () => {
    const { db } = fresh();
    const e = env();
    expect(getConfig(db, e).APP_TIMEZONE).toBe("Europe/Paris");
    setSetting(db, "app_timezone", "America/Montreal");
    expect(getConfig(db, e).APP_TIMEZONE).toBe("America/Montreal");
    expect(() => setSetting(db, "app_timezone", "Mars/Olympus")).toThrow();
    setSetting(db, "app_timezone", null);
    expect(getConfig(db, e).APP_TIMEZONE).toBe("Europe/Paris");
  });
});

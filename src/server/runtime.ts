import { getDbHandle, runMigrations, type Db } from "./db/client";
import { loadSeedIfEmpty } from "./db/seed";
import { pinSources, setPins } from "./auth/pins";
import { CONNECTION_KEYS, connectionStatus, saveConnections } from "./connections";
import { getEnv, persistSecret } from "./env";

const g = globalThis as unknown as { __fuelmeBooted?: boolean };

/** Migrations + seed, une seule fois par processus. Idempotent. */
export function bootstrap(): void {
  if (g.__fuelmeBooted) return;
  const env = getEnv();
  const handle = getDbHandle(env.DATABASE_PATH);
  runMigrations(handle, env.MIGRATIONS_DIR);
  const seed = loadSeedIfEmpty(handle.db, env.SEED_PATH);
  console.info(
    `[fuelme] base prête (${env.DATABASE_PATH}) — seed : ${seed.status === "inserted" ? `${seed.count} recette(s) chargée(s)` : seed.reason}`,
  );
  adoptEnv(handle.db, env);
  g.__fuelmeBooted = true;
}

/**
 * Installation existante configurée par `.env` : ses valeurs sont reprises UNE fois dans l'application
 * (clé secrète → `fuelme.key`, PIN → hachés en base, connexions → chiffrées en base). Le fichier `.env`
 * peut ensuite être supprimé ; ce qui a été saisi sur le site n'est jamais écrasé.
 */
export function adoptEnv(db: Db, env: ReturnType<typeof getEnv>, rawSecret = process.env.SESSION_SECRET?.trim()): string[] {
  const adopted: string[] = [];
  if (rawSecret && rawSecret === env.SESSION_SECRET && persistSecret(env.DATABASE_PATH, rawSecret)) adopted.push("clé secrète");
  const sources = pinSources(db, env);
  const pins = {
    ...(sources.athlete === "env" && env.ATHLETE_PIN ? { athlete: env.ATHLETE_PIN } : {}),
    ...(sources.conjoint === "env" && env.CONJOINT_PIN ? { conjoint: env.CONJOINT_PIN } : {}),
  };
  if (Object.keys(pins).length > 0 && setPins(db, env, pins).ok) adopted.push("PIN");
  const status = new Map(connectionStatus(db, env).map((s) => [s.key, s.source]));
  let n = 0;
  for (const key of CONNECTION_KEYS) {
    const value = env[key];
    // Une valeur refusée par les règles de saisie (ex. lien local de test) reste simplement lue dans l'environnement.
    if (value && status.get(key) === "env" && saveConnections(db, { [key]: value }, [], env).ok) n += 1;
  }
  if (n > 0) adopted.push(`${n} connexion(s)`);
  if (adopted.length > 0) console.info(`[fuelme] configuration .env reprise dans l'application (${adopted.join(", ")}) : le fichier .env n'est plus nécessaire`);
  return adopted;
}

export function getDb(): Db {
  bootstrap();
  return getDbHandle(getEnv().DATABASE_PATH).db;
}

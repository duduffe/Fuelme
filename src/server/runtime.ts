import { getDbHandle, runMigrations, type Db } from "./db/client";
import { loadSeedIfEmpty } from "./db/seed";
import { getEnv } from "./env";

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
  g.__fuelmeBooted = true;
}

export function getDb(): Db {
  bootstrap();
  return getDbHandle(getEnv().DATABASE_PATH).db;
}

import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema";

export type Db = BetterSQLite3Database<typeof schema>;

export interface DbHandle {
  db: Db;
  sqlite: Database.Database;
}

/** Ouvre une base SQLite en WAL (ou `:memory:` pour les tests). */
export function openDb(path: string): DbHandle {
  if (path !== ":memory:") mkdirSync(dirname(resolve(path)), { recursive: true });
  const sqlite = new Database(path);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("synchronous = NORMAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  return { db: drizzle(sqlite, { schema }), sqlite };
}

export function runMigrations(handle: DbHandle, migrationsFolder: string): void {
  migrate(handle.db, { migrationsFolder: resolve(migrationsFolder) });
}

const g = globalThis as unknown as { __fuelmeDb?: DbHandle };

/** Singleton paresseux (survit au hot-reload en dev, jamais ouvert pendant `next build`). */
export function getDbHandle(path: string): DbHandle {
  if (!g.__fuelmeDb) g.__fuelmeDb = openDb(path);
  return g.__fuelmeDb;
}

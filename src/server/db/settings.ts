import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "./client";
import { settings } from "./schema";

const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Réglages applicatifs (aucun secret). Valeurs par défaut si absents en base. */
export const SETTINGS_SCHEMA = {
  /** Jours de Bureau par défaut, 1 = lundi … 7 = dimanche. */
  office_default_weekdays: z.array(z.number().int().min(1).max(7)).default([1, 2, 3, 4, 5]),
  notify_athlete_morning: z.string().regex(HHMM_RE).default("06:15"),
  notify_athlete_evening: z.string().regex(HHMM_RE).default("18:00"),
  notify_conjoint: z.string().regex(HHMM_RE).default("17:30"),
} as const;

export type SettingKey = keyof typeof SETTINGS_SCHEMA;
export type SettingValue<K extends SettingKey> = z.output<(typeof SETTINGS_SCHEMA)[K]>;

const schemaFor = <K extends SettingKey>(key: K) => SETTINGS_SCHEMA[key] as unknown as z.ZodType<SettingValue<K>>;

export function getSetting<K extends SettingKey>(db: Db, key: K): SettingValue<K> {
  const row = db.select().from(settings).where(eq(settings.key, key)).get();
  const schema = schemaFor(key);
  const parsed = schema.safeParse(row?.value);
  return parsed.success ? parsed.data : schema.parse(undefined);
}

export function setSetting<K extends SettingKey>(db: Db, key: K, value: SettingValue<K>): void {
  const v = schemaFor(key).parse(value);
  db.insert(settings)
    .values({ key, value: v })
    .onConflictDoUpdate({ target: settings.key, set: { value: v, updatedAt: new Date().toISOString() } })
    .run();
}

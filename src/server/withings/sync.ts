import { eq } from "drizzle-orm";
import { addDays, type IsoDate } from "@/domain/time";
import { toLocalNow } from "../clock";
import { getConfig, saveConnections } from "../connections";
import type { Db } from "../db/client";
import { bodyMeasurements } from "../db/schema";
import { getSetting, setSetting } from "../db/settings";
import { getEnv, type Env } from "../env";
import { retentionLikely } from "../plan";
import { autoRemoveAfterMeasure } from "../services/checkpoint";
import { withingsRefresh, withingsWeights, type WithingsApp, type WithingsWeighIn } from "./client";

/** Première lecture : 30 jours ; ensuite les 7 derniers jours (pesées corrigées ou arrivées en retard). */
export const WITHINGS_FIRST_DAYS = 30;
export const WITHINGS_WINDOW_DAYS = 7;

/** Jeton d'accès gardé en mémoire (3 h) : pas de rafraîchissement à chaque passage. */
const accessCache = new WeakMap<Db, { token: string; expMs: number; refresh: string }>();
export const forgetWithingsAccess = (db: Db) => accessCache.delete(db);

/**
 * Pesées → suivi : la première pesée de chaque jour (le matin). Une saisie à la main n'est jamais remplacée ;
 * une pesée importée peut être corrigée par une lecture suivante. Nouvelle ligne : « rétention d'eau » d'après le cycle.
 */
export function importWeighIns(db: Db, weighIns: readonly WithingsWeighIn[], timeZone: string): { imported: number; days: IsoDate[] } {
  const firstOfDay = new Map<IsoDate, WithingsWeighIn>();
  for (const w of weighIns) {
    const d = toLocalNow(new Date(w.at * 1000), timeZone).date;
    if (!firstOfDay.has(d)) firstOfDay.set(d, w);
  }
  const days: IsoDate[] = [];
  for (const [date, w] of firstOfDay) {
    const row = db.select().from(bodyMeasurements).where(eq(bodyMeasurements.date, date)).get();
    const c = w.composition;
    // La composition n'a pas de saisie manuelle : toujours celle de la balance.
    const composition = { fatPct: c.fatPct ?? null, fatMassKg: c.fatMassKg ?? null, leanMassKg: c.leanMassKg ?? null, muscleKg: c.muscleKg ?? null, waterKg: c.waterKg ?? null, boneKg: c.boneKg ?? null };
    const manual = !!row && row.weightKg !== null && row.weightSource !== "withings";
    const weight = manual ? {} : { weightKg: w.weightKg, weightSource: "withings" };
    const same = !!row && (manual || row.weightKg === w.weightKg) && (Object.keys(composition) as (keyof typeof composition)[]).every((k) => row[k] === composition[k]);
    if (same) continue;
    if (row) db.update(bodyMeasurements).set({ ...weight, ...composition, updatedAt: new Date().toISOString() }).where(eq(bodyMeasurements.date, date)).run();
    else db.insert(bodyMeasurements).values({ date, weightKg: w.weightKg, weightSource: "withings", ...composition, waterRetention: retentionLikely(db, date) }).run();
    days.push(date);
  }
  return { imported: days.length, days };
}

type Fetchers = { refresh?: typeof withingsRefresh; weights?: typeof withingsWeights };

/** Lit les pesées récentes et les range dans le suivi. Le nouveau jeton de rafraîchissement est toujours réenregistré. */
export async function syncWithings(db: Db, today: IsoDate, opts: { env?: Env; nowMs?: number; fetchers?: Fetchers } = {}): Promise<{ ok: boolean; message: string }> {
  const base = opts.env ?? getEnv();
  const env = getConfig(db, base);
  const nowMs = opts.nowMs ?? Date.now();
  const done = (ok: boolean, message: string, reauthorize = false) => {
    setSetting(db, "withings_sync_status", { at: new Date(nowMs).toISOString(), ok, message, reauthorize });
    return { ok, message };
  };
  if (!env.WITHINGS_CLIENT_ID || !env.WITHINGS_CLIENT_SECRET) return { ok: false, message: "Withings non configuré" };
  if (!env.WITHINGS_REFRESH_TOKEN) return done(false, "autorisation Withings à donner (Réglages → Connexions)", true);
  const app: WithingsApp = { clientId: env.WITHINGS_CLIENT_ID, clientSecret: env.WITHINGS_CLIENT_SECRET };

  let cached = accessCache.get(db);
  if (!cached || cached.expMs - nowMs < 60_000 || cached.refresh !== env.WITHINGS_REFRESH_TOKEN) {
    const t = await (opts.fetchers?.refresh ?? withingsRefresh)(app, env.WITHINGS_REFRESH_TOKEN);
    if (!t.ok) return done(false, t.error, !!t.reauthorize);
    const saved = saveConnections(db, { WITHINGS_REFRESH_TOKEN: t.value.refreshToken }, [], base);
    if (!saved.ok) return done(false, "jeton Withings non enregistré");
    cached = { token: t.value.accessToken, expMs: nowMs + t.value.expiresIn * 1000, refresh: t.value.refreshToken };
    accessCache.set(db, cached);
  }
  const first = !getSetting(db, "withings_sync_status")?.ok;
  const fromSec = Math.floor(nowMs / 1000) - (first ? WITHINGS_FIRST_DAYS : WITHINGS_WINDOW_DAYS) * 86_400;
  const w = await (opts.fetchers?.weights ?? withingsWeights)(cached.token, fromSec, Math.floor(nowMs / 1000) + 3600);
  if (!w.ok) {
    if (w.reauthorize) accessCache.delete(db);
    return done(false, w.error, !!w.reauthorize);
  }
  const res = importWeighIns(db, w.value, env.APP_TIMEZONE);
  if (res.days.some((d) => d >= addDays(today, -1))) autoRemoveAfterMeasure(db, today);
  return done(true, `${w.value.length} pesée${w.value.length > 1 ? "s" : ""} lue${w.value.length > 1 ? "s" : ""}, ${res.imported} importée${res.imported > 1 ? "s" : ""}`);
}

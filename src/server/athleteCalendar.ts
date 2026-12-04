import { and, gte, lte } from "drizzle-orm";
import type { CalendarEvent } from "@/domain/partner";
import type { IsoDate } from "@/domain/time";
import type { Db } from "./db/client";
import { athleteEvents } from "./db/schema";
import { getSetting, setSetting, type SyncStatus } from "./db/settings";
import { fetchIcalEvents, redactUrl } from "./ical";

/** 14 jours passés : l'EA (14 j) et le bilan du dimanche recalculent les jours clos avec le bon mode. */
export const ATHLETE_WINDOW = { pastDays: 14, futureDays: 15 } as const;
/** Au-delà, l'agenda de l'Athlète n'est plus suivi : retour aux jours par défaut des Réglages. */
export const ATHLETE_AGENDA_MAX_AGE_MS = 6 * 3_600_000;

/** Plus d'agenda configuré : on oublie les événements enregistrés. */
export function clearAthleteCalendar(db: Db): void {
  db.delete(athleteEvents).run();
  setSetting(db, "athlete_sync_status", null);
}

/** Synchro du flux iCal privé de l'Athlète (toutes les 30 min + bouton Synchro). Ne lève jamais. */
export async function syncAthleteCalendar(
  db: Db,
  url: string,
  today: IsoDate,
  appTimeZone: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SyncStatus> {
  const at = new Date().toISOString();
  let status: SyncStatus;
  try {
    const events = await fetchIcalEvents(url, "agenda Athlète", today, appTimeZone, ATHLETE_WINDOW, fetchImpl);
    db.transaction((tx) => {
      tx.delete(athleteEvents).run();
      for (const e of events)
        tx.insert(athleteEvents)
          .values({ uid: e.uid, summary: e.summary.slice(0, 300), startDate: e.start.date, startTime: e.start.time, endDate: e.end.date, endTime: e.end.time, location: e.location?.slice(0, 300) ?? null })
          .run();
    });
    status = { at, ok: true, message: `${events.length} événement(s) de l'agenda Athlète`, counts: { workouts: 0, wellness: 0, skipped: 0 } };
  } catch (e) {
    status = { at, ok: false, message: redactUrl((e as Error).message) };
    console.error("[fuelme] synchro agenda Athlète :", status.message);
  }
  setSetting(db, "athlete_sync_status", status);
  return status;
}

/** Dernière synchro réussie il y a moins de 6 h ? */
export function athleteAgendaIsFresh(db: Db, nowMs = Date.now()): boolean {
  const s = getSetting(db, "athlete_sync_status");
  return !!s && s.ok && nowMs - Date.parse(s.at) < ATHLETE_AGENDA_MAX_AGE_MS;
}

export function athleteEventsOn(db: Db, date: IsoDate): CalendarEvent[] {
  return db
    .select()
    .from(athleteEvents)
    .where(and(lte(athleteEvents.startDate, date), gte(athleteEvents.endDate, date)))
    .all()
    .map((r) => ({ uid: r.uid, summary: r.summary, start: { date: r.startDate, time: r.startTime }, end: { date: r.endDate, time: r.endTime }, ...(r.location ? { location: r.location } : {}) }));
}

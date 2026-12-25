import { and, eq, gte, lte } from "drizzle-orm";
import { agendaSignals, partnerPresence, type AgendaSignal, type CalendarEvent, type PartnerPresence } from "@/domain/partner";
import { occurrenceWeight } from "@/domain/shopping";
import { addDays, type IsoDate } from "@/domain/time";
import type { MealSlot } from "@/domain/types";
import { fetchIcalEvents, makeToLocal, redactUrl } from "./ical";
import type { Db } from "./db/client";
import { dayOverrides, partnerEvents, type DinnerOut } from "./db/schema";
import { getSetting, setSetting, type SyncStatus } from "./db/settings";
import { officeDayInfo } from "./plan";

export { makeToLocal };
export const PARTNER_WINDOW = { pastDays: 1, futureDays: 15 } as const;

/** Plus d'agenda configuré : on oublie les absences enregistrées. */
export function clearPartnerCalendar(db: Db): void {
  db.delete(partnerEvents).run();
  setSetting(db, "partner_sync_status", null);
}

/** Synchro du flux iCal privé du conjoint (toutes les 30 min + bouton Synchro). Ne lève jamais. */
export async function syncPartnerCalendar(
  db: Db,
  url: string,
  today: IsoDate,
  appTimeZone: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SyncStatus> {
  const at = new Date().toISOString();
  let status: SyncStatus;
  try {
    const events = await fetchIcalEvents(url, "agenda du conjoint", today, appTimeZone, PARTNER_WINDOW, fetchImpl);
    db.transaction((tx) => {
      tx.delete(partnerEvents).run();
      for (const e of events)
        tx.insert(partnerEvents)
          .values({ uid: e.uid, summary: e.summary.slice(0, 300), startDate: e.start.date, startTime: e.start.time, endDate: e.end.date, endTime: e.end.time })
          .run();
    });
    status = { at, ok: true, message: `${events.length} événement(s) de l'agenda du conjoint`, counts: { workouts: 0, wellness: 0, skipped: 0 } };
  } catch (e) {
    // Jamais l'URL (secrète) dans les messages.
    status = { at, ok: false, message: redactUrl((e as Error).message) };
    console.error("[fuelme] synchro agenda conjoint :", status.message);
  }
  setSetting(db, "partner_sync_status", status);
  return status;
}

function eventsOn(db: Db, date: IsoDate): CalendarEvent[] {
  return db
    .select()
    .from(partnerEvents)
    .where(and(lte(partnerEvents.startDate, date), gte(partnerEvents.endDate, date)))
    .all()
    .map((r) => ({
      uid: r.uid,
      summary: r.summary,
      start: { date: r.startDate, time: r.startTime },
      end: { date: r.endDate, time: r.endTime },
    }));
}

export type DayPresence = Record<MealSlot, PartnerPresence>;

/** Au-delà, l'agenda n'est plus jugé fiable : ses absences sont ignorées (conjoint présumé présent). */
export const PARTNER_AGENDA_MAX_AGE_MS = 6 * 3_600_000;

/** L'agenda est-il à jour (dernière synchro réussie il y a moins de 6 h) ? */
export function agendaIsFresh(db: Db, nowMs = Date.now()): boolean {
  const s = getSetting(db, "partner_sync_status");
  return !!s && s.ok && nowMs - Date.parse(s.at) < PARTNER_AGENDA_MAX_AGE_MS;
}

/** Présence du conjoint pour chaque créneau d'un jour (règles par défaut + agenda à jour + choix manuel). */
export function loadPresence(db: Db, date: IsoDate): DayPresence {
  const override = db.select().from(dayOverrides).where(eq(dayOverrides.date, date)).get();
  // Synchro en échec ou trop ancienne (lien changé, flux retiré) : on n'ouvre jamais le verrou allergie.
  const events = agendaIsFresh(db) ? eventsOn(db, date) : [];
  const info = officeDayInfo(db, date);
  // Agenda Athlète en échec : Bureau non confirmé → la règle « déjeuner au bureau » ne s'applique pas.
  const office = info.office && !info.uncertain;
  const agenda = agendaSignals(date, events, getSetting(db, "partner_absence_keywords"), office);
  const common = {
    date,
    isOfficeDay: office,
    lunchDefault: { weekday: getSetting(db, "partner_lunch_weekday"), weekend: getSetting(db, "partner_lunch_weekend") },
  };
  const of = (slot: MealSlot, o: boolean | null | undefined, signal: AgendaSignal | null) =>
    partnerPresence({ ...common, slot, override: o ?? null, agenda: signal });
  return {
    petit_dejeuner: of("petit_dejeuner", null, null),
    dejeuner: of("dejeuner", override?.partnerLunch, agenda.dejeuner),
    collation: of("collation", null, null),
    diner: of("diner", override?.partnerDinner, agenda.diner),
  };
}

export const dinnerOutOn = (db: Db, date: IsoDate): DinnerOut | null => db.select().from(dayOverrides).where(eq(dayOverrides.date, date)).get()?.dinnerOut ?? null;

/** La table était mise sans elle : le conjoint ou les enfants ont mangé le plat. Pas un soir où toute la famille est au resto. */
export function familyAte(db: Db, date: IsoDate, slot: string): boolean {
  if (slot !== "dejeuner" && slot !== "diner") return false;
  if (slot === "diner" && dinnerOutOn(db, date)?.who === "famille") return false;
  return occurrenceWeight(getSetting(db, "household"), date, slot, loadPresence(db, date)[slot].present, false) > 0;
}

/** Bascule 1 tap « Avec conjoint / Sans conjoint » (null = revenir à l'automatique). */
export function setPartnerOverride(db: Db, date: IsoDate, slot: "dejeuner" | "diner", value: boolean | null): void {
  const set = slot === "dejeuner" ? { partnerLunch: value } : { partnerDinner: value };
  db.insert(dayOverrides)
    .values({ date, ...set })
    .onConflictDoUpdate({ target: dayOverrides.date, set: { ...set, updatedAt: new Date().toISOString() } })
    .run();
}

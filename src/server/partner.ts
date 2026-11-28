import { and, eq, gte, lte } from "drizzle-orm";
import { agendaSignals, expandEvents, parseIcs, partnerPresence, type AgendaSignal, type CalendarEvent, type IcsDate, type PartnerPresence, type ToLocal } from "@/domain/partner";
import { addDays, type IsoDate } from "@/domain/time";
import type { MealSlot } from "@/domain/types";
import { toLocalNow } from "./clock";
import type { Db } from "./db/client";
import { dayOverrides, partnerEvents } from "./db/schema";
import { getSetting, setSetting, type SyncStatus } from "./db/settings";
import { isOfficeDay } from "./plan";

const pad = (n: number) => String(n).padStart(2, "0");

/** Décalage (minutes) d'un fuseau IANA à un instant donné. */
function tzOffsetMin(utcMs: number, timeZone: string): number {
  const l = toLocalNow(new Date(utcMs), timeZone);
  const asUtc = Date.parse(`${l.date}T${l.time}:00Z`);
  return Math.round((asUtc - Math.floor(utcMs / 60_000) * 60_000) / 60_000);
}

/** Conversion d'une date iCal en heure locale de l'application (fuseaux gérés par ICU / Intl). */
export function makeToLocal(appTimeZone: string): ToLocal {
  return (v: IcsDate) => {
    const date = `${v.y}-${pad(v.m)}-${pad(v.d)}`;
    if (v.kind === "date") return { date, time: null };
    const wall = Date.UTC(v.y, v.m - 1, v.d, v.h, v.mi);
    let utc: number;
    if (v.kind === "utc") utc = wall;
    else if (v.kind === "floating" || !v.tzid || v.tzid === appTimeZone) return { date, time: `${pad(v.h)}:${pad(v.mi)}` };
    else {
      try {
        // Deux passes : le décalage est recalculé à l'instant obtenu (jours de changement d'heure).
        const first = wall - tzOffsetMin(wall, v.tzid) * 60_000;
        utc = wall - tzOffsetMin(first, v.tzid) * 60_000;
      } catch {
        return { date, time: `${pad(v.h)}:${pad(v.mi)}` }; // fuseau inconnu : heure murale
      }
    }
    const l = toLocalNow(new Date(utc), appTimeZone);
    return { date: l.date, time: l.time };
  };
}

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
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(15_000), cache: "no-store", headers: { Accept: "text/calendar" } });
    if (!res.ok) throw new Error(`agenda du conjoint : HTTP ${res.status}`);
    if (Number(res.headers.get("content-length") ?? 0) > 10_000_000) throw new Error("agenda du conjoint : flux trop volumineux");
    const text = await res.text();
    if (text.length > 10_000_000) throw new Error("agenda du conjoint : flux trop volumineux");
    if (!text.includes("BEGIN:VCALENDAR")) throw new Error("agenda du conjoint : ce lien n'est pas un flux iCal");
    const from = addDays(today, -PARTNER_WINDOW.pastDays);
    const to = addDays(today, PARTNER_WINDOW.futureDays);
    const events = expandEvents(parseIcs(text), from, to, makeToLocal(appTimeZone));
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
    status = { at, ok: false, message: (e as Error).message.replace(/https?:\/\/\S+/g, "[lien iCal]") };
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
  const office = isOfficeDay(db, date);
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

/** Bascule 1 tap « Avec conjoint / Sans conjoint » (null = revenir à l'automatique). */
export function setPartnerOverride(db: Db, date: IsoDate, slot: "dejeuner" | "diner", value: boolean | null): void {
  const set = slot === "dejeuner" ? { partnerLunch: value } : { partnerDinner: value };
  db.insert(dayOverrides)
    .values({ date, ...set })
    .onConflictDoUpdate({ target: dayOverrides.date, set: { ...set, updatedAt: new Date().toISOString() } })
    .run();
}

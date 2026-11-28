import { expandEvents, parseIcs, type CalendarEvent, type IcsDate, type ToLocal } from "@/domain/partner";
import { addDays, type IsoDate } from "@/domain/time";
import { toLocalNow } from "./clock";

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

/**
 * Télécharge un flux iCal privé et renvoie ses occurrences sur la fenêtre [today - past, today + future].
 * Lève une erreur en français préfixée par `label` (jamais l'URL secrète).
 */
export async function fetchIcalEvents(
  url: string,
  label: string,
  today: IsoDate,
  appTimeZone: string,
  window: { pastDays: number; futureDays: number },
  fetchImpl: typeof fetch = fetch,
): Promise<CalendarEvent[]> {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(15_000), cache: "no-store", headers: { Accept: "text/calendar" } });
  if (!res.ok) throw new Error(`${label} : HTTP ${res.status}`);
  if (Number(res.headers.get("content-length") ?? 0) > 10_000_000) throw new Error(`${label} : flux trop volumineux`);
  const text = await res.text();
  if (text.length > 10_000_000) throw new Error(`${label} : flux trop volumineux`);
  if (!text.includes("BEGIN:VCALENDAR")) throw new Error(`${label} : ce lien n'est pas un flux iCal`);
  return expandEvents(parseIcs(text), addDays(today, -window.pastDays), addDays(today, window.futureDays), makeToLocal(appTimeZone));
}

/** Message d'erreur sans l'URL secrète. */
export const redactUrl = (message: string) => message.replace(/(https?|webcal):\/\/\S+/gi, "[lien iCal]");

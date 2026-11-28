import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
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

const PRIVATE = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3],
] as const)
  PRIVATE.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [["::", 127], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) PRIVATE.addSubnet(net, prefix, "ipv6");

function isPrivateAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  const ip = mapped ? mapped[1]! : address;
  return PRIVATE.check(ip, isIP(ip) === 6 ? "ipv6" : "ipv4");
}

/**
 * Refuse une URL qui ne mène pas à un hôte public en https (anti-SSRF : le lien iCal est saisi par un
 * utilisateur). Le nom est résolu et CHAQUE adresse vérifiée. `allowLocal` (hors production) : tests locaux.
 * L'erreur ne contient jamais l'URL.
 */
export async function assertPublicUrl(raw: string, allowLocal = process.env.NODE_ENV !== "production"): Promise<void> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("lien invalide");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (allowLocal && (host === "localhost" || host === "127.0.0.1")) return;
  if (url.protocol !== "https:") throw new Error("https obligatoire");
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
  if (addresses.length === 0) throw new Error("hôte introuvable");
  if (addresses.some(isPrivateAddress)) throw new Error("adresse locale ou privée refusée");
}

const MAX_REDIRECTS = 3;

/**
 * Télécharge un flux iCal privé et renvoie ses occurrences sur la fenêtre [today - past, today + future].
 * Chaque saut (redirections suivies à la main, 3 au plus) est vérifié par `assertPublicUrl`.
 * Lève une erreur en français préfixée par `label` (jamais l'URL secrète).
 */
export async function fetchIcalEvents(
  url: string,
  label: string,
  today: IsoDate,
  appTimeZone: string,
  window: { pastDays: number; futureDays: number },
  fetchImpl: typeof fetch = fetch,
  /** Vérification de destination ; désactivée par défaut avec un `fetch` injecté (tests). */
  guard: ((url: string) => Promise<void>) | null = fetchImpl === fetch ? assertPublicUrl : null,
): Promise<CalendarEvent[]> {
  let current = url;
  let res: Response;
  for (let hop = 0; ; hop++) {
    if (guard) await guard(current).catch((e: Error) => Promise.reject(new Error(`${label} : ${e.message}`)));
    res = await fetchImpl(current, { signal: AbortSignal.timeout(15_000), cache: "no-store", redirect: "manual", headers: { Accept: "text/calendar" } });
    const location = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!location) break;
    if (hop >= MAX_REDIRECTS) throw new Error(`${label} : trop de redirections`);
    try {
      current = new URL(location, current).toString();
    } catch {
      throw new Error(`${label} : redirection invalide`);
    }
  }
  if (!res.ok) throw new Error(`${label} : HTTP ${res.status}`);
  if (Number(res.headers.get("content-length") ?? 0) > 10_000_000) throw new Error(`${label} : flux trop volumineux`);
  const text = await res.text();
  if (text.length > 10_000_000) throw new Error(`${label} : flux trop volumineux`);
  if (!text.includes("BEGIN:VCALENDAR")) throw new Error(`${label} : ce lien n'est pas un flux iCal`);
  return expandEvents(parseIcs(text), addDays(today, -window.pastDays), addDays(today, window.futureDays), makeToLocal(appTimeZone));
}

/** Message d'erreur sans l'URL secrète. */
export const redactUrl = (message: string) => message.replace(/(https?|webcal):\/\/\S+/gi, "[lien iCal]");

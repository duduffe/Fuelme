import { normalizeText } from "./text";
import { addDays, isoWeekday, type HHMM, type IsoDate } from "./time";
import type { MealSlot } from "./types";

// ---------------------------------------------------------------------------------------------
// Présence du conjoint par créneau (verrou allergie œufs)
// ---------------------------------------------------------------------------------------------

export const PARTNER_RULES = {
  lunchWindow: ["11:30", "14:30"] as const,
  dinnerWindow: ["18:30", "22:00"] as const,
  defaultKeywords: ["bureau", "déplacement", "voyage", "absent", "soirée", "resto", "extérieur"],
  /** Mots-clés qui ne valent absence qu'au déjeuner (on rentre du bureau pour dîner). */
  lunchOnlyKeywords: ["bureau"],
  /** Le titre indique qu'il est à la maison ou que c'est annulé : jamais une absence. */
  presentRe: /\b(a la maison|maison|domicile|chez nous|a la casa|annule|annulee|reporte)\b/,
  /** Un événement minuté plus court (rappel, « réserver le resto ») n'est pas une absence. */
  minEventMin: 30,
} as const;

export type PresenceSource = "manuel" | "bureau" | "agenda" | "defaut";

/** Signal de l'agenda pour un créneau (poste ou mot-clé d'absence). */
export interface AgendaSignal {
  present: boolean;
  reason: string;
}

export interface PartnerPresence {
  present: boolean;
  source: PresenceSource;
  reason: string;
}

/**
 * Règles :
 * - petit-déjeuner et collation : jamais ensemble ;
 * - déjeuner : choix manuel > Bureau (pas ensemble) > agenda > défaut (semaine / week-end) ;
 * - dîner : choix manuel > agenda > ensemble.
 */
export function partnerPresence(input: {
  date: IsoDate;
  slot: MealSlot;
  isOfficeDay: boolean;
  override: boolean | null;
  /** Ancien format : titre d'un événement d'absence (équivaut à un signal « absent »). */
  absence?: string | null;
  /** Signal combiné de l'agenda (postes + mots-clés), `null` si l'agenda ne dit rien. */
  agenda?: AgendaSignal | null;
  lunchDefault: { weekday: boolean; weekend: boolean };
}): PartnerPresence {
  const { slot } = input;
  if (slot === "petit_dejeuner" || slot === "collation") return { present: false, source: "defaut", reason: "Prise en solo" };
  if (input.override !== null) return { present: input.override, source: "manuel", reason: input.override ? "Avec conjoint (choix manuel)" : "Sans conjoint (choix manuel)" };
  if (slot === "dejeuner" && input.isOfficeDay) return { present: false, source: "bureau", reason: "Déjeuner au bureau" };
  const agenda = input.agenda ?? (input.absence ? { present: false, reason: `« ${input.absence} »` } : null);
  if (agenda) return { present: agenda.present, source: "agenda", reason: `Agenda : ${agenda.reason}` };
  if (slot === "dejeuner") {
    const weekend = isoWeekday(input.date) >= 6;
    const present = weekend ? input.lunchDefault.weekend : input.lunchDefault.weekday;
    return { present, source: "defaut", reason: present ? "Déjeuner ensemble (réglage par défaut)" : "Déjeuner seule (réglage par défaut)" };
  }
  return { present: true, source: "defaut", reason: "Dîner en famille" };
}

// ---------------------------------------------------------------------------------------------
// Flux iCal (.ics) : lecture, récurrences, détection d'absence
// ---------------------------------------------------------------------------------------------

/** Instant d'un événement en heure locale de l'application (Europe/Paris). */
export interface LocalDateTime {
  date: IsoDate;
  time: HHMM | null; // null = journée entière
}

export interface CalendarEvent {
  uid: string;
  summary: string;
  start: LocalDateTime;
  /** Fin exclusive (journée entière : lendemain du dernier jour). */
  end: LocalDateTime;
  /** Lieu (champ LOCATION), absent s'il n'est pas renseigné. */
  location?: string;
}

/** Valeur DATE / DATE-TIME brute d'un iCal. */
export interface IcsDate {
  y: number;
  m: number;
  d: number;
  h: number;
  mi: number;
  kind: "date" | "utc" | "zoned" | "floating";
  tzid: string | null;
}

/** Conversion d'une date iCal en heure locale de l'application (fournie par le serveur, avec Intl). */
export type ToLocal = (v: IcsDate) => LocalDateTime;

interface RawEvent {
  uid: string;
  summary: string;
  location: string;
  start: IcsDate;
  end: IcsDate | null;
  durationMin: number | null;
  rrule: Record<string, string> | null;
  exdates: IcsDate[];
  recurrenceId: IcsDate | null;
  cancelled: boolean;
}

function unfold(text: string): string[] {
  return text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

function unescapeText(s: string): string {
  return s.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();
}

export function parseIcsDate(value: string, params: Record<string, string>): IcsDate | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, , z] = m;
  const isDate = h === undefined || params.VALUE === "DATE";
  return {
    y: Number(y), m: Number(mo), d: Number(d), h: Number(h ?? 0), mi: Number(mi ?? 0),
    kind: isDate ? "date" : z ? "utc" : params.TZID ? "zoned" : "floating",
    tzid: params.TZID ?? null,
  };
}

function parseLine(line: string): { name: string; params: Record<string, string>; value: string } | null {
  const colon = line.search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  if (colon < 0) return null;
  const [name = "", ...rawParams] = line.slice(0, colon).split(";");
  const params: Record<string, string> = {};
  for (const p of rawParams) {
    const eq = p.indexOf("=");
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name: name.toUpperCase(), params, value: line.slice(colon + 1) };
}

function parseDuration(v: string): number | null {
  const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/.exec(v.trim());
  if (!m) return null;
  return Number(m[1] ?? 0) * 7 * 1440 + Number(m[2] ?? 0) * 1440 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0);
}

export function parseIcs(text: string): RawEvent[] {
  const events: RawEvent[] = [];
  let cur: Partial<RawEvent> & { exdates?: IcsDate[] } | null = null;
  let inAlarm = false;
  for (const line of unfold(text)) {
    // Les rappels (VALARM) ont leurs propres SUMMARY / DURATION : ignorés.
    if (line === "BEGIN:VALARM") inAlarm = true;
    if (line === "END:VALARM") {
      inAlarm = false;
      continue;
    }
    if (inAlarm) continue;
    if (line === "BEGIN:VEVENT") {
      cur = { exdates: [], rrule: null, recurrenceId: null, cancelled: false, end: null, durationMin: null, summary: "", location: "" };
      continue;
    }
    if (line === "END:VEVENT") {
      if (cur?.uid && cur.start) events.push(cur as RawEvent);
      cur = null;
      continue;
    }
    if (!cur) continue;
    const p = parseLine(line);
    if (!p) continue;
    switch (p.name) {
      case "UID": cur.uid = p.value.trim(); break;
      case "SUMMARY": cur.summary = unescapeText(p.value); break;
      case "LOCATION": cur.location = unescapeText(p.value); break;
      case "DTSTART": cur.start = parseIcsDate(p.value, p.params) ?? undefined; break;
      case "DTEND": cur.end = parseIcsDate(p.value, p.params); break;
      case "DURATION": cur.durationMin = parseDuration(p.value); break;
      case "STATUS": cur.cancelled = p.value.trim().toUpperCase() === "CANCELLED"; break;
      case "RECURRENCE-ID": cur.recurrenceId = parseIcsDate(p.value, p.params); break;
      case "EXDATE":
        for (const v of p.value.split(",")) {
          const d = parseIcsDate(v, p.params);
          if (d) cur.exdates!.push(d);
        }
        break;
      case "RRULE":
        cur.rrule = Object.fromEntries(p.value.split(";").map((kv) => kv.split("=") as [string, string]).map(([k, v]) => [k.toUpperCase(), v ?? ""]));
        break;
    }
  }
  return events;
}

const pad = (n: number) => String(n).padStart(2, "0");
const isoOf = (v: Pick<IcsDate, "y" | "m" | "d">): IsoDate => `${v.y}-${pad(v.m)}-${pad(v.d)}`;
const withDate = (v: IcsDate, date: IsoDate): IcsDate => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return { ...v, y, m, d };
};
const BYDAY: Record<string, number> = { MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6, SU: 7 };

function shiftMinutes(l: LocalDateTime, minutes: number): LocalDateTime {
  const t = l.time ?? "00:00";
  const [h, m] = t.split(":").map(Number) as [number, number];
  const total = h * 60 + m + minutes;
  const days = Math.floor(total / 1440);
  const rest = ((total % 1440) + 1440) % 1440;
  return { date: addDays(l.date, days), time: `${pad(Math.floor(rest / 60))}:${pad(rest % 60)}` };
}

/** Occurrences (récurrences comprises) chevauchant la période [from, to], en heure locale. */
export function expandEvents(raw: readonly RawEvent[], from: IsoDate, to: IsoDate, toLocal: ToLocal): CalendarEvent[] {
  // Occurrences remplacées (RECURRENCE-ID), comparées en date locale (gère un RECURRENCE-ID en UTC).
  const overridden = new Map<string, Set<string>>();
  for (const e of raw) if (e.recurrenceId) {
    const s = overridden.get(e.uid) ?? new Set();
    s.add(toLocal(e.recurrenceId).date);
    overridden.set(e.uid, s);
  }

  const out: CalendarEvent[] = [];
  const emit = (e: RawEvent, start: IcsDate) => {
    const allDay = start.kind === "date";
    const s = toLocal(start);
    let end: LocalDateTime;
    if (e.end && !e.recurrenceId && e.rrule) {
      // Durée de l'occurrence = durée de l'événement maître.
      const lenDays = (Date.parse(isoOf(e.end)) - Date.parse(isoOf(e.start))) / 86_400_000;
      const lenMin = lenDays * 1440 + (e.end.h * 60 + e.end.mi) - (e.start.h * 60 + e.start.mi);
      end = allDay ? { date: addDays(s.date, Math.max(1, lenDays)), time: null } : shiftMinutes(s, lenMin);
    } else if (e.end) end = toLocal(e.end);
    else if (e.durationMin !== null) end = allDay ? { date: addDays(s.date, Math.max(1, Math.round(e.durationMin / 1440))), time: null } : shiftMinutes(s, e.durationMin);
    else end = allDay ? { date: addDays(s.date, 1), time: null } : s;
    const where = e.location ? { location: e.location } : {};
    if (allDay) {
      if (s.date <= to && end.date > from) out.push({ uid: e.uid, summary: e.summary, start: { date: s.date, time: null }, end: { date: end.date, time: null }, ...where });
    } else if (s.date <= to && end.date >= from) out.push({ uid: e.uid, summary: e.summary, start: s, end, ...where });
  };

  for (const e of raw) {
    if (e.cancelled) continue;
    if (!e.rrule || e.recurrenceId) {
      emit(e, e.start);
      continue;
    }
    const freq = e.rrule.FREQ;
    if (freq !== "DAILY" && freq !== "WEEKLY") {
      emit(e, e.start);
      continue;
    }
    const interval = Math.max(1, Number(e.rrule.INTERVAL ?? 1));
    const count = e.rrule.COUNT ? Number(e.rrule.COUNT) : Infinity;
    const until = e.rrule.UNTIL ? parseIcsDate(e.rrule.UNTIL, {}) : null;
    // UNTIL en UTC (…T225959Z) : comparé en date locale.
    const untilDate = until ? (until.kind === "date" ? isoOf(until) : toLocal(until).date) : null;
    const days = e.rrule.BYDAY
      ? e.rrule.BYDAY.split(",").map((d) => BYDAY[d.replace(/^[+-]?\d+/, "")]).filter((x): x is number => x !== undefined)
      : null;
    const excluded = new Set([...e.exdates.map((x) => toLocal(x).date), ...(overridden.get(e.uid) ?? [])]);
    const first = isoOf(e.start);
    const firstMonday = addDays(first, 1 - isoWeekday(first));
    let n = 0;
    for (let i = 0, date = first; i < 3660 && n < count; i++, date = addDays(first, i)) {
      if (date > to || (untilDate && date > untilDate)) break;
      let match: boolean;
      if (freq === "DAILY") match = i % interval === 0 && (!days || days.includes(isoWeekday(date)));
      else {
        const weekIndex = Math.floor((Date.parse(date) - Date.parse(firstMonday)) / (7 * 86_400_000));
        match = weekIndex % interval === 0 && (days ? days.includes(isoWeekday(date)) : isoWeekday(date) === isoWeekday(first));
      }
      if (!match) continue;
      n += 1;
      const instance = withDate(e.start, date);
      if (excluded.has(toLocal(instance).date) || addDays(date, 1) < from) continue;
      emit(e, instance);
    }
  }
  return out;
}

function keywordRe(keywords: readonly string[]): RegExp | null {
  const words = keywords.map((k) => normalizeText(k).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).filter(Boolean);
  return words.length ? new RegExp(`\\b(${words.join("|")})\\b`) : null;
}

const toKey = (l: LocalDateTime, fallback: HHMM) => `${l.date}T${l.time ?? fallback}`;

function durationMin(e: CalendarEvent): number {
  if (e.start.time === null || e.end.time === null) return Infinity;
  return (Date.parse(`${e.end.date}T${e.end.time}:00Z`) - Date.parse(`${e.start.date}T${e.start.time}:00Z`)) / 60_000;
}

/**
 * Absences du conjoint pour un jour : premier événement d'absence chevauchant le déjeuner / le dîner.
 * Règles prudentes (dans le doute, il est présent → verrou allergie actif) : « bureau » ne vaut qu'au
 * déjeuner, un titre « à la maison » / « annulé » n'est jamais une absence, un rappel < 30 min est ignoré.
 */
export function absencesFor(
  date: IsoDate,
  events: readonly CalendarEvent[],
  keywords: readonly string[],
): { dejeuner: string | null; diner: string | null } {
  const lunchOnly = new Set(PARTNER_RULES.lunchOnlyKeywords.map((k) => normalizeText(k)));
  const allRe = keywordRe(keywords);
  const dinnerRe = keywordRe(keywords.filter((k) => !lunchOnly.has(normalizeText(k))));
  const res: { dejeuner: string | null; diner: string | null } = { dejeuner: null, diner: null };
  if (!allRe) return res;
  for (const e of events) {
    const text = normalizeText(e.summary);
    if (!allRe.test(text) || PARTNER_RULES.presentRe.test(text) || durationMin(e) < PARTNER_RULES.minEventMin) continue;
    for (const [slot, [from, to]] of [["dejeuner", PARTNER_RULES.lunchWindow], ["diner", PARTNER_RULES.dinnerWindow]] as const) {
      if (res[slot]) continue;
      if (slot === "diner" && !dinnerRe?.test(text)) continue;
      const overlaps =
        e.start.time === null
          ? e.start.date <= date && e.end.date > date
          : toKey(e.start, "00:00") < `${date}T${to}` && toKey(e.end, "23:59") > `${date}T${from}`;
      if (overlaps) res[slot] = e.summary;
    }
  }
  return res;
}

// ---------------------------------------------------------------------------------------------
// Horaires postés du conjoint
// ---------------------------------------------------------------------------------------------

export type ShiftKind = "apres_midi" | "matin" | "atelier" | "nuit" | "formation";

const SHIFT_WORDS: Record<string, ShiftKind> = { "apres midi": "apres_midi", matin: "matin", atelier: "atelier", nuit: "nuit", formation: "formation" };
const TIME = String.raw`\d{1,2}(?:h\d{0,2}|:\d{2})`;
/**
 * Le libellé doit être TOUT le titre : préfixe facultatif « poste / équipe / shift (de, du, d') »,
 * suffixe facultatif d'horaires seulement (« 13h-21h », « 6h », « (21h00 - 05h00) »).
 */
const SHIFT_RE = new RegExp(
  String.raw`^(?:(?:poste|equipe|shift)\s+(?:(?:de|du)\s+|d'\s*)?)?(apres midi|matin|atelier|nuit|formation)` +
    String.raw`(?:\s*\(?\s*(?:de\s+)?${TIME}(?:\s*(?:a|au|\/)?\s*${TIME})?\s*\)?)?$`,
);

const SHIFT_LABEL: Record<ShiftKind, string> = { apres_midi: "après-midi", matin: "matin", atelier: "atelier", nuit: "nuit", formation: "formation" };

/** Libellé de poste reconnu dans un titre d'agenda (titre entier uniquement), sinon `null`. */
export function shiftOf(summary: string): ShiftKind | null {
  const t = normalizeText(summary).replace(/[-_–—]/g, " ").replace(/\s+/g, " ").trim();
  const m = SHIFT_RE.exec(t);
  return m ? (SHIFT_WORDS[m[1]!] ?? null) : null;
}

/**
 * Signaux d'un poste : absent / présent là où il change quelque chose, `null` ailleurs.
 * Matin / atelier / nuit : présent au déjeuner si l'Athlète n'est pas au Bureau (au Bureau, la règle
 * Bureau s'applique de toute façon).
 */
export function shiftSignals(kind: ShiftKind, athleteAtOffice: boolean): Record<"dejeuner" | "diner", boolean | null> {
  switch (kind) {
    case "apres_midi": return { dejeuner: false, diner: false };
    case "matin":
    case "atelier": return { dejeuner: athleteAtOffice ? null : true, diner: null };
    case "nuit": return { dejeuner: athleteAtOffice ? null : true, diner: false };
    case "formation": return { dejeuner: false, diner: null };
  }
}

/**
 * Signaux combinés de l'agenda pour un jour (postes + mots-clés d'absence).
 * Fail-safe : dès qu'un signal dit « présent », le conjoint est présent ; absent seulement si au
 * moins un signal dit absent et aucun ne dit présent. Un poste minuté ne vaut que pour le jour où
 * il commence (« Nuit 21h-05h » ne touche pas le lendemain) ; un poste journée entière vaut pour
 * chaque jour couvert.
 */
export function agendaSignals(
  date: IsoDate,
  events: readonly CalendarEvent[],
  keywords: readonly string[],
  athleteAtOffice: boolean,
): { dejeuner: AgendaSignal | null; diner: AgendaSignal | null } {
  const absences = absencesFor(date, events, keywords);
  const res = { dejeuner: null as AgendaSignal | null, diner: null as AgendaSignal | null };
  const signals: Record<"dejeuner" | "diner", AgendaSignal[]> = { dejeuner: [], diner: [] };
  for (const slot of ["dejeuner", "diner"] as const) {
    const a = absences[slot];
    if (a) signals[slot].push({ present: false, reason: `« ${a} »` });
  }
  for (const e of events) {
    const kind = shiftOf(e.summary);
    if (!kind || durationMin(e) < PARTNER_RULES.minEventMin) continue;
    const applies = e.start.time === null ? e.start.date <= date && e.end.date > date : e.start.date === date;
    if (!applies) continue;
    const sig = shiftSignals(kind, athleteAtOffice);
    for (const slot of ["dejeuner", "diner"] as const) {
      const v = sig[slot];
      if (v !== null) signals[slot].push({ present: v, reason: `poste ${SHIFT_LABEL[kind]}` });
    }
  }
  for (const slot of ["dejeuner", "diner"] as const) {
    const list = signals[slot];
    res[slot] = list.find((x) => x.present) ?? list[0] ?? null;
  }
  return res;
}

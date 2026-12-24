/** Utilitaires de date/heure purs. Toutes les valeurs sont en heure locale Europe/Paris,
 *  au format `YYYY-MM-DD` et `HH:MM`. La conversion depuis un `Date` réel se fait côté serveur. */

export type IsoDate = string; // YYYY-MM-DD
export type HHMM = string; // HH:MM

export interface LocalNow {
  date: IsoDate;
  time: HHMM;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function assertIsoDate(d: string): IsoDate {
  if (!DATE_RE.test(d)) throw new Error(`Date invalide: ${d}`);
  return d;
}

export function toMinutes(t: HHMM): number {
  if (!TIME_RE.test(t)) throw new Error(`Heure invalide: ${t}`);
  const [h, m] = t.split(":").map(Number) as [number, number];
  return h * 60 + m;
}

export function fromMinutes(min: number): HHMM {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(min)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** « 8 h 20 », « 13 h ». */
export function clock(t: HHMM): string {
  const [h, m] = t.split(":");
  return `${Number(h)} h${m === "00" ? "" : ` ${m}`}`;
}

export function addDays(date: IsoDate, n: number): IsoDate {
  const d = new Date(`${assertIsoDate(date)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Jours de `from` à `to` (négatif si `to` est avant). */
export const daysBetween = (from: IsoDate, to: IsoDate): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** 1 = lundi … 7 = dimanche (ISO-8601). */
export function isoWeekday(date: IsoDate): number {
  const day = new Date(`${assertIsoDate(date)}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

/** « lundi », « mardi »… */
export const weekdayName = (date: IsoDate): string => ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"][isoWeekday(date) - 1]!;

/** Lundi de la semaine contenant `date`. */
export function weekStart(date: IsoDate): IsoDate {
  return addDays(date, 1 - isoWeekday(date));
}

/** Compare deux instants locaux (date + heure). */
export function compareLocal(a: LocalNow, b: LocalNow): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  return toMinutes(a.time) - toMinutes(b.time);
}

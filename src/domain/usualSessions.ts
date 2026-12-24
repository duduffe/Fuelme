import type { SyncEvent } from "./intervals";
import { addDays, isoWeekday, toMinutes, weekStart, type HHMM, type IsoDate, type LocalNow } from "./time";
import type { Discipline, Workout } from "./types";

/**
 * Séances habituelles (24 décembre 2026, « une fois que j'ai renseigné l'heure de mes séances, je n'ai plus besoin de
 * réfléchir ») : confirmées une seule fois, elles donnent leur heure aux séances qui arrivent sans heure
 * d'intervals.icu, et tiennent lieu de plan quand intervals.icu ne dit rien. Fonctions pures.
 */

export const USUAL_KINDS = {
  muscu: { label: "Muscu", title: "Musculation", discipline: "strength" },
  hiit: { label: "HIIT", title: "HIIT", discipline: "strength" },
  marche_course: { label: "Marche et course", title: "Marche/course", discipline: "run" },
  course: { label: "Course", title: "Course", discipline: "run" },
  velo: { label: "Vélo", title: "Vélo tranquille", discipline: "ride" },
  natation: { label: "Natation", title: "Natation", discipline: "swim" },
  marche: { label: "Marche", title: "Marche", discipline: "walk" },
} as const satisfies Record<string, { label: string; title: string; discipline: Discipline }>;
export type UsualKind = keyof typeof USUAL_KINDS;
export const USUAL_KIND_KEYS = Object.keys(USUAL_KINDS) as [UsualKind, ...UsualKind[]];

export interface UsualSession {
  /** 1 = lundi … 7 = dimanche. */
  weekday: number;
  kind: UsualKind;
  time: HHMM;
  durationMin: number;
  /** Premier jour où elle a lieu (la piscine ne commence qu'en mars) ; `null` : toute l'année. */
  from: IsoDate | null;
}

/** La semaine de l'Athlète : muscu lundi et mardi, HIIT jeudi matin, le reste à l'heure qui va avec ses repas. */
export const DEFAULT_USUAL_SESSIONS: readonly UsualSession[] = [
  { weekday: 1, kind: "muscu", time: "12:30", durationMin: 40, from: null },
  { weekday: 2, kind: "muscu", time: "12:30", durationMin: 40, from: null },
  { weekday: 3, kind: "marche_course", time: "12:00", durationMin: 75, from: null },
  { weekday: 4, kind: "hiit", time: "07:45", durationMin: 20, from: null },
  { weekday: 4, kind: "natation", time: "18:00", durationMin: 40, from: "2027-03-04" },
  { weekday: 5, kind: "velo", time: "12:00", durationMin: 75, from: null },
  { weekday: 7, kind: "marche", time: "11:00", durationMin: 60, from: null },
];

export const byWeekday = (a: UsualSession, b: UsualSession) => a.weekday - b.weekday || toMinutes(a.time) - toMinutes(b.time);

/** Séances habituelles d'un jour. */
export const usualOn = (items: readonly UsualSession[], date: IsoDate): UsualSession[] =>
  items.filter((i) => i.weekday === isoWeekday(date) && (i.from === null || i.from <= date)).sort(byWeekday);

const isHiit = (title: string) => /\bhiit\b/i.test(title);

const matches = (i: UsualSession, w: Pick<Workout, "discipline">) => USUAL_KINDS[i.kind].discipline === w.discipline;
const overlaps = (i: UsualSession, w: Workout) =>
  w.startTime !== null && toMinutes(i.time) < toMinutes(w.startTime) + w.durationMin && toMinutes(w.startTime) < toMinutes(i.time) + i.durationMin;

/**
 * Donne son heure habituelle à chaque séance prévue sans heure ni moment choisi : d'abord la même discipline ce jour-là,
 * sinon le créneau du jour s'il est libre (le mercredi midi reste le mercredi midi, que ce soit course ou vélo).
 */
export function withUsualTimes(workouts: readonly Workout[], items: readonly UsualSession[]): Workout[] {
  if (items.length === 0 || !workouts.some((w) => w.startTime === null)) return [...workouts];
  const byDate = new Map<IsoDate, Workout[]>();
  for (const w of workouts) byDate.set(w.date, [...(byDate.get(w.date) ?? []), w]);
  const timeOf = new Map<string, HHMM>();
  for (const [date, day] of byDate) {
    const free = usualOn(items, date);
    if (free.length === 0) continue;
    const take = (w: Workout, i: UsualSession | undefined) => {
      if (!i) return false;
      // Une séance notée « pas faite » garde son heure affichée, mais laisse son créneau.
      if (w.status !== "skipped") free.splice(free.indexOf(i), 1);
      if (w.startTime === null) timeOf.set(w.id, i.time);
      return true;
    };
    // Même discipline d'abord : les séances déjà à l'heure prennent leur créneau, le HIIT celui du HIIT.
    const rest = [...day].sort((a, b) => Number(isHiit(b.title)) - Number(isHiit(a.title))).filter(
      (w) => !take(w, free.find((i) => matches(i, w) && (i.kind === "hiit") === isHiit(w.title)) ?? free.find((i) => matches(i, w))),
    );
    for (const w of rest) if (w.startTime === null) take(w, free.find((i) => !day.some((o) => overlaps(i, o))));
  }
  return workouts.map((w) => {
    const time = timeOf.get(w.id);
    return time && w.startTime === null && !w.timingOverride && w.status !== "completed" ? { ...w, startTime: time } : w;
  });
}

export const HABIT_PREFIX = "habit:";
export const habitId = (date: IsoDate, kind: UsualKind) => `${HABIT_PREFIX}${date}:${kind}`;
export const isHabit = (eventId: string | null) => eventId?.startsWith(HABIT_PREFIX) ?? false;

/** Séance habituelle sous la forme d'une séance planifiée : elle suit ensuite le même chemin que les autres. */
export const habitEvent = (date: IsoDate, i: UsualSession): SyncEvent => ({
  id: habitId(date, i.kind), date, startTime: i.time, title: USUAL_KINDS[i.kind].title, description: null,
  discipline: USUAL_KINDS[i.kind].discipline, durationMin: i.durationMin, load: null,
});

/** Une séance connue : prévue dans intervals.icu, ou faite sans avoir été prévue. */
export interface KnownSession {
  date: IsoDate;
  discipline: Discipline;
  title: string;
  durationMin: number;
  isRace?: boolean;
  commute?: boolean;
}

/** Une séance faite un autre jour compte si elle dure au moins 60 % de l'habituelle. */
const MOVED_MIN_RATIO = 0.6;

/**
 * Séances habituelles à ajouter, d'aujourd'hui à `to`. intervals.icu garde le dernier mot :
 * - une discipline qu'il prévoit n'est jamais ajoutée tant qu'il a quelque chose de prévu plus loin (un jour sans
 *   séance est alors un choix) ;
 * - au-delà de sa dernière séance prévue, l'habitude prend le relais, sans dépasser le nombre habituel de la semaine ;
 * - une séance déjà faite ou prévue un autre jour de la semaine n'est pas ajoutée une seconde fois.
 */
export function habitEvents(input: {
  items: readonly UsualSession[];
  now: LocalNow;
  to: IsoDate;
  planned: readonly KnownSession[];
  unplannedDone: readonly KnownSession[];
  /** Jours sans séance habituelle : vacances, déplacement. */
  skip: (date: IsoDate) => boolean;
  /** Séances habituelles déjà en place (identifiants) : celle d'aujourd'hui reste après son heure. */
  existing: ReadonlySet<string>;
}): SyncEvent[] {
  const { items, now } = input;
  const planned = input.planned.filter((p) => !p.isRace);
  const horizon = planned.reduce((max, p) => (p.date > max ? p.date : max), "");
  const plannedDisciplines = new Set(planned.map((p) => p.discipline));
  const out: SyncEvent[] = [];
  for (let monday = weekStart(now.date); monday <= input.to; monday = addDays(monday, 7)) {
    const sunday = addDays(monday, 6);
    const inWeek = (d: IsoDate) => d >= monday && d <= sunday;
    const week = Array.from({ length: 7 }, (_, k) => addDays(monday, k)).flatMap((date) => usualOn(items, date).map((i) => ({ date, i })));
    for (const discipline of new Set(week.map((x) => USUAL_KINDS[x.i.kind].discipline))) {
      const same = week.filter((x) => USUAL_KINDS[x.i.kind].discipline === discipline);
      const usualDays = new Set(same.map((x) => x.date));
      const minutes = Math.min(...same.map((x) => x.i.durationMin));
      const already = planned.filter((p) => p.discipline === discipline && inWeek(p.date)).length;
      const moved = input.unplannedDone.filter(
        (d) => d.discipline === discipline && inWeek(d.date) && !usualDays.has(d.date) && !d.commute && d.durationMin >= MOVED_MIN_RATIO * minutes,
      ).length;
      // Les séances des jours passés comptent dans le nombre habituel : seules celles qui restent sont ajoutées.
      const open = same.filter(({ date, i }) =>
        date >= now.date && date <= input.to && !input.skip(date) &&
        (date > now.date || toMinutes(i.time) > toMinutes(now.time) || input.existing.has(habitId(date, i.kind))) &&
        (date > horizon || !plannedDisciplines.has(discipline)) &&
        !planned.some((p) => p.date === date && p.discipline === discipline),
      );
      const room = Math.max(0, same.length - already - moved);
      // Trop de séances ouvertes pour la place : les dernières de la semaine restent (les premières ont été avancées).
      out.push(...open.slice(Math.max(0, open.length - room)).map(({ date, i }) => habitEvent(date, i)));
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.startTime ?? "").localeCompare(b.startTime ?? ""));
}

/** Contrôle à l'enregistrement : même séance deux fois le même jour, ou deux séances qui se chevauchent. */
export function usualSessionsError(items: readonly UsualSession[]): string | null {
  const DAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
  const sorted = [...items].sort(byWeekday);
  for (let k = 1; k < sorted.length; k++) {
    const a = sorted[k - 1]!;
    const b = sorted[k]!;
    if (a.weekday !== b.weekday) continue;
    if (toMinutes(b.time) < toMinutes(a.time) + a.durationMin)
      return `${DAYS[a.weekday - 1]} : ${USUAL_KINDS[a.kind].label.toLowerCase()} et ${USUAL_KINDS[b.kind].label.toLowerCase()} se chevauchent.`;
  }
  const seen = new Set<string>();
  for (const i of items) {
    const key = `${i.weekday}:${i.kind}`;
    if (seen.has(key)) return `${DAYS[i.weekday - 1]} : ${USUAL_KINDS[i.kind].label.toLowerCase()} est notée deux fois.`;
    seen.add(key);
  }
  return null;
}

import { addDays, type IsoDate } from "./time";

/**
 * Mode vacances (Athlète, 22 décembre 2026) : quelques jours avec des repères simples. Pas de menu, de courses ni de
 * batch, pas de déficit, et les séries sont en pause : un jour de vacances ne casse rien et n'use aucun joker.
 */
export interface Vacation {
  id: string;
  from: IsoDate;
  /** Dernier jour, inclus. */
  to: IsoDate;
}

export const VACATION_RULES = {
  maxDays: 60,
  /** On peut les noter après coup (partie sans prévenir). */
  maxLateDays: 14,
  /** Oubliées après ce délai : les séries se relisent sur un an. */
  keepDays: 400,
} as const;

/** Repères des vacances : rien à peser, rien à cocher. */
export const VACATION_TIPS: readonly string[] = [
  "Une belle portion de protéines à chaque repas, petit-déjeuner compris",
  "Des légumes ou des crudités au déjeuner et au dîner",
  "Des féculents à ta faim, un peu plus les jours de séance",
  "De l'eau, surtout s'il fait chaud ou si tu bouges",
  "Le reste, c'est du plaisir : rien à compenser",
];

const days = (from: IsoDate, to: IsoDate) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000) + 1;

/** Vacances en cours à cette date, sinon `null`. */
export const vacationOn = <T extends Pick<Vacation, "from" | "to">>(list: readonly T[], date: IsoDate): T | null => list.find((v) => v.from <= date && date <= v.to) ?? null;

/**
 * Vacances qui ont pris le dimanche du batch : premier jour de cette semaine (son lundi, `week`) où l'on est là. Le frigo
 * est vide : les courses se font ce jour-là et la semaine se cuisine au jour le jour, sans batch. `null` : rien à changer.
 */
export function backInWeek(list: readonly Pick<Vacation, "from" | "to">[], week: IsoDate): IsoDate | null {
  if (!vacationOn(list, addDays(week, -1))) return null;
  return Array.from({ length: 7 }, (_, i) => addDays(week, i)).find((d) => !vacationOn(list, d)) ?? null;
}

export function validateVacation(from: IsoDate, to: IsoDate, today: IsoDate): string | null {
  if (to < from) return "La date de fin doit suivre la date de début";
  if (days(from, to) > VACATION_RULES.maxDays) return `Pas plus de ${VACATION_RULES.maxDays} jours à la fois`;
  if (from < addDays(today, -VACATION_RULES.maxLateDays)) return `Au plus ${VACATION_RULES.maxLateDays} jours en arrière`;
  return null;
}

/** Ajoute des vacances ; deux périodes qui se touchent ou se chevauchent n'en font qu'une. */
export function addVacation(list: readonly Vacation[], v: Vacation, today: IsoDate): Vacation[] {
  const kept = list.filter((x) => x.to >= addDays(today, -VACATION_RULES.keepDays));
  const touches = (x: Vacation) => x.from <= addDays(v.to, 1) && x.to >= addDays(v.from, -1);
  const merged = kept.filter(touches).reduce((a, x) => ({ ...a, from: x.from < a.from ? x.from : a.from, to: x.to > a.to ? x.to : a.to }), v);
  return [...kept.filter((x) => !touches(x)), merged].sort((a, b) => a.from.localeCompare(b.from));
}

/** « Je suis rentrée » : les vacances en cours s'arrêtent la veille (retirées si elles commençaient aujourd'hui). */
export const endVacation = (list: readonly Vacation[], today: IsoDate): Vacation[] =>
  list.flatMap((v) => (vacationOn([v], today) ? (v.from < today ? [{ ...v, to: addDays(today, -1) }] : []) : [v]));

/** Objectif de la semaine ramené aux jours hors vacances ; 0 : rien à tenir cette semaine. */
export const scaledTarget = (target: number, openDays: number): number => Math.ceil((target * openDays) / 7);

import { addDays, clock, compareLocal, weekStart, type IsoDate, type LocalNow } from "./time";

/**
 * Repères « quand » et « quoi faire » des pages Menu, Courses et Batch (fonctions pures, date injectée).
 */

/**
 * Le rythme de la semaine (Athlète, 24 décembre 2026 : ne plus rien avoir à décider), compté depuis son lundi : le menu
 * se fait le vendredi soir, les courses le samedi, le batch le dimanche.
 */
export const WEEK_RHYTHM = {
  menu: { daysBefore: 3, time: "18:00" },
  shopping: { daysBefore: 2, time: "10:00" },
  batch: { daysBefore: 1, time: "14:30" },
} as const;
export type WeekMoment = keyof typeof WEEK_RHYTHM;

/** Semaine à venir dont le menu n'est pas encore fait : l'appli s'en charge le vendredi soir. */
export const menuComing = (week: IsoDate, today: IsoDate): boolean => today <= addDays(week, -WEEK_RHYTHM.menu.daysBefore);

/** Ce moment est-il passé, pour la semaine qui commence le lundi `week` ? */
export const weekMomentPassed = (week: IsoDate, what: WeekMoment, now: LocalNow): boolean =>
  compareLocal({ date: addDays(week, -WEEK_RHYTHM[what].daysBefore), time: WEEK_RHYTHM[what].time }, now) <= 0;

const DAY_MS = 86_400_000;
const daysBetween = (a: IsoDate, b: IsoDate) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

/** Écart en semaines entre la semaine affichée et celle d'aujourd'hui (0 = cette semaine, 1 = la prochaine). */
export const weekOffset = (week: IsoDate, today: IsoDate) => Math.round(daysBetween(weekStart(today), weekStart(week)) / 7);

/** Nom parlant de la semaine affichée par rapport à aujourd'hui. */
export function weekName(week: IsoDate, today: IsoDate): string {
  const n = weekOffset(week, today);
  if (n === 0) return "Cette semaine";
  if (n === 1) return "Semaine prochaine";
  if (n === -1) return "Semaine dernière";
  return n > 0 ? `Dans ${n} semaines` : `Il y a ${-n} semaines`;
}

/** Nom parlant d'un jour par rapport à aujourd'hui (`null` au-delà d'hier / demain). */
export function dayName(date: IsoDate, today: IsoDate): string | null {
  const n = daysBetween(today, date);
  return n === 0 ? "Aujourd'hui" : n === 1 ? "Demain" : n === -1 ? "Hier" : null;
}

export type WeekStepId = "menu" | "courses" | "batch";
export interface WeekStep {
  id: WeekStepId;
  n: number;
  label: string;
  /** `done` : fait ; `todo` : à faire maintenant ; `later` : pas encore possible ou pas encore le moment. */
  state: "done" | "todo" | "later";
}

export interface WeekProgress {
  /** Le menu de la semaine existe. */
  hasMenu: boolean;
  /** Articles restant à acheter (hors placard, maison, chariot, pas trouvé). */
  toBuy: number;
  /** Rien à cuire au batch cette semaine. */
  batchEmpty?: boolean;
}

/**
 * Les trois étapes d'une semaine, dans l'ordre : 1 Menu, 2 Courses, 3 Batch (la veille du lundi).
 * Une seule étape est « à faire » à la fois ; la suite du parcours est le quotidien (onglet Jour).
 */
export function weekSteps(p: WeekProgress, week: IsoDate, today: IsoDate): { steps: WeekStep[]; hint: string } {
  const batchDay = addDays(week, -1);
  const shopped = p.hasMenu && p.toBuy === 0;
  const batchPast = today > batchDay;
  const state = (done: boolean, ready: boolean): WeekStep["state"] => (done ? "done" : ready ? "todo" : "later");
  const menu = state(p.hasMenu, !menuComing(week, today));
  const courses = state(shopped || (p.hasMenu && batchPast), p.hasMenu);
  const batch = state(p.hasMenu && (batchPast || !!p.batchEmpty), p.hasMenu && (shopped || today >= batchDay));
  const steps: WeekStep[] = [
    { id: "menu", n: 1, label: "Menu", state: menu },
    { id: "courses", n: 2, label: "Courses", state: courses },
    { id: "batch", n: 3, label: "Batch", state: batch },
  ];
  const hint = !p.hasMenu
    ? menuComing(week, today) ? `Rien à faire : ce menu se fera tout seul vendredi à ${clock(WEEK_RHYTHM.menu.time)}.` : "Commence par générer le menu : les courses et le batch en découlent."
    : courses === "todo"
      ? `Menu prêt. Ensuite : les courses (${p.toBuy} article${p.toBuy > 1 ? "s" : ""} à acheter).`
      : batch === "todo"
        ? today === batchDay ? "Courses faites. Aujourd'hui : le batch." : "Courses faites. Ensuite : le batch, la veille du lundi."
        : "Tout est prêt : le quotidien se suit dans l'onglet Jour.";
  return { steps, hint };
}

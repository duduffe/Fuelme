import { addDays, weekStart, type IsoDate } from "./time";

/**
 * Repères « quand » et « quoi faire » des pages Menu, Courses et Batch (fonctions pures, date injectée).
 */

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
  const menu = state(p.hasMenu, true);
  const courses = state(shopped || (p.hasMenu && batchPast), p.hasMenu);
  const batch = state(p.hasMenu && (batchPast || !!p.batchEmpty), p.hasMenu && (shopped || today >= batchDay));
  const steps: WeekStep[] = [
    { id: "menu", n: 1, label: "Menu", state: menu },
    { id: "courses", n: 2, label: "Courses", state: courses },
    { id: "batch", n: 3, label: "Batch", state: batch },
  ];
  const hint = !p.hasMenu
    ? "Commence par générer le menu : les courses et le batch en découlent."
    : courses === "todo"
      ? `Menu prêt. Ensuite : les courses (${p.toBuy} article${p.toBuy > 1 ? "s" : ""} à acheter).`
      : batch === "todo"
        ? today === batchDay ? "Courses faites. Aujourd'hui : le batch." : "Courses faites. Ensuite : le batch, la veille du lundi."
        : "Tout est prêt : le quotidien se suit dans l'onglet Jour.";
  return { steps, hint };
}

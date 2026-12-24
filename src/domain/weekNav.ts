import { addDays, clock, compareLocal, daysBetween, isoWeekday, weekdayName, weekStart, type HHMM, type IsoDate, type LocalNow } from "./time";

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

/** Heures des courses du week-end, dans l'ordre : la suivante quand une séance tombe au même moment. Le dimanche, le supermarché ferme à 13 h. */
export const shoppingTimes = (date: IsoDate): readonly HHMM[] => [WEEK_RHYTHM.shopping.time, ...(isoWeekday(date) === 7 ? ["11:30", "09:00"] : ["14:00", "16:00"])];
export const BATCH_TIMES: readonly HHMM[] = [WEEK_RHYTHM.batch.time, "10:00", "17:00"];
/** Durée comptée pour les courses, trajets compris (min) : tous les magasins le samedi, le supermarché seul un autre jour. */
export const SHOPPING_MIN = 120;
export const ONE_STORE_MIN = 75;
export const shoppingMin = (date: IsoDate): number => (isoWeekday(date) === 6 ? SHOPPING_MIN : ONE_STORE_MIN);

/** Semaine préparée ce jour-là : le week-end, celle qui vient ; un jour de semaine, celle en cours. */
export const weekToPrepare = (date: IsoDate): IsoDate => addDays(weekStart(date), isoWeekday(date) >= 6 ? 7 : 0);

/** Semaine à venir dont le menu n'est pas encore fait : l'appli s'en charge le vendredi soir. */
export const menuComing = (week: IsoDate, today: IsoDate): boolean => today <= addDays(week, -WEEK_RHYTHM.menu.daysBefore);

/** Ce moment est-il passé, pour la semaine qui commence le lundi `week` ? */
export const weekMomentPassed = (week: IsoDate, what: WeekMoment, now: LocalNow): boolean =>
  compareLocal({ date: addDays(week, -WEEK_RHYTHM[what].daysBefore), time: WEEK_RHYTHM[what].time }, now) <= 0;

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
  /** Le batch est fini : les courses l'étaient donc aussi. */
  batchDone?: boolean;
  /** Batch passé à un autre moment (« Un imprévu ? »), pas encore fait. */
  moved?: { date: IsoDate; time: HHMM } | null;
  /** Son jour est passé sans qu'il soit noté, et il peut encore se replacer. */
  batchUnsure?: boolean;
  /** Ce que le batch a laissé au mercredi, pas encore cuit : ce jour-là. */
  left?: IsoDate | null;
}

/**
 * Les trois étapes d'une semaine, dans l'ordre : 1 Menu, 2 Courses, 3 Batch (la veille du lundi, sauf s'il a été déplacé).
 * Une seule étape est « à faire » à la fois ; la suite du parcours est le quotidien (onglet Jour).
 */
export function weekSteps(p: WeekProgress, week: IsoDate, today: IsoDate): { steps: WeekStep[]; hint: string } {
  const sunday = addDays(week, -1);
  const batchDay = p.moved?.date ?? sunday;
  const batchAt = clock(p.moved?.time ?? WEEK_RHYTHM.batch.time);
  const shopped = p.hasMenu && (p.toBuy === 0 || !!p.batchDone);
  const batchPast = today > batchDay;
  const state = (done: boolean, ready: boolean): WeekStep["state"] => (done ? "done" : ready ? "todo" : "later");
  const menu = state(p.hasMenu, !menuComing(week, today));
  const courses = state(shopped || (p.hasMenu && today > sunday), p.hasMenu);
  const cooked = state(p.hasMenu && ((batchPast && !p.batchUnsure) || !!p.batchEmpty || !!p.batchDone), p.hasMenu && (shopped || today >= batchDay));
  const left = cooked === "done" && p.left && today <= addDays(week, 6) ? p.left : null;
  const batch = left && today >= left ? "todo" : cooked;
  const steps: WeekStep[] = [
    { id: "menu", n: 1, label: "Menu", state: menu },
    { id: "courses", n: 2, label: "Courses", state: courses },
    { id: "batch", n: 3, label: "Batch", state: batch },
  ];
  const hint = !p.hasMenu
    ? menuComing(week, today) ? `Rien à faire : ce menu se fera tout seul vendredi à ${clock(WEEK_RHYTHM.menu.time)}.` : "Commence par générer le menu : les courses et le batch en découlent."
    : courses === "todo"
      ? `Menu prêt. Ensuite : les courses (${p.toBuy} article${p.toBuy > 1 ? "s" : ""} à acheter).`
      : left
        ? today < left ? `Batch fait. La suite, ${weekdayName(left)} soir.` : `Reste la suite du batch${today === left ? ", ce soir" : ""}.`
      : batch === "todo"
        ? batchPast ? `Reste à noter : le batch de ${weekdayName(batchDay)}.` : today === batchDay ? `Courses faites. Aujourd'hui${p.moved ? ` à ${batchAt}` : ""} : le batch.` : `Courses faites. Ensuite : le batch, ${weekdayName(batchDay)} à ${batchAt}.`
        : "Tout est prêt : le quotidien se suit dans l'onglet Jour.";
  return { steps, hint };
}

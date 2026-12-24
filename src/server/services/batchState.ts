import type { BatchMove } from "@/domain/batchMove";
import { freezeFrom } from "@/domain/shopping";
import { usualBatchDay } from "@/domain/storage";
import { addDays, weekStart, type IsoDate } from "@/domain/time";
import { backInWeek } from "@/domain/vacation";
import { WEEK_RHYTHM } from "@/domain/weekNav";
import type { Db } from "../db/client";
import { getSetting } from "../db/settings";
import { isVacation, loadVacations } from "../vacations";

/** Où en est le batch d'une semaine, sans la lire en entier. */
export const batchDone = (db: Db, week: IsoDate): boolean => (getSetting(db, "batch_done_week") ?? "") >= week;

/** Batch passé à un autre moment (« Un imprévu ? »), tant qu'il n'est pas fait. */
export function movedBatch(db: Db, week: IsoDate): BatchMove | null {
  const m = getSetting(db, "batch_moved");
  return m?.week === week && !batchDone(db, week) ? m : null;
}

/** Semaine sans batch : les vacances ont pris son dimanche, et il n'a été ni fait ni replacé. Rend le jour du retour. */
export function backOn(db: Db, week: IsoDate): IsoDate | null {
  if (batchDone(db, week) || getSetting(db, "batch_moved")?.week === week) return null;
  return backInWeek(loadVacations(db), week);
}

const saturdayBefore = (week: IsoDate): IsoDate => addDays(week, -WEEK_RHYTHM.shopping.daysBefore);

/** Jour des courses de cette semaine : le samedi, ou le jour du retour quand les vacances l'ont pris. */
export function shoppingDay(db: Db, week: IsoDate): IsoDate {
  const [saturday, sunday] = [saturdayBefore(week), usualBatchDay(week)];
  return backOn(db, week) ?? (isVacation(db, saturday) && !isVacation(db, sunday) ? sunday : saturday);
}

export const shoppingClosed = (db: Db, week: IsoDate): boolean => (getSetting(db, "shopping_done_week") ?? "") >= week;

/** Le samedi est pris, ou passé sans courses : tout s'achète au supermarché, les autres magasins sont fermés ou trop loin. */
export function oneStore(db: Db, week: IsoDate, today: IsoDate): boolean {
  const saturday = saturdayBefore(week);
  return shoppingDay(db, week) !== saturday || (today > saturday && !shoppingClosed(db, week));
}

/** Les courses de la semaine tombent ce jour-là, en semaine : retour de vacances, ou batch déplacé avant qu'elles soient faites. */
export function weekdayTrip(db: Db, date: IsoDate): boolean {
  const week = weekStart(date);
  return backOn(db, week) === date || (date <= (movedBatch(db, week)?.date ?? "") && !shoppingClosed(db, week));
}

/** Premier jour de cette semaine dont la viande fraîche a été congelée en rentrant des courses. */
export const frozenFrom = (db: Db, week: IsoDate): IsoDate => freezeFrom(backOn(db, week) ?? saturdayBefore(week));

/**
 * Le jour où le batch de cette semaine a lieu, ou a eu lieu : le dimanche d'avant, sauf s'il a été déplacé. Semaine sans
 * batch : son dernier jour, aucun repas n'en dépend.
 */
export function batchDay(db: Db, week: IsoDate): IsoDate {
  const m = getSetting(db, "batch_moved");
  if (m?.week === week) return m.date;
  return backOn(db, week) ? addDays(week, 6) : usualBatchDay(week);
}

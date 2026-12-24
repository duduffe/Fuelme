import type { BatchMove } from "@/domain/batchMove";
import { usualBatchDay } from "@/domain/storage";
import type { IsoDate } from "@/domain/time";
import type { Db } from "../db/client";
import { getSetting } from "../db/settings";

/** Où en est le batch d'une semaine, sans la lire en entier. */
export const batchDone = (db: Db, week: IsoDate): boolean => (getSetting(db, "batch_done_week") ?? "") >= week;

/** Batch passé à un autre moment (« Un imprévu ? »), tant qu'il n'est pas fait. */
export function movedBatch(db: Db, week: IsoDate): BatchMove | null {
  const m = getSetting(db, "batch_moved");
  return m?.week === week && !batchDone(db, week) ? m : null;
}

/** Le jour où le batch de cette semaine a lieu, ou a eu lieu : le dimanche d'avant, sauf s'il a été déplacé. */
export function batchDay(db: Db, week: IsoDate): IsoDate {
  const m = getSetting(db, "batch_moved");
  return m?.week === week ? m.date : usualBatchDay(week);
}

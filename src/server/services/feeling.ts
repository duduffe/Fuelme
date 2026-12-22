import { and, gte, lte } from "drizzle-orm";
import { feelingAdvice, type Feeling, type FeelingDay } from "@/domain/feeling";
import { addDays, type IsoDate } from "@/domain/time";
import type { Db } from "../db/client";
import { dailyFeelings } from "../db/schema";
import { getSetting } from "../db/settings";

/** Réponses du jour et des 14 jours d'avant : de quoi relire une pause de 7 jours déclenchée par 7 jours de réponses. */
export const listFeelings = (db: Db, date: IsoDate): FeelingDay[] =>
  db.select({ date: dailyFeelings.date, feeling: dailyFeelings.feeling }).from(dailyFeelings)
    .where(and(gte(dailyFeelings.date, addDays(date, -14)), lte(dailyFeelings.date, date))).orderBy(dailyFeelings.date).all();

export function saveFeeling(db: Db, date: IsoDate, feeling: Feeling | null): void {
  if (feeling === null) return void db.delete(dailyFeelings).where(and(gte(dailyFeelings.date, date), lte(dailyFeelings.date, date))).run();
  db.insert(dailyFeelings).values({ date, feeling }).onConflictDoUpdate({ target: dailyFeelings.date, set: { feeling, updatedAt: new Date().toISOString() } }).run();
}

export function loadFeeling(db: Db, date: IsoDate): { today: Feeling | null; answers: FeelingDay[]; advice: string[] } {
  const answers = listFeelings(db, date);
  return { today: answers.find((f) => f.date === date)?.feeling ?? null, answers, advice: feelingAdvice(answers, date, getSetting(db, "body_goal").mode === "affiner") };
}

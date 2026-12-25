import { EVENING_RULES } from "@/domain/evening";
import { tripTime } from "@/domain/steps";
import { addDays, isoWeekday, toMinutes, type IsoDate, type LocalNow } from "@/domain/time";
import { MEAL_SLOTS, type MealSlot } from "@/domain/types";
import { SHOPPING_MIN } from "@/domain/weekNav";
import type { Db } from "../db/client";
import { getSetting } from "../db/settings";
import { loadDayPlan } from "../plan";
import { backOn } from "./batchState";

/**
 * Le retour de vacances sans y penser (Athlète, 24 décembre 2026) : le frigo est vide. Ce qui se mange avant la fin des
 * courses de ce jour-là s'achète en rentrant, le dîner sort du placard, et la semaine se cuisine au jour le jour.
 */
export interface EmptyFridge {
  /** Le jour du retour, celui des courses. */
  date: IsoDate;
  /** Ses repas à préparer avant d'avoir de quoi cuisiner. */
  slots: ReadonlySet<MealSlot>;
}

export function emptyFridge(db: Db, week: IsoDate, now: LocalNow): EmptyFridge | null {
  const date = backOn(db, week);
  if (!date) return null;
  const plan = loadDayPlan(db, date, now);
  const homeAt = { ...EVENING_RULES, ...getSetting(db, "evening_kitchen") }.officeHomeAt;
  // Les courses, puis le temps de cuisiner.
  const ready = toMinutes(tripTime(plan, homeAt)) + SHOPPING_MIN;
  const time = (slot: MealSlot) => toMinutes(plan.intakes.find((i) => i.kind === slot)?.time ?? "00:00");
  return { date, slots: new Set(MEAL_SLOTS.filter((s) => time(s) <= ready)) };
}

/** Retour un samedi ou un dimanche : les courses de la semaine qui vient couvrent aussi cette fin de week-end. */
export function backThisWeekend(db: Db, week: IsoDate, now: LocalNow): EmptyFridge | null {
  const before = emptyFridge(db, addDays(week, -7), now);
  return before && isoWeekday(before.date) >= 6 ? before : null;
}

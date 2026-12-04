import { bigSession, type DayPlan } from "@/domain/dayPlan";
import { hardEffortsOf, mealWindows, type HardEffort, type MealWindow } from "@/domain/riche";
import { addDays, type IsoDate, type LocalNow } from "@/domain/time";
import { MEAL_SLOTS, type MealSlot } from "@/domain/types";
import type { Db } from "./db/client";
import { loadDayPlan } from "./plan";

/** Efforts durs d'un plan du jour (compétition, VO2max, grosse séance du Jour Rouge). */
export const hardEffortsOfPlan = (p: DayPlan): HardEffort[] => hardEffortsOf(p.date, p.sessions, bigSession(p.sessions, p.classification.color));

/**
 * Fenêtres Riché des repas des jours `plans` (clé `date#slot`) : séance dure dans les 24 h,
 * compétition dans les 48 h. Les efforts des deux jours suivants sont chargés en plus.
 */
export function richeWindows(db: Db, plans: readonly DayPlan[], now: LocalNow): Map<string, MealWindow> {
  if (plans.length === 0) return new Map();
  const last = plans.map((p) => p.date).sort().at(-1)!;
  const after = [1, 2].map((n) => loadDayPlan(db, addDays(last, n), now));
  const meals = plans.flatMap((p) =>
    p.intakes.filter((i) => (MEAL_SLOTS as readonly string[]).includes(i.kind)).map((i) => ({ date: p.date, slot: i.kind as MealSlot, time: i.time })),
  );
  return mealWindows(meals, [...plans, ...after].flatMap(hardEffortsOfPlan));
}

/** Fenêtres Riché d'un jour, par créneau. */
export function richeDay(windows: ReadonlyMap<string, MealWindow>, date: IsoDate) {
  const pick = (k: keyof MealWindow) =>
    Object.fromEntries(MEAL_SLOTS.flatMap((s) => (windows.get(`${date}#${s}`)?.[k] ? [[s, windows.get(`${date}#${s}`)![k]!]] : []))) as Partial<Record<MealSlot, string>>;
  return { preEffort: pick("preEffort"), raceSoon: pick("raceSoon") };
}

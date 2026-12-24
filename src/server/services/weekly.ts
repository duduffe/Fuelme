import { and, gte, lte } from "drizzle-orm";
import { EA_RULES } from "@/domain/constants";
import { addDays, weekStart, type IsoDate, type LocalNow } from "@/domain/time";
import { MEAL_SLOTS, type MealSlot } from "@/domain/types";
import { intakeLogKeys } from "@/domain/dayPlan";
import { weeklySummary, type SummaryDay, type WeeklySummary } from "@/domain/weeklySummary";
import type { Db } from "../db/client";
import { mealLogs } from "../db/schema";
import { loadDayPlan } from "../plan";
import { loadEaTrend } from "./ea";
import { getWeek } from "./menu";
import { loadWeekGoals } from "./motivation";
import { getRecipe } from "./recipes";
import { isVacationWeek, loadVacations } from "../vacations";
import { vacationOn } from "@/domain/vacation";

/** Jours clos résumés : du lundi de la semaine à la veille (lundi → semaine précédente complète). */
export function summaryRange(today: IsoDate): { from: IsoDate; to: IsoDate } {
  const monday = weekStart(today);
  return monday === today ? { from: addDays(monday, -7), to: addDays(monday, -1) } : { from: monday, to: addDays(today, -1) };
}

/** Bilan de la semaine pour Telegram (prises validées + plans recalculés), et menu S+1 prêt ? */
export function loadWeeklySummary(db: Db, now: LocalNow): { summary: WeeklySummary; nextWeekMenuReady: boolean | "vacances" } {
  const { from, to } = summaryRange(now.date);
  const logs = db.select().from(mealLogs).where(and(gte(mealLogs.date, from), lte(mealLogs.date, to))).all();
  const vacations = loadVacations(db);
  const days: SummaryDay[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    if (vacationOn(vacations, date)) continue;
    const dayLogs = logs.filter((l) => l.date === date);
    const logged = new Set(dayLogs.map((l) => l.slot));
    const mealProteinG = dayLogs
      .filter((l) => MEAL_SLOTS.includes(l.slot as MealSlot) && l.status !== "hors_plan")
      .reduce((s, l) => {
        // Anciens logs sans macros figées : repli sur la recette (comme l'EA).
        const snap = (l.snapshot as { macros?: { protein_g: number } | null }).macros;
        const macros = snap === undefined && l.recipeId !== null ? getRecipe(db, l.recipeId)?.macros_athlete : snap;
        return s + (macros?.protein_g ?? 0) * EA_RULES.portionFactor[l.status as keyof typeof EA_RULES.portionFactor];
      }, 0);
    const plan = loadDayPlan(db, date, now);
    const keys = intakeLogKeys(plan.intakes);
    const post = plan.intakes.map((i, k) => ({ i, key: keys[k]! })).filter((x) => x.i.postEffort);
    days.push({
      date,
      noted: dayLogs.some((l) => MEAL_SLOTS.includes(l.slot as MealSlot)),
      mealProteinG: Math.round(mealProteinG),
      postEffortPlanned: post.length > 0,
      postEffortHeld: post.length > 0 && post.every((x) => logged.has(x.key)),
    });
  }
  const ea = loadEaTrend(db, now.date);
  const next = addDays(weekStart(now.date), 7);
  return {
    summary: {
      ...weeklySummary(days, { status: ea.status, average: ea.average, previousAverage: ea.previousAverage }, loadWeekGoals(db, from, to)),
      ...(days.length === 0 ? { vacation: true } : {}),
    },
    nextWeekMenuReady: isVacationWeek(db, next) ? "vacances" : getWeek(db, next) !== null,
  };
}

import { eveningTasks, type EveningTask } from "@/domain/eveningTasks";
import { addDays, weekStart, type IsoDate } from "@/domain/time";
import type { Db } from "./db/client";
import { officeDayInfo } from "./plan";
import { athleteRecipesForDate, getWeek, recipesForDate } from "./services/menu";
import { listRecipes } from "./services/recipes";

/**
 * Tâches de cuisine du soir de `date` : dîner familial, boîte bureau de demain (plat d'assemblage),
 * portions de bases servies demain depuis le congélateur (plan de batch enregistré de la semaine).
 */
export function eveningTasksFor(db: Db, date: IsoDate): { tasks: EveningTask[]; totalMin: number } {
  const tomorrow = addDays(date, 1);
  const { frozenBases, baseTitles } = baseThawFor(db, date);
  const midweek = getWeek(db, weekStart(date))?.batch.midweek;
  const nextMidweek = getWeek(db, weekStart(tomorrow))?.batch.midweek;
  return eveningTasks({
    midweekTonight: midweek?.date === date ? midweek.items.map((m) => ({ title: m.title, grams: m.cookedG, activeMin: m.activeMin, autonomousMin: m.autonomousMin, ...(m.rounds ? { rounds: m.rounds } : {}) })) : [],
    midweekTomorrowProteins: nextMidweek?.date === tomorrow ? nextMidweek.items.filter((m) => m.protein).map((m) => m.title) : [],
    dinner: recipesForDate(db, date).diner ?? null,
    tomorrowLunch: athleteRecipesForDate(db, tomorrow).dejeuner ?? null,
    tomorrowOffice: officeDayInfo(db, tomorrow).office,
    frozenBases,
    baseTitles,
    tomorrowMeals: Object.values(athleteRecipesForDate(db, tomorrow)).filter((r) => !!r),
  });
}

/** Bases à sortir du congélateur le soir de `date` (servies demain) et titres des bases par slug. */
export function baseThawFor(db: Db, date: IsoDate): { frozenBases: { title: string; grams: number }[]; baseTitles: Map<string, string> } {
  const tomorrow = addDays(date, 1);
  const baseTitles = new Map(listRecipes(db).filter((r) => r.kind === "base").map((r) => [r.slug, r.title]));
  const week = getWeek(db, weekStart(tomorrow));
  const frozenBases = (week?.batch.dishes ?? []).flatMap((d) => {
    const g = d.base?.frozenByDate?.[tomorrow] ?? 0;
    return g > 0 ? [{ title: d.title, grams: g }] : [];
  });
  return { frozenBases, baseTitles };
}

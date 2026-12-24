import { eveningTasks, type EveningTask } from "@/domain/eveningTasks";
import { usesFreshMeat } from "@/domain/shopping";
import { mealKey } from "@/domain/storage";
import { addDays, weekStart, type IsoDate } from "@/domain/time";
import type { Db } from "./db/client";
import { getSetting } from "./db/settings";
import { officeDayInfo } from "./plan";
import { frozenFrom } from "./services/batchState";
import { athleteRecipesForDate, getWeek, recipesForDate } from "./services/menu";
import { listRecipes } from "./services/recipes";

/**
 * Tâches de cuisine du soir de `date` : dîner familial, boîte bureau de demain (plat d'assemblage),
 * portions de bases servies demain depuis le congélateur (plan de batch enregistré de la semaine).
 */
export function eveningTasksFor(db: Db, date: IsoDate): { tasks: EveningTask[]; totalMin: number } {
  const tomorrow = addDays(date, 1);
  const { frozenBases, baseTitles } = baseThawFor(db, date);
  const early = new Set(getSetting(db, "frozen_meat_meals"));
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
    tomorrowFrozenMeat: [...new Set((["dejeuner", "diner"] as const)
      .filter((slot) => tomorrow >= frozenFrom(db, weekStart(tomorrow)) || early.has(mealKey(tomorrow, slot)))
      .flatMap((slot) => { const r = recipesForDate(db, tomorrow)[slot]; return r && usesFreshMeat(r) ? [r.title] : []; }))]
      // Reste du dîner de la veille : déjà cuit, rien à décongeler.
      .filter((t) => t !== recipesForDate(db, date).diner?.title),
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

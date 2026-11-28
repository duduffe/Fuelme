import { buildConjointCard } from "@/domain/conjoint";
import { addDays, type IsoDate, type LocalNow } from "@/domain/time";
import type { Db } from "../db/client";
import { loadDayPlan } from "../plan";
import { recipesForDate } from "../services/menu";

/** Tout ce qu'il faut pour composer les messages d'une journée. */
export function loadContext(db: Db, date: IsoDate, now: LocalNow) {
  const tomorrow = addDays(date, 1);
  const plan = loadDayPlan(db, date, now);
  const tomorrowPlan = loadDayPlan(db, tomorrow, now);
  const recipes = recipesForDate(db, date);
  const tomorrowRecipes = recipesForDate(db, tomorrow);
  const card = buildConjointCard({ plan, dinner: recipes.diner ?? null, tomorrow: tomorrowRecipes });
  return { plan, tomorrowPlan, recipes, tomorrowRecipes, card };
}

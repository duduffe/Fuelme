import { buildConjointCard } from "@/domain/conjoint";
import { addDays, type IsoDate, type LocalNow } from "@/domain/time";
import type { Db } from "../db/client";
import { loadPresence } from "../partner";
import { loadDayPlan } from "../plan";
import { allergyConflicts, oilAdviceFor, recipesForDate } from "../services/menu";

/** Tout ce qu'il faut pour composer les messages et cartes d'une journée. */
export function loadContext(db: Db, date: IsoDate, now: LocalNow) {
  const tomorrow = addDays(date, 1);
  const plan = loadDayPlan(db, date, now);
  const tomorrowPlan = loadDayPlan(db, tomorrow, now);
  const recipes = recipesForDate(db, date);
  const tomorrowRecipes = recipesForDate(db, tomorrow);
  const presence = loadPresence(db, date);
  const oil = oilAdviceFor(db, date, plan);
  const allergy = allergyConflicts(db, date);
  const card = buildConjointCard({
    plan,
    dinner: recipes.diner ?? null,
    tomorrow: tomorrowRecipes,
    oil,
    partnerAtDinner: presence.diner.present,
    allergy: allergy.map((a) => ({ slot: a.slot, title: a.recipe.title })),
  });
  return { plan, tomorrowPlan, recipes, tomorrowRecipes, card, presence, oil, allergy };
}

import { gte } from "drizzle-orm";
import { tastePatch, type Taste } from "@/domain/recipeFeedback";
import type { LocalNow } from "@/domain/time";
import { MEAL_SLOTS, type MealSlot } from "@/domain/types";
import { addDays, weekStart, type IsoDate } from "@/domain/time";
import type { Db } from "../db/client";
import { weeklyMenus } from "../db/schema";
import { getWeek, slotOver } from "./menu";
import { mealLogsFor } from "./day";
import { getRecipe, setRecipeFeedback } from "./recipes";

export interface PlannedMeal {
  date: IsoDate;
  slot: MealSlot;
}

/** Repas à venir où ce plat est encore au menu. */
export function upcomingMealsOf(db: Db, recipeId: number, now: LocalNow): PlannedMeal[] {
  const weeks = db.select({ w: weeklyMenus.weekStartDate }).from(weeklyMenus).where(gte(weeklyMenus.weekStartDate, weekStart(now.date))).all().map((r) => r.w).sort();
  const loggedToday = mealLogsFor(db, now.date);
  return weeks.flatMap((w) => {
    const menu = getWeek(db, w)?.menu ?? {};
    return Array.from({ length: 7 }, (_, i) => addDays(w, i)).flatMap((date) =>
      MEAL_SLOTS.filter((slot) => menu[date]?.[slot]?.recipeId === recipeId && !slotOver(date, slot, now) && !(date === now.date && loggedToday.has(slot))).map((slot) => ({ date, slot })));
  });
}

/** Enregistre l'avis sur un plat ; `null` si la recette n'existe plus. `planned` : repas à changer après « Plus jamais ». */
export function setTaste(db: Db, recipeId: number, taste: Taste, now: LocalNow): { title: string; planned: PlannedMeal[] } | null {
  const recipe = getRecipe(db, recipeId);
  if (!recipe || recipe.kind === "base" || !setRecipeFeedback(db, recipeId, tastePatch(taste, recipe.retired ?? null))) return null;
  return { title: recipe.title, planned: taste === "jamais" ? upcomingMealsOf(db, recipeId, now) : [] };
}

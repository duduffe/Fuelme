import { buildConjointCard } from "@/domain/conjoint";
import { checkItems } from "@/domain/checklist";
import { mealKey } from "@/domain/storage";
import { addDays, type IsoDate, type LocalNow } from "@/domain/time";
import type { Db } from "../db/client";
import { eveningKitchenFor } from "../evening";
import { baseThawFor, eveningTasksFor } from "../eveningTasks";
import { loadPresence } from "../partner";
import { dinnerOutOn, mealLogsFor } from "../services/day";
import { loadTapeReminder } from "../services/body";
import { getSetting } from "../db/settings";
import { allergyConflicts, athleteRecipesForDate, loadMealPlan, oilAdviceFor, recipesForDate, servingsOn, starchSources } from "../services/menu";

/** Tout ce qu'il faut pour composer les messages et cartes d'une journée. */
export function loadContext(db: Db, date: IsoDate, now: LocalNow) {
  const tomorrow = addDays(date, 1);
  const plan = loadMealPlan(db, date, now);
  const tomorrowPlan = loadMealPlan(db, tomorrow, now);
  // Plats de l'Athlète (brief) ; plats familiaux pour la carte Conjoint (dîner, congélation).
  const family = recipesForDate(db, date);
  const recipes = athleteRecipesForDate(db, date);
  const tomorrowRecipes = recipesForDate(db, tomorrow);
  const presence = loadPresence(db, date);
  const oil = oilAdviceFor(db, date, plan);
  const dinnerOut = dinnerOutOn(db, date);
  const servings = servingsOn(db, [date, tomorrow]);
  // Resto en famille : personne ne mange le plat prévu.
  const allergy = allergyConflicts(db, date).filter((a) => a.slot !== "diner" || dinnerOut?.who !== "famille");
  const card = buildConjointCard({
    plan,
    dinner: family.diner ?? null,
    tomorrow: tomorrowRecipes,
    partnerAtDinner: presence.diner.present,
    dinnerOut: dinnerOut?.who ?? null,
    tomorrowOffice: tomorrowPlan.isOfficeDay,
    allergy: allergy.map((a) => ({ slot: a.slot, title: a.recipe.title })),
    ...baseThawFor(db, date),
    starchFrom: starchSources(db),
    serving: servings.get(mealKey(date, "diner")),
  });
  // Tâches de cuisine du soir (Athlète) et temps disponible ; rien en déplacement.
  const tonight = plan.isTravelDay ? null : { ...eveningTasksFor(db, date), minutes: eveningKitchenFor(db, date, plan).minutes };
  // Rappel de créatine (Réglages, facultatif).
  const creatine = getSetting(db, "creatine_reminder");
  const creatineG = creatine.enabled ? creatine.doseG : null;
  // Mensurations : dans le brief du jour prévu seulement, si elles ne sont pas déjà notées.
  const tape = loadTapeReminder(db, date);
  const tapeToday = tape.due && tape.slot === date;
  // Ce qui se coche depuis Telegram : prises et marche, avec leur état.
  const checks = checkItems(plan, mealLogsFor(db, date));
  return { checks, plan, tomorrowPlan, recipes, tomorrowRecipes, card, presence, oil, allergy, tonight, creatineG, tapeToday, dinnerOut, servings };
}

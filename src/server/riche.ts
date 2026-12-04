import type { DayPlan } from "@/domain/dayPlan";
import type { MealWindow } from "@/domain/riche";
import { MEAL_SLOTS, type MealSlot } from "@/domain/types";

/**
 * Repères Riché d'un jour, par créneau, tels que calculés par le plan du jour (`intake.riche`) :
 * séance dure dans les 24 h (`preEffort`), compétition dans les 48 h (`raceSoon`).
 */
export function richeDay(plan: Pick<DayPlan, "intakes">): { preEffort: Partial<Record<MealSlot, string>>; raceSoon: Partial<Record<MealSlot, string>> } {
  const pick = (k: keyof MealWindow) =>
    Object.fromEntries(
      MEAL_SLOTS.flatMap((s) => {
        const v = plan.intakes.find((i) => i.kind === s)?.riche?.[k];
        return v ? [[s, v]] : [];
      }),
    ) as Partial<Record<MealSlot, string>>;
  return { preEffort: pick("preEffort"), raceSoon: pick("raceSoon") };
}

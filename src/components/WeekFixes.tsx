import { fixMealsAction } from "@/app/menu/actions";
import { dishName } from "@/domain/plate";
import { isoWeekday } from "@/domain/time";
import type { AffectedMeal } from "@/domain/weekFixes";
import { SLOT_LABEL } from "./labels";
import { TapButton } from "./TapButton";
import { Card, formatDay } from "./ui";

/** Il manque un article, ou un plat n'a pas pu être cuisiné : les repas touchés, et un seul bouton qui les change tous. */
export function WeekFixes({ week, meals, canEdit }: { week: string; meals: readonly AffectedMeal[]; canEdit: boolean }) {
  if (!meals.length) return null;
  const names = (of: (m: AffectedMeal) => string[]) => [...new Set(meals.flatMap(of))].join(", ");
  const [missing, notCooked] = [names((m) => m.missing), names((m) => m.notCooked)];
  return (
    <Card className="border-2 border-rose-300 dark:border-rose-800">
      <h2 className="font-semibold">{[missing && `Pas trouvé : ${missing}`, notCooked && `Pas cuisiné : ${notCooked}`].filter(Boolean).join(". ")}</h2>
      <ul className="mt-1 text-sm">
        {meals.map((m) => <li key={`${m.date}-${m.slot}`}><span className="text-zinc-500">{formatDay(m.date, isoWeekday(m.date))}, {SLOT_LABEL[m.slot].toLowerCase()} :</span> {dishName(m.title)}</li>)}
      </ul>
      {canEdit && (
        <form action={fixMealsAction} className="mt-3">
          <input type="hidden" name="week" value={week} />
          <TapButton className="w-full bg-rose-700 text-base text-white">{meals.length > 1 ? `Change ces ${meals.length} repas` : "Change ce repas"}</TapButton>
        </form>
      )}
    </Card>
  );
}

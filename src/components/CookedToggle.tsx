import { setCookedDayAction, toggleCookedAction } from "@/app/batch/cookedActions";
import { TapButton } from "@/components/TapButton";
import { chip, formatDay } from "@/components/ui";
import { addDays, isoWeekday, type IsoDate } from "@/domain/time";
import { dayName } from "@/domain/weekNav";
import { COOKED_DAY_BACK } from "@/server/services/fridgeSync";
import type { CookingPart } from "@/server/services/cooked";

interface Props { week: IsoDate; recipeId: number; part: CookingPart; title: string; cookedOn: IsoDate | undefined }
const Hidden = ({ week, recipeId, part }: Pick<Props, "week" | "recipeId" | "part">) => (
  <>
    <input type="hidden" name="week" value={week} />
    <input type="hidden" name="recipe" value={recipeId} />
    <input type="hidden" name="part" value={part} />
  </>
);

/** « Cuisiné » d'un plat ou d'une base du batch (bascule). */
export function CookedToggle({ cookedOn, title, ...task }: Props) {
  return (
    <form action={toggleCookedAction}>
      <Hidden {...task} />
      <TapButton pressed={!!cookedOn} ariaLabel={`${title} : cuisiné`} className={`shrink-0 px-2 text-xs ${cookedOn ? "bg-emerald-600 text-white" : "bg-zinc-100 dark:bg-zinc-800"}`}>
        {cookedOn ? "✓ Cuisiné" : "Cuisiné"}
      </TapButton>
    </form>
  );
}

/** Jour de cuisson, à corriger si on coche après coup : la date limite en dépend. */
export function CookedDay({ cookedOn, today, title, ...task }: Props & { today: IsoDate }) {
  if (!cookedOn) return null;
  const name = (d: IsoDate) => dayName(d, today) ?? formatDay(d, isoWeekday(d));
  return (
    <details className="pb-2 text-xs">
      <summary className="flex min-h-9 cursor-pointer items-center text-emerald-700 dark:text-emerald-300">Cuisiné : {name(cookedOn).toLowerCase()} <span className="ml-1 text-zinc-400" aria-hidden>▾</span></summary>
      <form action={setCookedDayAction} aria-label={`Jour de cuisson de ${title}`} className="flex flex-wrap gap-2">
        <Hidden {...task} />
        {Array.from({ length: COOKED_DAY_BACK + 1 }, (_, i) => addDays(today, -i)).map((d) => (
          <TapButton key={d} name="day" value={d} pressed={d === cookedOn} className={`text-xs ${chip(d === cookedOn)}`}>{name(d)}</TapButton>
        ))}
      </form>
    </details>
  );
}

import Link from "next/link";
import { SLOT_LABEL } from "@/components/labels";
import { TapButton } from "@/components/TapButton";
import { Card, formatDay } from "@/components/ui";
import { isoWeekday } from "@/domain/time";
import type { AffectedMeal } from "@/domain/weekFixes";
import { swapMealAction } from "@/app/menu/actions";

/**
 * Repas à venir touchés par un article « Pas trouvé » ou un plat « Pas cuisiné » (pages Courses et
 * Batch) : « Remplacer » propose un plat sans le même problème, « Choisir » ouvre la liste filtrée.
 */
export function WeekFixes({ week, meals, canEdit }: { week: string; meals: readonly AffectedMeal[]; canEdit: boolean }) {
  if (!meals.length) return null;
  return (
    <Card className="border-2 border-rose-300 dark:border-rose-800">
      <h2 className="font-semibold">⚠️ {meals.length} repas à revoir</h2>
      <p className="text-xs text-zinc-500">
        Ils utilisent un article pas trouvé ou un plat pas cuisiné. « Remplacer » prend un plat compatible sans ce problème
        {" "}(un plat déjà cuit au batch ou une cuisson du jour, une fois le batch passé).
      </p>
      <ul className="mt-2 flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
        {meals.map((m) => (
          <li key={`${m.date}-${m.slot}`} className="py-2">
            <p className="text-sm">
              <span className="text-zinc-500">{formatDay(m.date, isoWeekday(m.date))} · {SLOT_LABEL[m.slot]}</span>
              <br />
              <Link href={`/recettes/${m.recipeId}`} className="font-medium">{m.title}</Link>
            </p>
            <p className="text-xs text-rose-700 dark:text-rose-400">
              {m.missing.length > 0 && <>Pas trouvé : {m.missing.join(", ")}</>}
              {m.missing.length > 0 && m.notCooked.length > 0 && " · "}
              {m.notCooked.length > 0 && <>Pas cuisiné : {m.notCooked.join(", ")}</>}
            </p>
            {canEdit && (
              <div className="mt-1 flex gap-2">
                <form action={swapMealAction}>
                  <input type="hidden" name="week" value={week} />
                  <input type="hidden" name="date" value={m.date} />
                  <input type="hidden" name="slot" value={m.slot} />
                  <input type="hidden" name="fix" value="1" />
                  <TapButton className="bg-rose-600 text-white">Remplacer</TapButton>
                </form>
                <Link href={`/menu/choisir?w=${week}&d=${m.date}&slot=${m.slot}&fix=1`} className="flex min-h-11 items-center rounded-xl bg-zinc-100 px-4 text-sm font-medium dark:bg-zinc-800">
                  Choisir…
                </Link>
              </div>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

import Link from "next/link";
import { adjustCookedAction, eatNowAction } from "@/app/batch/cookedActions";
import { deleteFoodAction } from "@/app/frigo/actions";
import { SLOT_LABEL } from "@/components/labels";
import { TapButton } from "@/components/TapButton";
import { Badge, formatDay } from "@/components/ui";
import type { PlannedMeal } from "@/domain/cooked";
import { formatQuantity } from "@/domain/shopping";
import { isoWeekday, type IsoDate, type LocalNow } from "@/domain/time";
import { dayName } from "@/domain/weekNav";
import { nextMainSlot } from "@/server/services/menu";
import { isDish, type ReadyFood } from "@/server/services/cooked";

const PLACE = { frigo: "au frigo", sous_vide: "sous vide au frigo" } as const;
const meals = (list: readonly PlannedMeal[], today: IsoDate) =>
  list.map((m) => `${(dayName(m.date, today) ?? formatDay(m.date, isoWeekday(m.date))).toLowerCase()} (${SLOT_LABEL[m.slot].toLowerCase()})`).join(", ");

/** Plats et bases déjà cuisinés : ce qu'il reste, jusqu'à quand, et les repas du menu qui comptent dessus. */
export function CookedList({ foods, now, eatNow }: {
  foods: readonly ReadyFood[];
  now: LocalNow;
  /** Plats à avancer au prochain repas d'aujourd'hui (ids). */
  eatNow: ReadonlySet<number>;
}) {
  const today = now.date;
  const slot = nextMainSlot(now);
  return (
    <ul>
      {foods.map((f) => {
        const dish = isDish(f);
        const title = f.recipe.title.replace(/ \(base\)$/, "");
        const short = dish && f.planned.length > f.left;
        return (
          <li key={f.id} className="border-t border-zinc-100 py-3 first:border-t-0 first:pt-0 last:pb-0 dark:border-zinc-800">
            <Link href={`/recettes/${f.recipe.id}`} className="flex items-start justify-between gap-2 font-medium leading-snug">
              <span>{title}<span className="ml-1 text-zinc-400" aria-hidden>›</span></span>
              <span className="shrink-0 text-sm tabular-nums">{dish ? `${f.left} repas` : formatQuantity(Math.max(10, Math.round(f.left / 10) * 10), "g")}</span>
            </Link>
            <p className={`mt-0.5 text-sm ${f.expired ? "font-medium text-rose-700 dark:text-rose-300" : "text-zinc-600 dark:text-zinc-400"}`}>
              {f.expired
                ? `Date dépassée : à manger avant le ${formatDay(f.until!, isoWeekday(f.until!))}`
                : f.place === "congelateur"
                  ? `au congélateur${f.until ? ` jusqu'au ${formatDay(f.until, isoWeekday(f.until))}` : ""}, à décongeler`
                  : `${PLACE[f.place]}, à manger ${f.until === today ? "aujourd'hui" : `au plus tard ${formatDay(f.until!, isoWeekday(f.until!))}`}`}
            </p>
            {f.planned.length > 0 && <p className="mt-0.5 text-xs text-zinc-500">Prévu : {meals(f.planned, today)}</p>}
            {short && <p className="mt-0.5 text-xs text-amber-800 dark:text-amber-200">⚠ {f.planned.length} repas du menu comptent dessus : il en manquera {f.planned.length - f.left}.</p>}
            {dish && f.unmarked.length > 0 && <p className="mt-0.5 text-xs text-amber-800 dark:text-amber-200">Déjà mangé {meals(f.unmarked, today)} ? Ce repas n&apos;est pas coché.</p>}
            {f.recipe.egg_status === "athlete_seule" && <p className="mt-1"><Badge tone="warn">🥚 Sans conjoint</Badge></p>}
            <div className="mt-2 flex gap-2">
              {dish ? (
                <form action={adjustCookedAction} className="flex gap-2">
                  <input type="hidden" name="id" value={f.id} />
                  <TapButton name="delta" value="-1" ariaLabel={`${title} : un repas de moins`} className="min-w-11 bg-zinc-100 dark:bg-zinc-800">−1</TapButton>
                  <TapButton name="delta" value="1" ariaLabel={`${title} : un repas de plus`} className="min-w-11 bg-zinc-100 dark:bg-zinc-800">+1</TapButton>
                </form>
              ) : (
                <form action={deleteFoodAction}>
                  <input type="hidden" name="id" value={f.id} />
                  <TapButton ariaLabel={`${title} : il n'en reste plus`} className="bg-zinc-100 dark:bg-zinc-800">Il n&apos;y en a plus</TapButton>
                </form>
              )}
              {dish && slot && eatNow.has(f.recipe.id) && (
                <form action={eatNowAction} className="flex-1">
                  <input type="hidden" name="recipe" value={f.recipe.id} />
                  <TapButton className="w-full bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900">{slot === "dejeuner" ? "Manger ce midi" : "Manger ce soir"}</TapButton>
                </form>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

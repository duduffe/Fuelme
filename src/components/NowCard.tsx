import Link from "next/link";
import { mealAction } from "@/app/day-actions";
import type { Intake } from "@/domain/dayPlan";
import { plateOf, plateSides, type PlateRecipe } from "@/domain/plate";
import { MEAL_SLOTS, type MealSlot } from "@/domain/types";
import { OffPlanSizes } from "./OffPlan";
import { TapButton } from "./TapButton";

const clock = (t: string) => t.replace(/^0/, "").replace(":", " h ");

/** « Maintenant » : la prise à prendre (en retard comprise, voir `nowIntakeIndex`), seule. Le détail reste dans la chronologie, plus bas. */
export function NowCard({ intake, date, canEdit, logKey, recipe }: {
  intake: Intake; date: string; canEdit: boolean; logKey: string; recipe?: { id: number; title: string } & NonNullable<PlateRecipe>;
}) {
  const detail = [intake.protein.value > 0 ? `${intake.protein.value} g de protéines` : null, intake.carbsG > 0 ? `${intake.carbsG} g de glucides` : null].filter(Boolean).join(" · ");
  const isMeal = MEAL_SLOTS.includes(intake.kind as MealSlot);
  const sides = isMeal ? plateSides(plateOf(intake, recipe)) : [];
  return (
    <section aria-label="Maintenant" className="rounded-2xl border-2 border-zinc-900 bg-white p-4 shadow-sm dark:border-zinc-100 dark:bg-zinc-900">
      <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Maintenant</p>
      <h2 className="mt-0.5 text-lg font-semibold leading-snug"><span className="tabular-nums">{clock(intake.time)}</span> · {intake.label}</h2>
      {recipe && <Link href={`/recettes/${recipe.id}`} className="block font-medium text-sky-700 dark:text-sky-400">{recipe.title}</Link>}
      {sides.length > 0 && <ul className="mt-1 list-disc pl-5">{sides.map((x) => <li key={x}>{x}</li>)}</ul>}
      {detail && <p className="text-sm text-zinc-600 dark:text-zinc-400">{detail}</p>}
      <div className="mt-3 flex gap-2">
        {canEdit && (
          <form action={mealAction} className="flex flex-1">
            <input type="hidden" name="date" value={date} />
            <input type="hidden" name="slot" value={logKey} />
            <TapButton name="status" value="valide" className="flex-1 bg-green-700 text-white">{isMeal ? "Mangé" : "Pris"}</TapButton>
          </form>
        )}
        <a href={`#prise-${logKey.replace("#", "-")}`} className="flex min-h-11 flex-1 items-center justify-center rounded-xl bg-zinc-100 px-3 text-sm font-medium dark:bg-zinc-800">
          Voir le détail
        </a>
      </div>
      {canEdit && isMeal && (
        <details className="group mt-1">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-center text-sm text-zinc-600 dark:text-zinc-400 [&::-webkit-details-marker]:hidden">
            J&apos;ai mangé autre chose <span aria-hidden className="ml-1 transition-transform group-open:rotate-180">▾</span>
          </summary>
          <form action={mealAction} aria-label="Autre chose que prévu">
            <input type="hidden" name="date" value={date} />
            <input type="hidden" name="slot" value={logKey} />
            <OffPlanSizes name="status" prefix="hors_plan:" />
          </form>
        </details>
      )}
    </section>
  );
}

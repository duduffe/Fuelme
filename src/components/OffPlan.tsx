import { extraAction, mealAction } from "@/app/day-actions";
import { LOGGED_LABEL, OFF_PLAN_LABEL, OFF_PLAN_SIZES, type LoggedSize, type OffPlanAdvice } from "@/domain/offPlan";
import { TapButton } from "./TapButton";
import { Card } from "./ui";

/** Léger / Normal / Copieux : la taille suffit, jamais de calories. */
export const OffPlanSizes = ({ name, prefix = "" }: { name: string; prefix?: string }) => (
  <div className="grid grid-cols-3 gap-1">
    {OFF_PLAN_SIZES.map((s) => (
      <TapButton key={s} name={name} value={`${prefix}${s}`} className="bg-zinc-100 px-1 dark:bg-zinc-800">{OFF_PLAN_LABEL[s]}</TapButton>
    ))}
  </div>
);

/** Quoi manger après un écart, sans rien compenser. */
export const OffPlanNext = ({ advice }: { advice: OffPlanAdvice }) => (
  <div role="status" className="rounded-xl bg-sky-50 p-3 text-sm text-sky-900 dark:bg-sky-950 dark:text-sky-200">
    <p className="font-semibold">{advice.next}</p>
    {advice.tips.map((t) => <p key={t} className="mt-0.5">{t}</p>)}
  </div>
);

/** Extras en dehors des repas (apéro, goûter de fête), à la fin de la chronologie du jour. */
export function ExtrasCard({ date, extras, canEdit }: {
  date: string; extras: readonly { key: string; size: LoggedSize; time: string | null; advice: OffPlanAdvice | null }[]; canEdit: boolean;
}) {
  return (
    <Card>
      <h2 className="font-semibold">🥂 Un apéro, un extra ?</h2>
      {extras.length > 0 && (
        <ul className="mt-1 flex flex-col gap-1 text-sm">
          {extras.map((e) => (
            <li key={e.key}>
              <div className="flex min-h-11 items-center justify-between gap-2">
                <span>✓ Extra {LOGGED_LABEL[e.size].toLowerCase()}{e.time && ` à ${e.time.replace(/^0/, "").replace(":", " h ")}`}</span>
                {canEdit && (
                  <form action={mealAction}>
                    <input type="hidden" name="date" value={date} />
                    <input type="hidden" name="slot" value={e.key} />
                    <TapButton name="status" value="clear" className="bg-zinc-100 dark:bg-zinc-800">Annuler</TapButton>
                  </form>
                )}
              </div>
              {e.advice && <OffPlanNext advice={e.advice} />}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <form action={extraAction} className="mt-2" aria-label="Noter un extra">
          <input type="hidden" name="date" value={date} />
          <OffPlanSizes name="size" />
        </form>
      )}
    </Card>
  );
}

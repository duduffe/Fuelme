import Link from "next/link";
import { deleteFoodAction, deletePurchaseAction } from "@/app/frigo/actions";
import { SLOT_LABEL } from "@/components/labels";
import { TapButton } from "@/components/TapButton";
import { Badge, formatDay } from "@/components/ui";
import { cutById } from "@/domain/purchases";
import type { RawFood, RawSource } from "@/domain/rawFood";
import { formatQuantity } from "@/domain/shopping";
import { isoWeekday, type IsoDate } from "@/domain/time";
import { dayName } from "@/domain/weekNav";
import type { RecipeWithId } from "@/server/services/recipes";

const amount = (f: Pick<RawSource, "quantity" | "unit">) =>
  f.quantity === null || !f.unit ? "" : f.unit === "piece" ? `× ${Math.max(1, Math.round(f.quantity))}` : formatQuantity(Math.max(10, Math.round(f.quantity / 10) * 10), f.unit);
const day = (d: IsoDate, today: IsoDate) => (dayName(d, today) ?? formatDay(d, isoWeekday(d))).toLowerCase();

/** Viande et poisson crus encore au frigo : quantité, ancienneté, repas prévu, et recettes rapides (SOS). */
export function RawList({ foods, today, ideas, editable }: {
  foods: readonly RawFood[];
  today: IsoDate;
  ideas?: (food: RawFood) => readonly RecipeWithId[];
  /** Mon frigo : boutons ✕. */
  editable?: boolean;
}) {
  return (
    <ul>
      {foods.map((f) => {
        const next = f.planned[0];
        const quick = ideas?.(f);
        return (
          <li key={`${f.label}|${f.unit}`} className="border-t border-zinc-100 py-3 first:border-t-0 first:pt-0 last:pb-0 dark:border-zinc-800">
            <p className="flex items-start justify-between gap-2 font-medium leading-snug"><span>{f.label.charAt(0).toUpperCase() + f.label.slice(1)}</span><span className="shrink-0 text-sm tabular-nums">{amount(f) || "poids à préciser"}</span></p>
            <p className="mt-0.5 text-sm text-zinc-600 dark:text-zinc-400">
              {next ? `Prévu ${day(next.date, today)} (${SLOT_LABEL[next.slot].toLowerCase()}) : ${next.title}` : "Pas encore prévu au menu"}
              {f.planned.length > 1 && `, et ${f.planned.length - 1} autre${f.planned.length > 2 ? "s" : ""} repas`}
            </p>
            {f.late && <p className="mt-0.5 text-xs text-amber-800 dark:text-amber-200">⚠ Au frigo depuis {day(f.since, today)} : à cuisiner aujourd&apos;hui ou à congeler, sauf si c&apos;est déjà fait ou si l&apos;étiquette dit plus long.</p>}
            {f.cut && cutById(f.cut)?.warning && <p className="mt-1 rounded-lg bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">⚠ {cutById(f.cut)!.warning}</p>}
            {quick && quick.length > 0 && (
              <ul className="mt-2 flex flex-col gap-1">
                {quick.map((r) => (
                  <li key={r.id}>
                    <Link href={`/recettes/${r.id}`} className="flex min-h-11 items-center justify-between gap-2 rounded-xl bg-zinc-100 px-3 text-sm dark:bg-zinc-800">
                      <span className="min-w-0 truncate">{r.title}</span>
                      {r.egg_status === "athlete_seule" && <Badge tone="warn">🥚 Sans conjoint</Badge>}
                      <span className="shrink-0 tabular-nums text-zinc-500">{r.prep_active_min + r.temps_cuisson_autonome_min} min</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {quick && quick.length === 0 && <p className="mt-0.5 text-xs text-zinc-500">Pas de recette de 35 min ou moins.</p>}
            {editable && (
              <div className="mt-2 flex flex-wrap gap-2">
                {f.sources.map((s) => (
                  <form key={`${s.kind}${s.id}`} action={s.kind === "food" ? deleteFoodAction : deletePurchaseAction}>
                    <input type="hidden" name="id" value={s.id} />
                    {s.kind === "purchase" && <input type="hidden" name="week" value={s.week} />}
                    <TapButton ariaLabel={`Retirer ${s.name} ${amount(s)}`} className="bg-zinc-100 text-xs dark:bg-zinc-800">{amount(s) || s.name} · {day(s.since, today)} ✕</TapButton>
                  </form>
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

import Link from "next/link";
import type { Intake } from "@/domain/dayPlan";
import { mealAction } from "@/app/day-actions";
import type { MealLogStatus } from "@/server/services/day";
import type { PartnerPresence } from "@/domain/partner";
import { PartnerToggle } from "./Partner";
import { TapButton } from "./TapButton";
import { Badge } from "./ui";
import { breadLine, completeDishLine } from "@/domain/bread";

const LOG_LABEL: Record<MealLogStatus, string> = {
  valide: "Validé ✓",
  portion_plus: "Portion +",
  portion_moins: "Portion −",
  hors_plan: "Hors-plan",
};

export function IntakeRow({ i, logKey, date, log, canEdit, recipe, presence, next = false }: {
  i: Intake;
  /** Clé de journal de cette prise (voir `intakeLogKeys`). */
  logKey: string;
  date: string;
  log?: MealLogStatus;
  canEdit: boolean;
  recipe?: { id: number; title: string; cooked_veg_swap: string | null; starch_included?: boolean; lego?: { instructions: string } };
  presence?: PartnerPresence;
  /** Prochaine prise à venir aujourd'hui : mise en avant. */
  next?: boolean;
}) {
  const isMeal = i.kind !== "tampon" && i.kind !== "tampon_seance" && i.kind !== "shaker" && i.kind !== "pont";
  return (
    <li className={`rounded-2xl border bg-white p-4 shadow-sm dark:bg-zinc-900 ${log ? "border-green-300 dark:border-green-900" : next ? "border-sky-500 ring-2 ring-sky-500/30" : "border-zinc-200 dark:border-zinc-800"}`}>
      {next && <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-sky-700 dark:text-sky-400">Prochaine prise</p>}
      <div className="flex items-baseline justify-between gap-2">
        <span className={`font-semibold ${i.locked && !log ? "text-zinc-500" : ""}`}>
          <span className="mr-2 tabular-nums text-zinc-500">{i.time}</span>
          {i.label}
        </span>
        {i.protein.value > 0 && <span className="shrink-0 text-sm tabular-nums">{i.protein.value} g prot.{i.carbsG > 0 && ` · ${i.carbsG} g gluc.`}</span>}
      </div>
      {recipe && (
        <Link href={`/recettes/${recipe.id}`} className="mt-1 block font-medium text-sky-700 dark:text-sky-400">{recipe.title}</Link>
      )}
      {recipe && i.cookedVegInsteadOfRaw && recipe.cooked_veg_swap && (
        <p className="text-sm">Légumes cuits : {recipe.cooked_veg_swap}</p>
      )}
      {i.starch && recipe?.starch_included ? (
        <p className="mt-1 text-sm font-medium">{completeDishLine(recipe.lego?.instructions)}</p>
      ) : i.starch ? (
        <>
          <p className="mt-1 text-sm">
            Féculents cuits : <strong className="text-base">{i.starch.value} g</strong>{" "}
            <span className="text-zinc-500">({i.starch.range[0]}–{i.starch.range[1]} g)</span>
          </p>
          <p className="text-xs text-zinc-500">Pour saucer : {breadLine(i.starch.value)}</p>
        </>
      ) : null}
      <div className="mt-1 flex flex-wrap gap-1">
        {i.officeFriendlyRequired && <Badge>Boîte bureau</Badge>}
        {i.lowFat && <Badge tone="warn">Pauvre en graisses</Badge>}
        {i.cookedVegInsteadOfRaw && <Badge tone="warn">Légumes cuits</Badge>}
        {i.postEffort && <Badge tone="ok">Post-effort</Badge>}
      </div>
      {presence && (i.kind === "dejeuner" || i.kind === "diner") && (
        <div className="mt-2"><PartnerToggle date={date} slot={i.kind} presence={presence} canEdit={canEdit} /></div>
      )}
      {i.notes.map((n) => (recipe?.starch_included && n.startsWith("Vert entretien") ? n.replace(/ : \d+ g de féculents ce soir ;/, " :") : n)).map((n) => (
        <p key={n} className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{n}</p>
      ))}
      {canEdit && (
        <form action={mealAction} className="mt-3 flex gap-1">
          <input type="hidden" name="date" value={date} />
          <input type="hidden" name="slot" value={logKey} />
          {log ? (
            <>
              <span className="flex min-h-11 flex-1 items-center rounded-xl bg-green-50 px-3 text-sm font-semibold text-green-800 dark:bg-green-950 dark:text-green-300">
                {LOG_LABEL[log]}
              </span>
              <TapButton name="status" value="clear" className="bg-zinc-100 dark:bg-zinc-800">Annuler</TapButton>
            </>
          ) : (
            <>
              <TapButton name="status" value="valide" className="flex-1 bg-vert text-white">Validé</TapButton>
              {isMeal && (
                <>
                  <TapButton name="status" value="portion_moins" ariaLabel="Portion moins" className="bg-zinc-100 dark:bg-zinc-800">−</TapButton>
                  <TapButton name="status" value="portion_plus" ariaLabel="Portion plus" className="bg-zinc-100 dark:bg-zinc-800">+</TapButton>
                  <TapButton name="status" value="hors_plan" className="bg-zinc-100 dark:bg-zinc-800">Hors-plan</TapButton>
                </>
              )}
            </>
          )}
        </form>
      )}
    </li>
  );
}

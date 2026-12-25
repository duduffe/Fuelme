import Link from "next/link";
import { plateOf } from "@/domain/plate";
import type { Intake } from "@/domain/dayPlan";
import { mealAction } from "@/app/day-actions";
import type { MealLogStatus } from "@/server/services/day";
import type { PartnerPresence } from "@/domain/partner";
import { PartnerToggle } from "./Partner";
import { LOGGED_LABEL, SKIPPED, type LoggedSize, type OffPlanAdvice } from "@/domain/offPlan";
import { OffPlanNext, OffPlanSizes } from "./OffPlan";
import { tasteOf, type Retired } from "@/domain/recipeFeedback";
import { TasteAsk } from "./TasteAsk";
import { TapButton } from "./TapButton";
import { Badge } from "./ui";
import { breadLine, COMPLETE_DISH } from "@/domain/bread";
import { STARCH_INFO } from "@/domain/constants";
import { keptText, shareText, type Serving } from "@/domain/servings";
import { isAdjustedStarch, starchPortionG, type StarchKind } from "@/domain/starchPortion";

/** État d'une prise cochée : « ✓ Mangé à 7 h 32 » (repas) ou « ✓ Pris à 7 h 32 » (tampon, shaker). */
export function logLabel(status: MealLogStatus, isMeal: boolean, at?: string, size?: LoggedSize): string {
  if (size === SKIPPED) return LOGGED_LABEL.saute;
  const done = isMeal ? "Mangé" : "Pris";
  const what = { valide: `✓ ${done}`, portion_plus: `✓ ${done}, plus que prévu`, portion_moins: `✓ ${done}, moins que prévu`, hors_plan: `✓ Autre chose${size ? `, ${LOGGED_LABEL[size].toLowerCase()}` : " que prévu"}` }[status];
  return at ? `${what} à ${at.replace(/^0/, "").replace(":", " h ")}` : what;
}

export function IntakeRow({ i, logKey, date, log, loggedAt, canEdit, changeHref, recipe, serving, presence, next = false, offPlan }: {
  i: Intake;
  /** Clé de journal de cette prise (voir `intakeLogKeys`). */
  logKey: string;
  date: string;
  log?: MealLogStatus;
  /** Heure locale à laquelle la prise a été cochée. */
  loggedAt?: string;
  canEdit: boolean;
  /** Lien « Changer ce repas » : liste des plats possibles pour ce créneau (Menu → Choisir). */
  changeHref?: string;
  recipe?: { id: number; title: string; rating?: number | null; retired?: Retired | null; cooked_veg_swap: string | null; starch_included?: boolean; ingredients?: readonly { name: string; quantity: number }[]; yield_athlete_meals?: number; lego?: { instructions: string; starch_options?: readonly StarchKind[] } };
  /** Sa part d'un repas partagé, et ce qui est gardé avant pour demain midi. */
  serving?: Serving;
  presence?: PartnerPresence;
  /** Prochaine prise à venir aujourd'hui : mise en avant. */
  next?: boolean;
  /** « Autre chose que prévu » : taille notée, et quoi manger ensuite (aujourd'hui). */
  offPlan?: { size: LoggedSize; advice: OffPlanAdvice | null };
}) {
  const starchKind = recipe?.lego?.starch_options?.[0] ?? null;
  const plate = plateOf(i, recipe);
  const [share, kept] = [shareText(serving), keptText(serving)];
  const isMeal = i.kind !== "tampon" && i.kind !== "tampon_seance" && i.kind !== "shaker" && i.kind !== "pont";
  return (
    <li id={`prise-${logKey.replace("#", "-")}`} className={`scroll-mt-4 rounded-2xl border bg-white p-4 shadow-sm dark:bg-zinc-900 ${log ? "border-green-300 dark:border-green-900" : next ? "border-sky-500 ring-2 ring-sky-500/30" : "border-zinc-200 dark:border-zinc-800"}`}>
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
      {share && <p className="mt-1 text-sm">Ta part : <strong className="text-base">{share}</strong>{kept && `, ${kept}`}</p>}
      {recipe && i.cookedVegInsteadOfRaw && recipe.cooked_veg_swap && (
        <p className="text-sm">Légumes cuits : {recipe.cooked_veg_swap}</p>
      )}
      {i.starch && recipe?.starch_included ? (
        <p className="mt-1 text-sm font-medium">{COMPLETE_DISH}</p>
      ) : i.starch ? (
        <>
          <p className="mt-1 text-sm">
            {starchKind ? `${STARCH_INFO[starchKind].label}, poids cuit` : "Féculents cuits"} : <strong className="text-base">{starchPortionG(i.starch.value, starchKind)} g</strong>
          </p>
          {isAdjustedStarch(starchKind) && <p className="text-xs text-zinc-500">Autant de glucides que {i.starch.value} g de pâtes.</p>}
          <details className="text-xs text-zinc-500">
            <summary className="flex min-h-9 cursor-pointer items-center">Avec du pain</summary>
            {breadLine(i.starch.value, starchKind)}
          </details>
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
      {plate.starter && <p className="mt-1 text-sm">Avec : {plate.starter}</p>}
      {plate.dessert && <p className="mt-1 text-sm">Dessert : {plate.dessert}</p>}
      {plate.nuts && <p className="mt-1 text-sm">En plus : {plate.nuts}</p>}
      {i.notes.map((n) => (recipe?.starch_included && n.startsWith("Vert entretien") ? n.replace(" : plus de féculents ce soir ;", " :") : n)).map((n) => (
        <p key={n} className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{n}</p>
      ))}
      {canEdit && (
        <form action={mealAction} className="mt-3 flex gap-1" aria-label="Cocher cette prise">
          <input type="hidden" name="date" value={date} />
          <input type="hidden" name="slot" value={logKey} />
          {log ? (
            <>
              <span className="flex min-h-11 flex-1 items-center rounded-xl bg-green-50 px-3 text-sm font-semibold text-green-800 dark:bg-green-950 dark:text-green-300">
                {logLabel(log, isMeal, loggedAt, offPlan?.size)}
              </span>
              <TapButton name="status" value="clear" className="bg-zinc-100 dark:bg-zinc-800">Annuler</TapButton>
            </>
          ) : (
            <>
              {/* Pas encore coché : case vide et libellé d'action, sans vert ni coche (réservés à l'état « fait »). */}
              <TapButton name="status" value="valide" className="flex flex-1 items-center justify-center gap-2 border border-zinc-300 bg-white text-sm font-medium dark:border-zinc-600 dark:bg-zinc-900">
                <span aria-hidden className="size-4 shrink-0 rounded border-2 border-zinc-400 dark:border-zinc-500" />
                {isMeal ? "Marquer comme mangé" : "Marquer comme pris"}
              </TapButton>
              {isMeal && (
                <details className="group relative">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center rounded-xl bg-zinc-100 px-3 text-sm font-medium dark:bg-zinc-800 [&::-webkit-details-marker]:hidden">Autre <span aria-hidden className="ml-1 transition-transform group-open:rotate-180">▾</span></summary>
                  <div className="absolute right-0 z-10 mt-1 flex w-64 flex-col gap-1 rounded-2xl border border-zinc-200 bg-white p-2 shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
                    <TapButton name="status" value="portion_moins" className="bg-zinc-100 text-left dark:bg-zinc-800">J&apos;en ai mangé moins</TapButton>
                    <TapButton name="status" value="portion_plus" className="bg-zinc-100 text-left dark:bg-zinc-800">J&apos;en ai mangé plus</TapButton>
                    <p className="px-1 pt-1 text-sm font-medium">J&apos;ai mangé autre chose :</p>
                    <OffPlanSizes name="status" prefix="hors_plan:" />
                    {(changeHref || i.kind === "dejeuner" || i.kind === "diner") && <hr className="my-1 border-zinc-200 dark:border-zinc-700" />}
                    {changeHref && <Link href={changeHref} className="flex min-h-11 items-center rounded-xl bg-zinc-100 px-3 text-sm font-medium dark:bg-zinc-800">Changer ce repas…</Link>}
                    {(i.kind === "dejeuner" || i.kind === "diner") && (
                      <Link href="/imprevu" className="flex min-h-11 items-center rounded-xl bg-amber-100 px-3 text-sm font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200">Un imprévu ?</Link>
                    )}
                  </div>
                </details>
              )}
            </>
          )}
        </form>
      )}
      {canEdit && log && log !== "hors_plan" && recipe && <TasteAsk recipeId={recipe.id} taste={tasteOf(recipe)} />}
      {offPlan?.advice && <div className="mt-3"><OffPlanNext advice={offPlan.advice} /></div>}
    </li>
  );
}

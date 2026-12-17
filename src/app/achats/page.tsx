import Link from "next/link";
import { redirect } from "next/navigation";
import { BottomNav } from "@/components/BottomNav";
import { FlashBanner } from "@/components/FlashBanner";
import { SLOT_LABEL } from "@/components/labels";
import { TapButton } from "@/components/TapButton";
import { Card, formatDay } from "@/components/ui";
import { parseWeek } from "@/components/WeekNav";
import { MEAT_CUTS } from "@/domain/purchases";
import { formatQuantity } from "@/domain/shopping";
import { addDays, isoWeekday, weekStart } from "@/domain/time";
import { weekName } from "@/domain/weekNav";
import { readFlash } from "@/server/flash";
import { localNow } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { defaultMenuWeek, liveWeek, menuDays } from "@/server/services/menu";
import { purchaseOverview } from "@/server/services/purchases";
import { currentRole } from "@/server/session";
import { generateMenuAction } from "../menu/actions";
import { addPurchaseAction, deletePurchaseAction } from "./actions";

export const dynamic = "force-dynamic";

/** Viande crue : 2 à 3 jours au réfrigérateur (DECISIONS, cadre Riché) ; au-delà, la congeler en rentrant. */
const FRIDGE_DAYS = 2;

const kg = (g: number) => formatQuantity(Math.round(g / 10) * 10, "g");

export default async function PurchasesPage({ searchParams }: { searchParams: Promise<{ w?: string }> }) {
  const role = await currentRole();
  if (!role) redirect("/login");
  const now = localNow();
  const week = parseWeek((await searchParams).w, defaultMenuWeek(now.date), weekStart);
  const db = getDb();
  const stored = liveWeek(db, week, now);
  const days = menuDays(db, week, now);
  const view = purchaseOverview(db, week, stored?.menu ?? null, days);
  const canGenerate = role === "athlete";
  const unplanned = view.cuts.filter((c) => c.recipes > 0 && c.meals.length === 0);
  const flash = await readFlash();
  const thisWeek = defaultMenuWeek(now.date);
  const weeks = [...new Set([thisWeek, weekStart(now.date), addDays(thisWeek, 7)])].sort();

  return (
    <div className="flex flex-col gap-4 pb-24">
      <h1 className="text-2xl font-bold">J&apos;ai acheté</h1>
      {flash && <FlashBanner key={Date.now()} message={flash} />}
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        Note ce qui a été acheté (promo du boucher, courses du conjoint) : le menu de la semaine le cuisine en priorité,
        avec les portions du foyer, la liste de courses ne le rachète pas, et ce qui reste apparaît dans les repas SOS.
      </p>

      <nav aria-label="Semaine des achats" className="grid grid-flow-col gap-2">
        {weeks.map((w) => (
          <Link key={w} href={`/achats?w=${w}`} aria-current={w === week ? "page" : undefined}
            className={`flex min-h-11 flex-col items-center justify-center rounded-xl px-2 text-center text-xs leading-tight ${w === week ? "bg-zinc-900 font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900" : "bg-zinc-100 dark:bg-zinc-800"}`}>
            <span>{weekName(w, now.date)}</span>
            <span className="opacity-70">{formatDay(w, 1)}</span>
          </Link>
        ))}
      </nav>

      <Card>
        <form action={addPurchaseAction} className="flex flex-col gap-3">
          <input type="hidden" name="week" value={week} />
          <fieldset>
            <legend className="mb-2 font-semibold">Qu&apos;est-ce qui a été acheté ?</legend>
            {([["Chez le boucher", undefined], ["Autres produits", "autres"]] as const).map(([title, group]) => (
              <div key={title} className="mb-3">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-500">{title}</p>
                <div className="grid grid-cols-2 gap-2">
                  {MEAT_CUTS.filter((c) => c.group === group).map((c) => (
                    <label key={c.id} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-zinc-100 px-3 text-sm has-[:checked]:bg-zinc-900 has-[:checked]:text-white dark:bg-zinc-800 dark:has-[:checked]:bg-zinc-100 dark:has-[:checked]:text-zinc-900">
                      <input type="radio" name="cut" value={c.id} required className="sr-only" />
                      {c.label}
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </fieldset>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Poids (sur l&apos;étiquette)</span>
            <span className="flex items-center gap-2">
              <input name="grams" inputMode="decimal" required placeholder="ex. 1200 ou 1,2" className="min-h-11 w-full rounded-xl border border-zinc-300 px-3 text-base dark:border-zinc-700 dark:bg-zinc-900" />
              <span className="text-zinc-500">g ou kg</span>
            </span>
          </label>
          <TapButton className="w-full bg-zinc-900 text-base text-white dark:bg-zinc-100 dark:text-zinc-900">＋ Ajouter</TapButton>
        </form>
      </Card>

      {view.cuts.length === 0 ? (
        <p className="text-center text-sm text-zinc-500">Rien de noté pour cette semaine.</p>
      ) : (
        <>
          {stored && unplanned.length > 0 && (
            <Card className="border-2 border-amber-400">
              <p className="text-sm">
                <strong>{unplanned.map((c) => c.cut.label).join(", ")}</strong> : pas encore au menu.{" "}
                {canGenerate ? "Régénère le menu pour les utiliser (tes choix manuels sont gardés)." : "Le profil Athlète régénère le menu pour en tenir compte."}
              </p>
              {canGenerate && (
                <form action={generateMenuAction} className="mt-2">
                  <input type="hidden" name="week" value={week} />
                  <TapButton className="w-full bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900">✨ Régénérer le menu avec mes achats</TapButton>
                </form>
              )}
            </Card>
          )}
          {!stored && (
            <Card>
              <p className="text-sm">Le menu de cette semaine n&apos;est pas encore généré : il partira de ces achats.</p>
              <Link href={`/menu?w=${week}`} className="mt-2 flex min-h-11 items-center justify-center rounded-xl bg-zinc-900 text-sm font-medium text-white dark:bg-zinc-100 dark:text-zinc-900">Aller au menu</Link>
            </Card>
          )}
          {view.cuts.map((c) => {
            const lines = view.purchases.filter((p) => p.cut === c.cut.id);
            const boughtOn = lines.map((p) => p.boughtOn).sort()[0]!;
            const freeze = c.meals.filter((m) => m.date > addDays(boughtOn, FRIDGE_DAYS));
            return (
              <Card key={c.cut.id}>
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="font-semibold">{c.cut.label}</h2>
                  <span className="text-sm tabular-nums">{kg(c.bought)}</span>
                </div>
                {c.cut.warning && <p className="mt-1 rounded-lg bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">⚠ {c.cut.warning}</p>}
                {c.recipes === 0 ? (
                  <p className="mt-2 text-sm">
                    Aucune recette du catalogue n&apos;utilise ce morceau : le menu ne peut pas le proposer.{" "}
                    {canGenerate && <Link href="/recettes/nouvelle" className="font-medium underline">Ajouter une recette</Link>}
                    {canGenerate && " (écris le morceau tel quel dans les ingrédients, ex. « " + c.cut.label.toLowerCase() + " »)."}
                  </p>
                ) : c.meals.length > 0 ? (
                  <ul className="mt-2 flex flex-col gap-1 text-sm">
                    {c.meals.map((m) => (
                      <li key={`${m.date}#${m.slot}`} className="flex justify-between gap-2">
                        <span className="min-w-0">
                          <span className="font-medium">{formatDay(m.date, isoWeekday(m.date))}, {SLOT_LABEL[m.slot].toLowerCase()}</span>
                          <span className="block truncate text-xs text-zinc-500">{m.title}</span>
                        </span>
                        <span className="shrink-0 tabular-nums text-zinc-500">{kg(m.grams)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-sm text-zinc-500">{c.recipes} recette{c.recipes > 1 ? "s" : ""} possible{c.recipes > 1 ? "s" : ""} ; pas encore au menu.</p>
                )}
                {c.meals.length > 0 && c.left >= 100 && (
                  <p className="mt-2 text-xs text-zinc-600 dark:text-zinc-400">
                    Reste environ {kg(c.left)} non prévu (un plat sert au plus 2 repas par semaine) : à congeler pour la semaine suivante.
                  </p>
                )}
                {freeze.length > 0 && (
                  <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
                    🧊 Servi à partir du {formatDay(freeze[0]!.date, isoWeekday(freeze[0]!.date))} : à congeler en rentrant, sauf date limite plus longue sur l&apos;étiquette.
                  </p>
                )}
                <ul className="mt-2 flex flex-wrap gap-2">
                  {lines.map((p) => (
                    <li key={p.id}>
                      <form action={deletePurchaseAction}>
                        <input type="hidden" name="week" value={week} />
                        <input type="hidden" name="id" value={p.id} />
                        <TapButton ariaLabel={`Retirer ${p.label} ${kg(p.grams)}`} className="bg-zinc-100 text-xs dark:bg-zinc-800">
                          {kg(p.grams)} · {formatDay(p.boughtOn, isoWeekday(p.boughtOn))} ✕
                        </TapButton>
                      </form>
                    </li>
                  ))}
                </ul>
              </Card>
            );
          })}
        </>
      )}
      <BottomNav active="/menu" week={week} />
    </div>
  );
}

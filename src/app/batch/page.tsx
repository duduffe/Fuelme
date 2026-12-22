import Link from "next/link";
import { redirect } from "next/navigation";
import { BottomNav } from "@/components/BottomNav";
import { APPLIANCE_LABEL, formatT } from "@/components/labels";
import { Badge, Card, formatDay } from "@/components/ui";
import { formatQuantity } from "@/domain/shopping";
import { parseWeek, WeekHeader } from "@/components/WeekNav";
import { weekSteps } from "@/domain/weekNav";
import { isoWeekday, weekStart } from "@/domain/time";
import { localNow } from "@/server/guard";
import { getSetting } from "@/server/db/settings";
import { getDb } from "@/server/runtime";
import { defaultMenuWeek, liveWeek, weekAffectedMeals, weekProgress } from "@/server/services/menu";
import { WeekFixes } from "@/components/WeekFixes";
import { TapButton } from "@/components/TapButton";
import { toggleNotCookedAction } from "../menu/actions";
import { listRecipes } from "@/server/services/recipes";
import { BatchRunbook } from "@/components/BatchRunbook";
import { CookedDay, CookedToggle } from "@/components/CookedToggle";
import { FlashBanner } from "@/components/FlashBanner";
import { readFlash } from "@/server/flash";
import { cookedDays, cookedKey } from "@/server/services/cooked";
import { allCookedAction } from "./cookedActions";
import { batchRunbook } from "@/domain/batchRunbook";
import { isVacationWeek } from "@/server/vacations";
import { currentRole } from "@/server/session";

export const dynamic = "force-dynamic";

const hm = (min: number) => `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")}`;

export default async function BatchPage({ searchParams }: { searchParams: Promise<{ w?: string }> }) {
  const role = await currentRole();
  if (!role) redirect("/login");
  const week = parseWeek((await searchParams).w, defaultMenuWeek(localNow().date), weekStart);
  const live = liveWeek(getDb(), week, localNow());
  const plan = live?.batch;
  const notCooked = new Set(live?.shopping.notCooked ?? []);
  const affected = live ? weekAffectedMeals(getDb(), live, localNow()) : [];
  const cooked = cookedDays(getDb(), week);
  const flash = await readFlash();
  const canEdit = role === "athlete";
  const away = isVacationWeek(getDb(), week);
  const goal = getSetting(getDb(), "batch_work_max_min");
  // Vue « Cuisiner » de chaque recette (étapes, minuteurs).
  const recipes = listRecipes(getDb());
  const idBySlug = new Map(recipes.map((r) => [r.slug, r.id]));
  // Déroulé pas à pas : tâches dans l'ordre réel avec les étapes de chaque fiche.
  const runbook = plan ? batchRunbook(plan, new Map(recipes.map((r) => [r.slug, r]))) : [];
  const cookHref = (slug: string | null) => (slug && idBySlug.has(slug) ? `/recettes/${idBySlug.get(slug)}` : null);

  return (
    <div className="flex flex-col gap-4 pb-24">
      <h1 className="text-2xl font-bold">Batch-cooking</h1>
      {flash && <FlashBanner key={Date.now()} message={flash} />}
      <WeekHeader away={away} base="/batch" week={week} today={localNow().date} {...weekSteps(weekProgress(live), week, localNow().date)} />
      {away ? null : !plan ? (
        <Card>
          <p>Le batch se calcule à partir du menu, et cette semaine n&apos;en a pas encore.</p>
          <Link href={`/menu?w=${week}`} className="mt-3 flex min-h-11 items-center justify-center rounded-xl bg-zinc-900 font-medium text-white dark:bg-zinc-100 dark:text-zinc-900">Étape 1 : aller au menu</Link>
        </Card>
      ) : (
        <>
          {(() => {
            const launched = plan.launchedMin ?? plan.activeMin;
            const over = Math.max(plan.activeMin, launched) - goal;
            const late = plan.lateMin ?? 0;
            return (
              <Card className={over > 0 ? "border-2 border-amber-400" : ""}>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl bg-zinc-100 p-2 dark:bg-zinc-800">
                    <p className="text-xs text-zinc-500">Ton travail</p>
                    <p className="text-lg font-semibold tabular-nums">{hm(plan.activeMin)}</p>
                    <p className="text-[11px] text-zinc-500">objectif {hm(goal)}</p>
                  </div>
                  <div className="rounded-xl bg-zinc-100 p-2 dark:bg-zinc-800">
                    <p className="text-xs text-zinc-500">Tout est lancé</p>
                    <p className="text-lg font-semibold tabular-nums">{formatT(launched)}</p>
                    <p className="text-[11px] text-zinc-500">tu peux souffler</p>
                  </div>
                  <div className="rounded-xl bg-zinc-100 p-2 dark:bg-zinc-800">
                    <p className="text-xs text-zinc-500">Fin des cuissons</p>
                    <p className="text-lg font-semibold tabular-nums">{formatT(plan.totalMin)}</p>
                    <p className="text-[11px] text-zinc-500">elles finissent seules</p>
                  </div>
                </div>
                <p className="mt-2 text-sm">
                  {over > 0
                    ? `⚠ ${over} min de plus que ton objectif. Dans le Menu, remplace un plat du batch par une cuisson du jour (« Changer »), ou relève l'objectif dans Réglages.`
                    : `✓ Dans ton objectif de ${hm(goal)}. Une seule personne aux fourneaux : les étapes s'enchaînent, aucune ne se chevauche.`}
                </p>
                {late > 0 && (
                  <p className="mt-1 text-xs text-zinc-500">
                    Après {formatT(launched)}, il reste {late} min de mise en boîte, à faire quand les cuissons longues se terminent (compris dans ton travail).
                  </p>
                )}
              </Card>
            );
          })()}
          <WeekFixes week={week} meals={affected} canEdit={canEdit} />
          {plan.dishes && plan.dishes.length > 0 && (
            <Card>
              <h2 className="font-semibold">Quantités à cuire pendant le batch</h2>
              <p className="text-xs text-zinc-500">
                Ajustées aux présents de la semaine (avec le mini-batch du mercredi : mêmes quantités que la liste de courses). Touche un plat pour voir ses pesées.
                {canEdit && " Un plat est prêt ? « Cuisiné » le range dans Mon frigo et dans SOS Imprévu, avec sa date limite. Il n'a pas pu être fait ? « Pas cuisiné » signale ses repas."}
              </p>
              {canEdit && plan.dishes.some((d) => d.batch !== false && (!d.base || d.base.cookedG > 0) && idBySlug.has(d.slug) && !notCooked.has(idBySlug.get(d.slug)!) && !cooked.has(cookedKey(idBySlug.get(d.slug)!, "batch"))) && (
                <form action={allCookedAction} className="mt-2">
                  <input type="hidden" name="week" value={week} />
                  <TapButton className="w-full bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900">✓ Tout est cuisiné</TapButton>
                </form>
              )}
              <ul className="mt-2 flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
                {plan.dishes.filter((d) => d.batch !== false && (!d.base || d.base.cookedG > 0)).map((d) => {
                  const rid = idBySlug.get(d.slug);
                  const skipped = rid !== undefined && notCooked.has(rid);
                  const cookedOn = rid !== undefined ? cooked.get(cookedKey(rid, "batch")) : undefined;
                  return (
                  <li key={d.slug}>
                    <div className="flex flex-wrap items-start gap-x-2">
                    <details className="min-w-full flex-1 sm:min-w-0">
                    <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 font-medium">
                      <span className={skipped ? "text-zinc-400 line-through" : ""}>{d.base && <Badge tone="ok">Base</Badge>} {d.title}</span>
                      <span className="shrink-0 text-xs font-normal text-zinc-500">
                        {d.base ? `${formatQuantity(d.base.cookedG, "g")} cuits` : `${d.ingredients.length} ingrédients`}
                      </span>
                    </summary>
                    {d.base && (
                      <div className="pb-1 text-xs text-zinc-600 dark:text-zinc-400">
                        <p>
                          {d.base.fridgeG > 0 && <>{formatQuantity(d.base.fridgeG, "g")} {d.base.vacuum ? "sous vide au frigo" : "au frigo"}</>}
                          {d.base.fridgeG > 0 && d.base.freezerG > 0 && " · "}
                          {d.base.freezerG > 0 && <>{formatQuantity(d.base.freezerG, "g")} au congélateur, à sortir la veille ({d.base.frozenDates.map((x) => formatDay(x, isoWeekday(x))).join(", ")})</>}
                        </p>
                        {(d.base.midweekG ?? 0) > 0 && (
                          <p>
                            + {formatQuantity(d.base.midweekG!, "g")} au mini-batch de mercredi ({(d.base.midweekDates ?? []).map((x) => formatDay(x, isoWeekday(x))).join(", ")})
                          </p>
                        )}
                        <p>Pour : {d.base.users.join(", ")}</p>
                      </div>
                    )}
                    <ul className="pb-2 text-sm tabular-nums">
                      {d.ingredients.map((i) => (
                        <li key={`${i.name}-${i.scope}`}>
                          {i.quantity} {i.unit === "piece" ? "pièce(s)" : i.unit} · {i.name}
                          {i.scope === "athlete" && <span className="text-zinc-500"> (supplément athlète)</span>}
                        </li>
                      ))}
                    </ul>
                    </details>
                    {canEdit && rid !== undefined && (
                      <div className="flex gap-2 pb-2 sm:pt-1">
                      <CookedToggle week={week} recipeId={rid} part="batch" title={d.title} cookedOn={cookedOn} />
                      <form action={toggleNotCookedAction}>
                        <input type="hidden" name="week" value={week} />
                        <input type="hidden" name="recipe" value={rid} />
                        <TapButton pressed={skipped} ariaLabel={`${d.title} : pas cuisiné`} className={`shrink-0 px-2 text-xs ${skipped ? "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200" : "bg-zinc-100 dark:bg-zinc-800"}`}>
                          {skipped ? "✕ Pas cuisiné" : "Pas cuisiné"}
                        </TapButton>
                      </form>
                      </div>
                    )}
                    {!canEdit && skipped && <span className="shrink-0 pt-3 text-xs text-rose-600">pas cuisiné</span>}
                    {!canEdit && cookedOn && <span className="shrink-0 pt-3 text-xs text-emerald-700 dark:text-emerald-300">✓ cuisiné</span>}
                    </div>
                    {canEdit && rid !== undefined && <CookedDay week={week} recipeId={rid} part="batch" title={d.title} cookedOn={cookedOn} today={localNow().date} />}
                  </li>
                  );
                })}
              </ul>
            </Card>
          )}
          {plan.midweek && plan.midweek.items.length > 0 && (
            <Card>
              <h2 className="font-semibold">🥘 Mini-batch du mercredi soir</h2>
              <p className="text-xs text-zinc-500">
                Ton mercredi soir a le temps ({plan.midweek.activeMin} min de travail) : ces bases sont cuites ce soir-là pour les repas du jeudi au
                dimanche, plus fraîches et sans passer par le congélateur.
                {plan.midweek.items.some((m) => m.protein) &&
                  " Viande crue achetée avec les courses : vérifie la date limite, sinon congèle-la au retour et sors-la mardi soir (rappel envoyé)."}
              </p>
              <ul className="mt-2 flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
                {plan.midweek.items.map((m) => (
                  <li key={m.slug}>
                    <details>
                      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 font-medium">
                        <span>{m.title}</span>
                        <span className="shrink-0 text-xs font-normal text-zinc-500">{formatQuantity(m.cookedG, "g")} cuits</span>
                      </summary>
                      <p className="text-xs text-zinc-600 dark:text-zinc-400">
                        {APPLIANCE_LABEL[m.appliance]} · actif {m.activeMin} min{m.autonomousMin > 0 && ` · autonome ${m.autonomousMin} min`}{(m.rounds ?? 1) > 1 && ` · en ${m.rounds} fournées`} · puis{" "}
                        {m.vacuum ? "sous vide au frigo" : "en boîtes au frigo"} pour {m.dates.map((x) => formatDay(x, isoWeekday(x))).join(", ")}
                      </p>
                      <ul className="pb-2 text-sm tabular-nums">
                        {m.ingredients.map((i) => (
                          <li key={`${i.name}-${i.scope}`}>{i.quantity} {i.unit === "piece" ? "pièce(s)" : i.unit} · {i.name}</li>
                        ))}
                      </ul>
                    </details>
                    {canEdit && idBySlug.has(m.slug) && (() => {
                      const task = { week, recipeId: idBySlug.get(m.slug)!, part: "midweek" as const, title: m.title, cookedOn: cooked.get(cookedKey(idBySlug.get(m.slug)!, "midweek")) };
                      return <><div className="pb-2"><CookedToggle {...task} /></div><CookedDay {...task} today={localNow().date} /></>;
                    })()}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {plan.dishes && plan.dishes.some((d) => d.batch === false && d.assembly) && (
            <Card>
              <h2 className="font-semibold">Assemblages du soir</h2>
              <p className="text-xs text-zinc-500">Finis le soir même ou la veille pour la boîte du lendemain, à partir des bases cuites dimanche (ou au mini-batch du mercredi).</p>
              <ul className="mt-2 flex flex-col gap-1 text-sm">
                {plan.dishes.filter((d) => d.batch === false && d.assembly).map((d) => (
                  <li key={d.slug} className="flex justify-between gap-2">
                    {cookHref(d.slug) ? <Link href={cookHref(d.slug)!} className="text-sky-700 dark:text-sky-400">{d.title} ›</Link> : <span>{d.title}</span>}
                    <span className="shrink-0 tabular-nums text-zinc-500">≈ {d.cookMin} min</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {plan.dishes && plan.dishes.some((d) => d.batch === false && !d.assembly && (d.cookMin ?? 0) > 5) && (
            <Card>
              <h2 className="font-semibold">Hors batch : cuissons du jour</h2>
              <p className="text-xs text-zinc-500">Cuisinées le jour même (week-end, soir libre, ou quand le batch est plein). Rien à préparer dimanche.</p>
              <ul className="mt-2 flex flex-col gap-1 text-sm">
                {plan.dishes.filter((d) => d.batch === false && !d.assembly && (d.cookMin ?? 0) > 5).map((d) => (
                  <li key={d.slug} className="flex justify-between gap-2">
                    {cookHref(d.slug) ? <Link href={cookHref(d.slug)!} className="text-sky-700 dark:text-sky-400">{d.title} ›</Link> : <span>{d.title}</span>}
                    <span className="shrink-0 tabular-nums text-zinc-500">≈ {d.cookMin} min</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {runbook.length > 0 && (
            <section>
              <h2 className="mb-2 font-semibold">Déroulé pas à pas</h2>
              <BatchRunbook week={week} items={runbook} hrefs={Object.fromEntries([...idBySlug].map(([slug, id]) => [slug, `/recettes/${id}`]))} serverTimers={role === "athlete"} shortcut={getSetting(getDb(), "iphone_timer_shortcut")} />
            </section>
          )}
          <details>
            <summary className="min-h-11 cursor-pointer text-sm font-medium text-zinc-600 dark:text-zinc-400">Vue par appareil (4 phases)</summary>
            <div className="mt-2 flex flex-col gap-4">
          {plan.phases.map((ph) => (
            <Card key={ph.phase}>
              <h2 className="font-semibold">Phase {ph.phase}{ph.tasks.length > 0 ? ` — ${formatT(ph.offsetMin)}` : ""} · {ph.title}</h2>
              <p className="text-xs text-zinc-500">{ph.detail}</p>
              {ph.tasks.length === 0 ? (
                <p className="mt-2 text-sm text-zinc-400">Rien cette semaine.</p>
              ) : (
                <ol className="mt-2 flex flex-col gap-2">
                  {ph.tasks.map((t) => (
                    <li key={t.id} className="flex gap-3">
                      <span className="w-14 shrink-0 pt-0.5 text-sm font-semibold tabular-nums">{formatT(t.start)}</span>
                      <div className="min-w-0">
                        <p className="font-medium">
                          {cookHref(t.recipeSlug) ? <Link href={cookHref(t.recipeSlug)!} className="text-sky-700 dark:text-sky-400">{t.label} ›</Link> : t.label}
                        </p>
                        <p className="text-xs text-zinc-500">
                          {APPLIANCE_LABEL[t.appliance]}{t.ovenTempC && !APPLIANCE_LABEL[t.appliance].includes("°C") ? ` ${t.ovenTempC} °C` : ""} · actif {t.activeMin} min
                          {t.autonomousMin > 0 && ` · autonome ${t.autonomousMin} min`} · fin {formatT(t.end)}
                        </p>
                        {t.kidsTask && <Badge tone="ok">👧 Atelier enfants : {t.kidsTask}</Badge>}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </Card>
          ))}
            </div>
          </details>
        </>
      )}
      <BottomNav active="/batch" week={week} />
    </div>
  );
}

import Link from "next/link";
import { redirect } from "next/navigation";
import { BatchNow, BatchStart } from "@/components/BatchNow";
import { BottomNav } from "@/components/BottomNav";
import { CookedDay, CookedToggle } from "@/components/CookedToggle";
import { FlashBanner } from "@/components/FlashBanner";
import { APPLIANCE_LABEL, formatT } from "@/components/labels";
import { TapButton } from "@/components/TapButton";
import { Badge, Card, formatDay } from "@/components/ui";
import { WeekFixes } from "@/components/WeekFixes";
import { parseWeek, WeekHeader } from "@/components/WeekNav";
import { boxLine } from "@/domain/batchBoxes";
import { thawing } from "@/domain/batchMove";
import { spanText } from "@/domain/batchLive";
import { formatDuration } from "@/domain/fuelingText";
import { formatQuantity } from "@/domain/shopping";
import { listed, unbroken } from "@/domain/text";
import { dinnerBreak, MIDWEEK_STEP } from "@/domain/steps";
import { clock, isoWeekday, toMinutes, weekdayName, weekStart } from "@/domain/time";
import { WEEK_RHYTHM } from "@/domain/weekNav";
import { toLocalNow } from "@/server/clock";
import { getConfig } from "@/server/connections";
import { getEnv } from "@/server/env";
import { readFlash } from "@/server/flash";
import { localNow } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { batchUnsure, pendingBatch, weekHeader } from "@/server/services/batchMove";
import { loadBatch, partNow } from "@/server/services/batchRun";
import { batchDay, batchDone, movedBatch, shoppingClosed } from "@/server/services/batchState";
import { cookedDays, cookedKey } from "@/server/services/cooked";
import { defaultMenuWeek, weekAffectedMeals } from "@/server/services/menu";
import { listRecipes } from "@/server/services/recipes";
import { loadSteps } from "@/server/services/steps";
import { currentRole } from "@/server/session";
import { loadContext } from "@/server/telegram/context";
import { getNotifier } from "@/server/telegram/notifier";
import { isVacationWeek } from "@/server/vacations";
import { toggleNotCookedAction } from "../menu/actions";
import { allCookedAction } from "./cookedActions";

export const dynamic = "force-dynamic";

const plural = (n: number, one: string) => `${n} ${one}${n > 1 ? "s" : ""}`;

/** Le dimanche : « Je commence », puis une étape à la fois. Les quantités, les plats du soir et les 4 phases se déplient. */
export default async function BatchPage({ searchParams }: { searchParams: Promise<{ w?: string }> }) {
  const role = await currentRole();
  if (!role) redirect("/login");
  const db = getDb();
  const now = localNow();
  const nowMs = Date.now();
  const week = parseWeek((await searchParams).w, defaultMenuWeek(now.date), weekStart);
  const session = loadBatch(db, week, now, nowMs, partNow(db, week, now));
  const plan = session?.plan;
  const flash = await readFlash();
  const canEdit = role === "athlete";
  const away = isVacationWeek(db, week);
  const recipes = listRecipes(db);
  const idBySlug = new Map(recipes.map((r) => [r.slug, r.id]));
  const running = !!session?.live && !session.live.finished;
  const { APP_TIMEZONE: tz } = getConfig(db, getEnv());
  const hour = (ms: number) => clock(toLocalNow(new Date(ms), tz).time);

  return (
    <div className="flex flex-col gap-4 pb-24">
      <h1 className={running ? "sr-only" : "text-2xl font-bold"}>Batch-cooking</h1>
      {flash && <FlashBanner key={Date.now()} message={flash} />}
      {!running && <WeekHeader away={away} base="/batch" week={week} today={now.date} {...weekHeader(db, week, session?.stored ?? null, now)} />}
      {away ? null : !session || !plan ? (
        <Card>
          <p>Le batch se calcule à partir du menu, et cette semaine n&apos;en a pas encore.</p>
          <Link href={`/menu?w=${week}`} className="mt-3 flex min-h-11 items-center justify-center rounded-xl bg-zinc-900 font-medium text-white dark:bg-zinc-100 dark:text-zinc-900">Étape 1 : aller au menu</Link>
        </Card>
      ) : (
        <>
          {canEdit && !running && !shoppingClosed(db, week) && <WeekFixes week={week} meals={weekAffectedMeals(db, session.stored, now)} canEdit />}
          {session.live ? (
            <BatchNow week={week} live={session.live} ready={session.part === "batch" && session.stored.batch.midweek ? "La suite, mercredi soir." : "Ta semaine est prête."} hour={hour} recipeIds={idBySlug} canSkip={canEdit} notified={!!getNotifier()?.chatIds.athlete} />
          ) : (
            <Before session={session} week={week} canEdit={canEdit} />
          )}
          <Details session={session} week={week} canEdit={canEdit} idBySlug={idBySlug} />
        </>
      )}
      <BottomNav active="/batch" week={week} />
    </div>
  );
}

type Session = NonNullable<ReturnType<typeof loadBatch>>;

/** Avant de commencer : le jour, l'heure, la durée, et ce qui se cuisine. Pas fait à temps : il se replace ; sa suite attend. */
function Before({ session: { plan, orders, span, stored, part }, week, canEdit }: { session: Session; week: string; canEdit: boolean }) {
  const db = getDb();
  const now = localNow();
  const midweek = part === "midweek" ? stored.batch.midweek! : null;
  const tasks = plan.phases.flatMap((p) => p.tasks);
  if (tasks.length === 0) return <Card><p>Rien à cuisiner d&apos;avance cette semaine-là.</p></Card>;
  if (!midweek && batchDone(db, week)) return <Card><h2 className="text-xl font-bold">Le batch est fini ✓</h2></Card>;
  const day = midweek ? midweek.date : batchDay(db, week);
  if (!midweek && now.date > day) return canEdit && batchUnsure(db, week, now) ? <Missed week={week} day={weekdayName(day)} /> : null;
  const today = now.date === day;
  const pending = canEdit && !midweek ? pendingBatch(db, now) : null;
  const movable = pending?.week === week && pending.slots.length > 0;
  const moved = movedBatch(db, week);
  const ctx = loadContext(db, day, now);
  const { steps } = loadSteps(db, day, now, ctx);
  const planned = steps.find((s) => s.id === (midweek ? MIDWEEK_STEP : "batch"))?.time ?? moved?.time ?? WEEK_RHYTHM.batch.time;
  const start = now.date > day || (today && now.time > planned) ? now.time : planned;
  const pause = ctx.dinnerOut ? null : dinnerBreak(ctx.plan, start, span.totalMin, steps.find((s) => s.id === "cuisine:diner")?.time);
  const thaw = moved ? thawing(moved).microwave : [];
  const starches = tasks.filter((t) => t.kind === "feculent").length;
  const dishes = tasks.filter((t) => t.kind === "cuisson" && t.id.endsWith("#0"));
  return (
    <>
      <BatchStart
        week={stored.weekStart} part={part} today={now.date >= day}
        title={now.date > day ? "La suite du batch t'attend" : `${midweek ? "La suite du batch" : "Le batch"}, ${today ? "" : `${weekdayName(day)} `}à ${clock(planned)}`}
        lines={[
          ...(thaw.length ? [`D'abord, décongèle au micro-ondes : ${thaw.join(", ")}.`] : []),
          ...(midweek ? [`Pour ${listed([...new Set(midweek.items.flatMap((m) => m.dates))].sort().map(weekdayName))}.`] : []),
          `${[dishes.length ? plural(dishes.length, midweek ? "cuisson" : "plat") : null, starches ? plural(starches, "féculent") : null].filter(Boolean).join(" et ")}, ${plural(tasks.length, "étape")}, ${formatDuration(span.untilMin)} en cuisine.`,
          spanText(span, toMinutes(start), pause),
        ]}
        dishes={[...dishes, ...tasks.filter((t) => t.kind === "feculent")].map((t) => orders.get(t.id)?.title ?? t.label)}
      />
      {movable && <Link href="/imprevu" className="-mt-2 flex min-h-11 items-center justify-center text-sm font-medium text-sky-700 dark:text-sky-400">{today ? "Pas possible aujourd'hui" : "Pas possible ce jour-là"} ? Je le replace ›</Link>}
    </>
  );
}

/** Le jour du batch est passé sans qu'il soit noté : fait sans le téléphone, ou à replacer. */
const Missed = ({ week, day }: { week: string; day: string }) => (
  <Card className="flex flex-col gap-3">
    <h2 className="text-xl font-bold">Le batch de {day} est fait ?</h2>
    <form action={allCookedAction}>
      <input type="hidden" name="week" value={week} />
      <TapButton className="min-h-12 w-full bg-green-700 text-base text-white">Oui, tout est cuisiné</TapButton>
    </form>
    <Link href="/imprevu" className="flex min-h-12 items-center justify-center rounded-xl bg-zinc-100 text-base font-medium dark:bg-zinc-800">Non : je le replace</Link>
  </Card>
);

const card = "rounded-2xl border border-zinc-200 bg-white px-4 py-1 dark:border-zinc-800 dark:bg-zinc-900";
const summary = "flex min-h-11 cursor-pointer items-center font-medium";

/** Tout le reste, plié : les boîtes, puis les quantités, le mercredi, les plats du jour même et les 4 phases. */
function Details({ session: { stored, plan, orders }, week, canEdit, idBySlug }: { session: Session; week: string; canEdit: boolean; idBySlug: ReadonlyMap<string, number> }) {
  const db = getDb();
  const today = localNow().date;
  const notCooked = new Set(stored.shopping.notCooked ?? []);
  const cooked = cookedDays(db, week);
  const all = stored.batch.dishes ?? [];
  const batch = all.filter((d) => d.batch !== false && (!d.base || d.base.cookedG > 0));
  const evening = all.filter((d) => d.batch === false && (d.assembly || (d.cookMin ?? 0) > 5));
  const midweek = stored.batch.midweek;
  const packings = plan.phases.flatMap((p) => p.tasks).filter((t) => t.kind === "assemblage").flatMap((t) => { const o = orders.get(t.id); return o ? [o] : []; });
  const nameOf = (slug: string | null, label: string) => {
    const id = slug ? idBySlug.get(slug) : undefined;
    return id === undefined ? label : <Link href={`/recettes/${id}`} className="text-sky-700 dark:text-sky-400">{label} ›</Link>;
  };
  const pending = batch.some((d) => { const id = idBySlug.get(d.slug); return id !== undefined && !notCooked.has(id) && !cooked.has(cookedKey(id, "batch")); });

  return (
    <>
      {packings.length > 0 && (
        <details className={card}>
          <summary className={summary}>Toutes les boîtes</summary>
          <ul className="flex flex-col gap-3 pb-3 text-[15px]">
            {packings.map((o) => (
              <li key={o.title}>
                <p className="font-medium">{o.title}</p>
                <ul className="text-zinc-700 dark:text-zinc-300">
                  {o.boxes.map((b) => <li key={b.label}>{unbroken(boxLine(b, o.vacuum))}</li>)}
                  {o.portions?.map((p) => <li key={p.text}>{unbroken(p.text)}{p.sub && <ul className="ml-1 border-l-2 border-zinc-200 pl-3 dark:border-zinc-700">{p.sub.map((x) => <li key={x}>{unbroken(x)}</li>)}</ul>}</li>)}
                </ul>
              </li>
            ))}
          </ul>
        </details>
      )}
      <details className={card}>
        <summary className={summary}>Tout le batch</summary>
        {batch.length > 0 && (
          <Part title="Les plats et leurs quantités">
            {canEdit && pending && (
              <form action={allCookedAction} className="my-1">
                <input type="hidden" name="week" value={week} />
                <TapButton className="w-full bg-zinc-100 dark:bg-zinc-800">✓ Tout est cuisiné</TapButton>
              </form>
            )}
            <ul className="flex flex-col divide-y divide-zinc-100 pb-2 dark:divide-zinc-800">
              {batch.map((d) => {
                const rid = idBySlug.get(d.slug);
                const skipped = rid !== undefined && notCooked.has(rid);
                const cookedOn = rid !== undefined ? cooked.get(cookedKey(rid, "batch")) : undefined;
                return (
                  <li key={d.slug}>
                    <div className="flex flex-wrap items-start gap-x-2">
                      <details className="min-w-full flex-1 sm:min-w-0">
                        <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 font-medium">
                          <span className={skipped ? "text-zinc-400 line-through" : ""}>{d.base && <Badge tone="ok">Base</Badge>} {d.title}</span>
                          <span className="shrink-0 text-xs font-normal text-zinc-500">{d.base ? `${formatQuantity(d.base.cookedG, "g")} cuits` : `${d.ingredients.length} ingrédients`}</span>
                        </summary>
                        {d.base && <p className="pb-1 text-xs text-zinc-600 dark:text-zinc-400">Pour : {d.base.users.join(", ")}</p>}
                        <ul className="pb-2 text-sm tabular-nums">
                          {d.ingredients.map((i) => (
                            <li key={`${i.name}-${i.scope}`}>
                              {formatQuantity(i.quantity, i.unit)} · {i.name}
                              {i.scope === "athlete" && <span className="text-zinc-500"> (pour toi en plus)</span>}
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
                    {canEdit && rid !== undefined && <CookedDay week={week} recipeId={rid} part="batch" title={d.title} cookedOn={cookedOn} today={today} />}
                  </li>
                );
              })}
            </ul>
          </Part>
        )}
        {midweek && midweek.items.length > 0 && (
          <Part title={`Mercredi soir : ${formatDuration(midweek.activeMin)} de cuisine`}>
            <ul className="flex flex-col divide-y divide-zinc-100 pb-2 dark:divide-zinc-800">
              {midweek.items.map((m) => {
                const rid = idBySlug.get(m.slug);
                const task = rid === undefined ? null : { week, recipeId: rid, part: "midweek" as const, title: m.title, cookedOn: cooked.get(cookedKey(rid, "midweek")) };
                return (
                  <li key={m.slug}>
                    <details>
                      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 font-medium">
                        <span>{m.title}</span>
                        <span className="shrink-0 text-xs font-normal text-zinc-500">{formatQuantity(m.cookedG, "g")} cuits</span>
                      </summary>
                      <p className="text-xs text-zinc-600 dark:text-zinc-400">
                        {APPLIANCE_LABEL[m.appliance]}, {m.activeMin} min de travail{m.autonomousMin > 0 && `, ${m.autonomousMin} min de cuisson`}{(m.rounds ?? 1) > 1 && `, en ${m.rounds} fournées`}, puis{" "}
                        {m.vacuum ? "sous vide au frigo" : "en boîtes au frigo"} pour {m.dates.map((x) => formatDay(x, isoWeekday(x))).join(", ")}
                      </p>
                      <ul className="pb-2 text-sm tabular-nums">{m.ingredients.map((i) => <li key={`${i.name}-${i.scope}`}>{formatQuantity(i.quantity, i.unit)} · {i.name}</li>)}</ul>
                    </details>
                    {canEdit && task && <><div className="pb-2"><CookedToggle {...task} /></div><CookedDay {...task} today={today} /></>}
                  </li>
                );
              })}
            </ul>
          </Part>
        )}
        {evening.length > 0 && (
          <Part title="Cuisiné le jour même, pas dimanche">
            <ul className="flex flex-col gap-1 pb-3 text-sm">
              {evening.map((d) => <li key={d.slug} className="flex justify-between gap-2"><span>{nameOf(d.slug, d.title)}</span><span className="shrink-0 tabular-nums text-zinc-500">{d.cookMin} min</span></li>)}
            </ul>
          </Part>
        )}
        <Part title="Le plan en 4 phases">
          <div className="flex flex-col gap-4 pb-3">
            {plan.phases.filter((ph) => ph.tasks.length > 0).map((ph) => (
              <section key={ph.phase}>
                <h2 className="font-semibold">Phase {ph.phase} : {ph.title.toLowerCase()}</h2>
                <ol className="mt-1 flex flex-col gap-2 text-sm">
                  {ph.tasks.map((t) => (
                    <li key={t.id} className="flex gap-3">
                      <span className="w-14 shrink-0 font-semibold tabular-nums">{formatT(t.start)}</span>
                      <div className="min-w-0">
                        <p>{nameOf(t.recipeSlug, t.label)}</p>
                        <p className="text-xs text-zinc-500">
                          {APPLIANCE_LABEL[t.appliance]}{t.ovenTempC && !APPLIANCE_LABEL[t.appliance].includes("°C") ? ` ${t.ovenTempC} °C` : ""}, {t.activeMin} min de travail
                          {t.autonomousMin > 0 && `, ${t.autonomousMin} min de cuisson`}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            ))}
          </div>
        </Part>
      </details>
    </>
  );
}

const Part = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <details className="border-t border-zinc-100 dark:border-zinc-800">
    <summary className={summary}>{title}</summary>
    {children}
  </details>
);

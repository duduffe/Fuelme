import { batchStepAction, skipDishAction, startBatchAction, undoBatchStepAction } from "@/app/batch/actions";
import { MORE_MIN, type BatchLive, type LiveEvent, type LiveLine, type LiveStep } from "@/domain/batchLive";
import { unbroken } from "@/domain/text";
import { BatchClock, Countdown } from "./BatchClock";
import { APPLIANCE_LABEL } from "./labels";
import { TapButton } from "./TapButton";

const lower = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
const MAIN = "bg-green-700 text-white";
const QUIET = "bg-zinc-100 dark:bg-zinc-800";
const box = "rounded-2xl bg-white p-4 shadow-sm dark:bg-zinc-900";
const caption = "text-xs font-semibold uppercase tracking-wide text-zinc-500";
const big = "min-h-12 w-full text-base font-semibold";

function Tap({ week, id, children, className = "" }: { week: string; id: string; children: React.ReactNode; className?: string }) {
  return (
    <form action={batchStepAction} className="flex-1">
      <input type="hidden" name="week" value={week} />
      <TapButton name="step" value={id} className={`${big} ${className}`}>{children}</TapButton>
    </form>
  );
}

const Lines = ({ lines }: { lines: readonly LiveLine[] }) => (
  <ul className="flex flex-col gap-2 text-[17px] leading-snug">
    {lines.map((l) => (
      <li key={l.text}>
        {unbroken(l.text)}
        {l.sub && <ul className="mt-1 flex flex-col gap-0.5 border-l-2 border-zinc-200 pl-3 tabular-nums dark:border-zinc-700">{l.sub.map((s) => <li key={s}>{unbroken(s)}</li>)}</ul>}
      </li>
    ))}
  </ul>
);

/** « Quinoa, la suite » : un rappel au milieu d'une cuisson porte le nom du plat. */
const eventName = (e: LiveEvent) => (e.end || e.id.endsWith("!ranger") ? e.title : `${e.title}, la suite`);

/** Le matériel de l'étape : « Four, moitié du haut, 200 °C », « Monsieur Cuisine ». */
function place(s: LiveStep): string | null {
  if (s.kind === "assemblage") return s.appliance === "foodsaver" ? APPLIANCE_LABEL.foodsaver : null;
  if (s.appliance === "aucun") return null;
  if (s.appliance === "plaque_induction") return "Grande casserole";
  if (!["four_180", "four_basse_temp", "air_fry"].includes(s.appliance)) return APPLIANCE_LABEL[s.appliance];
  return `Four${s.half ? `, moitié du ${s.half}` : ""}`;
}

function Reminder({ week, event: e }: { week: string; event: LiveEvent }) {
  return (
    <section aria-label="À faire maintenant" className="rounded-2xl border-2 border-amber-500 bg-amber-50 p-4 dark:bg-amber-950">
      <h2 className="text-xl font-bold leading-tight">{unbroken(e.title)}</h2>
      <div className="mt-2"><Lines lines={e.lines.map((text) => ({ text }))} /></div>
      <div className="mt-3 flex gap-2">
        <Tap week={week} id={e.id} className={MAIN}>C&apos;est fait</Tap>
        {e.end && <Tap week={week} id={e.id.replace(/!fin$/, "!plus")} className="bg-white dark:bg-zinc-900">{MORE_MIN} min de plus</Tap>}
      </div>
    </section>
  );
}

function StepCard({ week, step: s, recipeId, canSkip }: { week: string; step: LiveStep; recipeId: number | undefined; canSkip: boolean }) {
  const where = place(s);
  return (
    <section aria-label="Maintenant" className={`${box} border-2 border-zinc-900 dark:border-zinc-100`}>
      <p className={caption}>Maintenant · <span className="normal-case">{s.activeMin} min</span></p>
      <h2 className="mt-1 text-2xl font-bold leading-tight">{unbroken(s.title)}</h2>
      {(where || s.forDish) && <p className="text-zinc-600 dark:text-zinc-400">{[where, s.forDish && `pour « ${s.forDish} »`].filter(Boolean).join(", ")}</p>}
      {s.ingredients.length > 0 && (
        <div className="mt-3 rounded-xl bg-zinc-100 p-3 dark:bg-zinc-800">
          <p className="text-sm font-semibold">Il te faut</p>
          <ul className="mt-1 flex flex-col gap-0.5 tabular-nums">{s.ingredients.map((i) => <li key={i}>{unbroken(i)}</li>)}</ul>
        </div>
      )}
      <div className="mt-3"><Lines lines={s.lines} /></div>
      {s.kids && <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-400">{unbroken(`Avec les enfants : ${lower(s.kids)}.`)}</p>}
      <div className="mt-4 flex"><Tap week={week} id={s.id} className={MAIN}>{s.cooksFor ? "C'est lancé" : "C'est fait"}</Tap></div>
      {canSkip && recipeId !== undefined && s.kind === "cuisson" && !s.forDish && (
        <details className="mt-1">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-center text-sm text-zinc-500 [&::-webkit-details-marker]:hidden">Un problème avec ce plat ?</summary>
          <form action={skipDishAction}>
            <input type="hidden" name="week" value={week} />
            <TapButton name="recipe" value={String(recipeId)} className={`${big} ${QUIET}`}>Fais sans ce plat</TapButton>
          </form>
        </details>
      )}
    </section>
  );
}

/** Le batch en cours : une seule étape à l'écran, ce qui sort du four d'abord, puis ce qui cuit. */
export function BatchNow({ week, live, ready, hour, recipeIds, canSkip, notified }: {
  week: string;
  live: BatchLive;
  /** Une fois fini : « Ta semaine est prête. », ou ce qui reste à cuire mercredi. */
  ready: string;
  /** « 15 h 42 », à l'heure de la maison. */
  hour: (ms: number) => string;
  recipeIds: ReadonlyMap<string, number>;
  canSkip: boolean;
  /** Telegram est branché : les rappels arrivent même écran verrouillé. */
  notified: boolean;
}) {
  const { step, waitUntil, due, coming } = live;
  // Pendant une pause, un rappel peut tomber avant l'étape suivante.
  const back = waitUntil === null ? null : coming[0] && coming[0].at < waitUntil ? { at: coming[0].at, what: eventName(coming[0]) } : { at: waitUntil, what: step?.title ?? "" };
  return (
    <div className="flex flex-col gap-3">
      <BatchClock at={[...coming.map((e) => e.at), ...(waitUntil ? [waitUntil] : [])]} />
      {step && (
        <div>
          <p className="flex justify-between text-sm tabular-nums text-zinc-600 dark:text-zinc-400"><span>Étape {live.n} sur {live.total}</span><span>Fini vers {hour(live.endsAt)}</span></p>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800"><div className="h-full bg-green-700" style={{ width: `${Math.round(((live.n - 1) / live.total) * 100)}%` }} /></div>
        </div>
      )}
      {due.map((e) => <Reminder key={e.id} week={week} event={e} />)}
      {step && waitUntil === null && <StepCard week={week} step={step} recipeId={step.recipeSlug ? recipeIds.get(step.recipeSlug) : undefined} canSkip={canSkip} />}
      {step && back && due.length === 0 && (
        <section aria-label="Pause" className={`${box} border border-zinc-200 dark:border-zinc-800`}>
          <h2 className="text-2xl font-bold leading-tight">{unbroken(`Rien à faire avant ${hour(back.at)}`)}</h2>
          <p className="mt-1 text-[17px]">{notified ? "Un message Telegram te rappelle." : "Laisse cette page ouverte : elle sonne."}</p>
          <p className="mt-2 text-zinc-600 dark:text-zinc-400">{unbroken(`Ensuite : ${lower(back.what)}.`)}</p>
        </section>
      )}
      {live.finished && (
        <section aria-label="Terminé" className="rounded-2xl border-2 border-green-700 bg-green-50 p-4 dark:bg-green-950">
          <h2 className="text-2xl font-bold">Le batch est fini ✓</h2>
          <p className="mt-1 text-[17px]">{coming[0] ? unbroken(`À ${hour(coming[0].at)}, range les dernières boîtes. ${coming[0].lines.join(" ")}`) : ready}</p>
        </section>
      )}
      {coming.length > 0 && !live.finished && (
        <section aria-label="Ça cuit" className={`${box} border border-zinc-200 dark:border-zinc-800`}>
          <p className={caption}>En cours</p>
          <ul className="mt-1 flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
            {coming.map((e) => (
              <li key={e.id} className="flex min-h-11 items-center justify-between gap-3 py-1">
                <span className="min-w-0"><span className="font-medium">{unbroken(eventName(e))}</span><span className="block text-sm text-zinc-500">{hour(e.at)}, <Countdown to={e.at} /></span></span>
                {e.end && <form action={batchStepAction} className="shrink-0"><input type="hidden" name="week" value={week} /><TapButton name="step" value={e.id} className={QUIET}>Déjà cuit</TapButton></form>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {step && waitUntil === null && live.next && <p className="px-1 text-sm text-zinc-600 dark:text-zinc-400">{unbroken(`Ensuite : ${lower(live.next)}.`)}</p>}
      <form action={undoBatchStepAction} className="self-center">
        <input type="hidden" name="week" value={week} />
        <TapButton className="text-zinc-500 underline underline-offset-4">Revenir à l&apos;étape d&apos;avant</TapButton>
      </form>
    </div>
  );
}

/** Avant de commencer : ce qui l'attend, et un bouton. */
export function BatchStart({ week, part, title, lines, dishes, today }: { week: string; part: "batch" | "midweek"; title: string; lines: readonly string[]; dishes: readonly string[]; today: boolean }) {
  return (
    <section className={`${box} border-2 border-zinc-900 dark:border-zinc-100`}>
      <h2 className="text-2xl font-bold leading-tight">{unbroken(title)}</h2>
      <div className="mt-2"><Lines lines={lines.map((text) => ({ text }))} /></div>
      <form action={startBatchAction} className="mt-4">
        <input type="hidden" name="week" value={week} />
        <input type="hidden" name="part" value={part} />
        <TapButton className={`${big} ${today ? MAIN : QUIET}`}>{today ? "Je commence" : "Je commence maintenant"}</TapButton>
      </form>
      <details className="mt-1">
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-zinc-600 dark:text-zinc-400">Ce que tu vas cuisiner</summary>
        <ul className="flex flex-col gap-1 pb-1">{dishes.map((d) => <li key={d}>{d}</li>)}</ul>
      </details>
    </section>
  );
}

import Link from "next/link";
import { redirect } from "next/navigation";
import { BottomNav } from "@/components/BottomNav";
import { FlashBanner } from "@/components/FlashBanner";
import { TapButton } from "@/components/TapButton";
import { SHORT_LABEL } from "@/domain/checklist";
import { EXTRA_KEY, OFF_PLAN_LABEL, OFF_PLAN_SIZES } from "@/domain/offPlan";
import { SURPRISE_GROUPS, surpriseChoices, type SurpriseChoice } from "@/domain/surprise";
import { MEAL_SLOTS } from "@/domain/types";
import { readFlash } from "@/server/flash";
import { localNow } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { currentRole, currentView } from "@/server/session";
import { surpriseState } from "@/server/surprise";
import { loadContext } from "@/server/telegram/context";
import { surpriseAction } from "./actions";

export const dynamic = "force-dynamic";

const row = "flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white px-4 text-left text-base font-medium dark:border-zinc-800 dark:bg-zinc-900";
const small = "bg-zinc-200 px-1 dark:bg-zinc-800";

/** Une situation qui demande une seule précision : elle s'ouvre sur place. */
function Unfold({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <details className="group">
      <summary className={`${row} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>{label} <span aria-hidden className="text-zinc-400 transition-transform group-open:rotate-180">▾</span></summary>
      <div className="flex flex-col gap-3 p-3">{children}</div>
    </details>
  );
}

function Choice({ choice: c, meals }: { choice: SurpriseChoice; meals: readonly (readonly [string, string])[] }) {
  if (c.id === "other")
    return (
      <Unfold label={c.label}>
        {[...meals, [EXTRA_KEY, "En plus des repas"] as const].map(([key, label]) => (
          <form key={key} action={surpriseAction} aria-label={label}>
            <p className="mb-1 font-medium">{label}</p>
            <div className="grid grid-cols-3 gap-1">
              {OFF_PLAN_SIZES.map((s) => <TapButton key={s} name="choice" value={`off:${s}:${key}`} className={small}>{OFF_PLAN_LABEL[s]}</TapButton>)}
            </div>
          </form>
        ))}
      </Unfold>
    );
  if (c.options)
    return (
      <Unfold label={c.label}>
        <form action={surpriseAction} aria-label={c.label} className={`grid gap-1 ${c.options.length > 4 ? "grid-cols-4" : "grid-cols-2"}`}>
          {c.options.map((o) => <TapButton key={o.id} name="choice" value={o.id} className={small}>{o.label}</TapButton>)}
        </form>
      </Unfold>
    );
  return (
    <form action={surpriseAction}>
      <TapButton name="choice" value={c.id} className={`${row} !text-base`}>{c.label} <span aria-hidden className="text-zinc-400">›</span></TapButton>
    </form>
  );
}

/** « Un imprévu ? » : une situation, une réponse toute prête. Rien d'autre à calculer ni à décider. */
export default async function SurprisePage() {
  const role = await currentRole();
  if (!role) redirect("/login");
  if (role !== "athlete" || (await currentView(role)) !== "athlete") redirect("/");
  const db = getDb();
  const now = localNow();
  const { plan, tomorrowPlan, checks } = loadContext(db, now.date, now);
  const flash = await readFlash();
  const meals = MEAL_SLOTS.filter((s) => checks.some((c) => c.key === s && c.state === "todo")).map((s) => [s, SHORT_LABEL[s]] as const);
  const choices = surpriseChoices(plan, tomorrowPlan, now, surpriseState(db, now));
  return (
    <div className="flex flex-col gap-4 pb-24">
      <header className="flex items-center gap-1">
        <Link href="/" className="-ml-2 flex min-h-11 min-w-11 items-center justify-center text-2xl" aria-label="Retour">‹</Link>
        <h1 className="text-2xl font-bold">Un imprévu ?</h1>
      </header>
      {flash && <FlashBanner key={Date.now()} message={flash} />}
      <p>Touche ta situation, je te donne la suite.</p>
      {SURPRISE_GROUPS.filter((g) => choices.some((c) => c.group === g)).map((g) => (
        <section key={g} aria-label={g} className="flex flex-col gap-2">
          <h2 className="font-semibold">{g}</h2>
          <ul className="flex flex-col gap-2">
            {choices.filter((c) => c.group === g).map((c) => <li key={c.id}><Choice choice={c} meals={meals} /></li>)}
          </ul>
        </section>
      ))}
      <BottomNav active="/" />
    </div>
  );
}

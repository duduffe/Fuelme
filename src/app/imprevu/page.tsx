import Link from "next/link";
import { redirect } from "next/navigation";
import { BottomNav } from "@/components/BottomNav";
import { FlashBanner } from "@/components/FlashBanner";
import { TapButton } from "@/components/TapButton";
import { SHORT_LABEL } from "@/domain/checklist";
import { EXTRA_KEY, OFF_PLAN_LABEL, OFF_PLAN_SIZES } from "@/domain/offPlan";
import { surpriseChoices } from "@/domain/surprise";
import { MEAL_SLOTS } from "@/domain/types";
import { readFlash } from "@/server/flash";
import { localNow } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { currentRole, currentView } from "@/server/session";
import { loadContext } from "@/server/telegram/context";
import { surpriseAction } from "./actions";

export const dynamic = "force-dynamic";

const row = "flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl border border-zinc-200 bg-white px-4 text-left text-base font-medium dark:border-zinc-800 dark:bg-zinc-900";

/** « Un imprévu ? » : une situation, une réponse toute prête. Rien d'autre à calculer ni à décider. */
export default async function SurprisePage() {
  const role = await currentRole();
  if (!role) redirect("/login");
  if (role !== "athlete" || (await currentView(role)) !== "athlete") redirect("/");
  const db = getDb();
  const now = localNow();
  const { plan, tomorrowPlan, checks } = loadContext(db, now.date, now);
  const flash = await readFlash();
  const meals = MEAL_SLOTS.filter((s) => checks.some((c) => c.key === s && c.state === "todo"));
  return (
    <div className="flex flex-col gap-3 pb-24">
      <header className="flex items-center gap-1">
        <Link href="/" className="-ml-2 flex min-h-11 min-w-11 items-center justify-center text-2xl" aria-label="Retour">‹</Link>
        <h1 className="text-2xl font-bold">Un imprévu ?</h1>
      </header>
      {flash && <FlashBanner key={Date.now()} message={flash} />}
      <p>Touche ta situation, je te donne la suite.</p>
      <ul className="flex flex-col gap-2">
        {surpriseChoices(plan, tomorrowPlan, now).map((c) => (
          <li key={c.id}>
            {c.id === "sos" ? (
              <Link href="/sos" className={row}>{c.label} <span aria-hidden className="text-zinc-400">›</span></Link>
            ) : c.id === "other" ? (
              <details className="group">
                <summary className={`${row} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>{c.label} <span aria-hidden className="text-zinc-400 transition-transform group-open:rotate-180">▾</span></summary>
                <div className="flex flex-col gap-3 p-3">
                  {[...meals.map((s) => [s, SHORT_LABEL[s]] as const), [EXTRA_KEY, "En plus des repas"] as const].map(([key, label]) => (
                    <form key={key} action={surpriseAction} aria-label={label}>
                      <p className="mb-1 font-medium">{label}</p>
                      <div className="grid grid-cols-3 gap-1">
                        {OFF_PLAN_SIZES.map((s) => <TapButton key={s} name="choice" value={`off:${s}:${key}`} className="bg-zinc-200 px-1 dark:bg-zinc-800">{OFF_PLAN_LABEL[s]}</TapButton>)}
                      </div>
                    </form>
                  ))}
                </div>
              </details>
            ) : (
              <form action={surpriseAction}>
                <TapButton name="choice" value={c.id} className={`${row} !text-base`}>{c.label} <span aria-hidden className="text-zinc-400">›</span></TapButton>
              </form>
            )}
          </li>
        ))}
      </ul>
      <BottomNav active="/" />
    </div>
  );
}

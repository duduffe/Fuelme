import Link from "next/link";
import { redirect } from "next/navigation";
import { FlashBanner } from "@/components/FlashBanner";
import { TapButton } from "@/components/TapButton";
import { Card } from "@/components/ui";
import { byWeekday, USUAL_KIND_KEYS, USUAL_KINDS } from "@/domain/usualSessions";
import { getSetting } from "@/server/db/settings";
import { readFlash } from "@/server/flash";
import { getDb } from "@/server/runtime";
import { currentRole } from "@/server/session";
import { saveUsualAction } from "./actions";

export const dynamic = "force-dynamic";

const DAYS = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];
const field = "min-h-11 rounded-xl border border-zinc-300 bg-white px-2 text-base tabular-nums dark:border-zinc-700 dark:bg-zinc-950";

/** Heures habituelles de séance : à confirmer une seule fois. */
export default async function UsualSessionsPage() {
  const role = await currentRole();
  if (!role) redirect("/login");
  if (role !== "athlete") redirect("/");
  const { confirmedOn, items } = getSetting(getDb(), "usual_sessions");
  const flash = await readFlash();
  const list = [...items].sort(byWeekday);

  return (
    <div className="flex flex-col gap-4 pb-8">
      <header className="flex items-center gap-2">
        <Link href="/" className="flex min-h-11 min-w-11 items-center justify-center text-2xl" aria-label="Retour">‹</Link>
        <h1 className="text-xl font-bold">Mes heures de séance</h1>
      </header>
      {flash && <FlashBanner message={flash} />}

      <form action={saveUsualAction} className="flex flex-col gap-4">
        <Card>
          <p className="text-[15px]">
            {confirmedOn
              ? "Tes repas, ta gourde et ta semaine se calent sur ces heures."
              : "Tout est déjà rempli. Corrige une heure si besoin, puis valide : je ne te le redemanderai plus."}
          </p>
          <ul className="mt-3 flex flex-col divide-y divide-zinc-100 dark:divide-zinc-800">
            {list.map((i, n) => (
              <li key={`${i.weekday}${i.kind}`} className="py-3">
                <input type="hidden" name={`weekday_${n}`} value={i.weekday} />
                <input type="hidden" name={`kind_${n}`} value={i.kind} />
                <input type="hidden" name={`from_${n}`} value={i.from ?? ""} />
                <p className="font-semibold">
                  {DAYS[i.weekday - 1]} · {USUAL_KINDS[i.kind].label}
                  {i.from && <span className="ml-1 text-sm font-normal text-zinc-500">à partir du {i.from.split("-").reverse().slice(0, 2).join("/")}</span>}
                </p>
                <div className="mt-1 flex items-center gap-2">
                  <input type="time" name={`time_${n}`} defaultValue={i.time} required aria-label={`Heure, ${DAYS[i.weekday - 1]} ${USUAL_KINDS[i.kind].label}`} className={`${field} w-28`} />
                  <input type="number" name={`duration_${n}`} defaultValue={i.durationMin} min={10} max={300} required inputMode="numeric" aria-label={`Durée en minutes, ${DAYS[i.weekday - 1]} ${USUAL_KINDS[i.kind].label}`} className={`${field} w-20`} />
                  <span className="text-sm text-zinc-500">min</span>
                  <label className="ml-auto flex min-h-11 items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400">
                    <input type="checkbox" name={`off_${n}`} className="size-5" />
                    Retirer
                  </label>
                </div>
              </li>
            ))}
          </ul>
          <TapButton className="mt-3 min-h-12 w-full bg-green-700 text-base font-semibold text-white">{confirmedOn ? "Enregistrer" : "C'est bon, garde ces heures"}</TapButton>
        </Card>

        <details className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium">Ajouter une séance</summary>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <select name="weekday_new" defaultValue="" aria-label="Jour" className={field}>
              <option value="">Jour</option>
              {DAYS.map((d, k) => <option key={d} value={k + 1}>{d}</option>)}
            </select>
            <select name="kind_new" defaultValue={USUAL_KIND_KEYS[0]} aria-label="Séance" className={field}>
              {USUAL_KIND_KEYS.map((k) => <option key={k} value={k}>{USUAL_KINDS[k].label}</option>)}
            </select>
            <input type="time" name="time_new" aria-label="Heure" className={field} />
            <input type="number" name="duration_new" min={10} max={300} placeholder="Minutes" inputMode="numeric" aria-label="Durée en minutes" className={field} />
          </div>
          <TapButton className="mt-3 w-full bg-zinc-100 text-base dark:bg-zinc-800">Ajouter et enregistrer</TapButton>
        </details>
      </form>
    </div>
  );
}

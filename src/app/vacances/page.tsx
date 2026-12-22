import Link from "next/link";
import { redirect } from "next/navigation";
import { ConfirmSubmit } from "@/components/ConfirmSubmit";
import { FlashBanner } from "@/components/FlashBanner";
import { TapButton } from "@/components/TapButton";
import { Card, formatDay } from "@/components/ui";
import { addDays, isoWeekday } from "@/domain/time";
import { vacationOn, VACATION_RULES, VACATION_TIPS } from "@/domain/vacation";
import { readFlash } from "@/server/flash";
import { localNow } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { currentRole } from "@/server/session";
import { loadVacations } from "@/server/vacations";
import { addVacationAction, deleteVacationAction, stopVacationAction } from "./actions";

export const dynamic = "force-dynamic";

const input = "min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3 tabular-nums dark:border-zinc-700 dark:bg-zinc-950";
const day = (d: string) => formatDay(d, isoWeekday(d));

/** Mode vacances : périodes sans menu ni batch, avec des repères simples et les séries en pause. */
export default async function VacationsPage() {
  const role = await currentRole();
  if (!role) redirect("/login");
  const canEdit = role === "athlete";
  const today = localNow().date;
  const all = loadVacations(getDb());
  const current = vacationOn(all, today);
  const list = all.filter((v) => v.to >= addDays(today, -VACATION_RULES.maxLateDays));
  const flash = await readFlash();

  return (
    <div className="flex flex-col gap-4 pb-8">
      <header className="flex items-center gap-2">
        <Link href="/menu" className="flex min-h-11 min-w-11 items-center justify-center text-2xl" aria-label="Retour">‹</Link>
        <h1 className="text-xl font-bold">Vacances</h1>
      </header>
      {flash && <FlashBanner message={flash} />}

      <Card>
        <h2 className="font-semibold">🏖 Quelques jours sans Fuelme</h2>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Pas de menu, de courses ni de batch ces jours-là, pour toute la famille. Pas de déficit non plus, et tes séries t&apos;attendent : un jour de vacances ne casse rien.
        </p>
        {canEdit && current && (
          <form action={stopVacationAction} className="mt-3">
            <TapButton className="w-full bg-zinc-900 text-base text-white dark:bg-zinc-100 dark:text-zinc-900">Je suis rentrée</TapButton>
          </form>
        )}
        {list.length > 0 && (
          <ul className="mt-3 flex flex-col gap-2">
            {list.map((v) => (
              <li key={v.id} className="flex items-center justify-between gap-2 rounded-xl bg-zinc-50 p-3 text-sm dark:bg-zinc-800">
                <span>
                  <span className="font-medium">{v.from === v.to ? day(v.from) : `Du ${day(v.from)} au ${day(v.to)}`}</span>
                  <span className="block text-xs text-zinc-500">{v.to < today ? "Terminées" : v.from <= today ? "En cours" : "À venir"}</span>
                </span>
                {canEdit && (
                  <form action={deleteVacationAction}>
                    <input type="hidden" name="id" value={v.id} />
                    <ConfirmSubmit message="Retirer ces vacances ?" className="min-h-11 rounded-xl px-3 text-sm text-red-700 dark:text-red-400">Retirer</ConfirmSubmit>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
        {canEdit && (
          <form action={addVacationAction} className="mt-4 flex flex-col gap-3 border-t border-zinc-100 pt-3 dark:border-zinc-800">
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-sm">
                Du
                <input type="date" name="from" required defaultValue={today} min={addDays(today, -VACATION_RULES.maxLateDays)} className={input} />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                Au (inclus)
                <input type="date" name="to" required defaultValue={addDays(today, 6)} className={input} />
              </label>
            </div>
            <TapButton className={`w-full text-base ${current ? "bg-zinc-100 dark:bg-zinc-800" : "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"}`}>Partir en vacances</TapButton>
          </form>
        )}
      </Card>

      <Card>
        <h2 className="font-semibold">Mes repères sur place</h2>
        <ul className="mt-1 list-disc pl-5 text-sm">{VACATION_TIPS.map((t) => <li key={t}>{t}</li>)}</ul>
      </Card>
    </div>
  );
}

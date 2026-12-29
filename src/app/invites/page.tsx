import Link from "next/link";
import { redirect } from "next/navigation";
import { ConfirmSubmit } from "@/components/ConfirmSubmit";
import { FlashBanner } from "@/components/FlashBanner";
import { TapButton } from "@/components/TapButton";
import { Card } from "@/components/ui";
import { PartyFields } from "@/components/GuestParty";
import { withoutText } from "@/domain/without";
import { guestMealName, partySummary } from "@/domain/guests";
import { addDays, weekStart } from "@/domain/time";
import { getSetting } from "@/server/db/settings";
import { readFlash } from "@/server/flash";
import { localNow } from "@/server/guard";
import { loadGuests } from "@/server/guests";
import { getDb } from "@/server/runtime";
import { currentRole } from "@/server/session";
import { addGuestStayAction, deleteGuestStayAction } from "./actions";

export const dynamic = "force-dynamic";

const input = "min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3 tabular-nums dark:border-zinc-700 dark:bg-zinc-950";
const ddmm = (d: string) => `${d.slice(8)}/${d.slice(5, 7)}`;

/** Invités : séjours sur une période (routine gardée) et rappel des repas invités ponctuels. */
export default async function GuestsPage() {
  const role = await currentRole();
  if (!role) redirect("/login");
  const canEdit = role === "athlete";
  const db = getDb();
  const today = localNow().date;
  const { stays, meals } = loadGuests(db);
  const household = getSetting(db, "household");
  const flash = await readFlash();
  const upcomingStays = stays.filter((s) => s.to >= today);
  const upcomingMeals = meals.filter((m) => m.date >= today);

  return (
    <div className="flex flex-col gap-4 pb-8">
      <header className="flex items-center gap-2">
        <Link href="/menu" className="flex min-h-11 min-w-11 items-center justify-center text-2xl" aria-label="Retour">‹</Link>
        <h1 className="text-xl font-bold">Invités</h1>
      </header>
      {flash && <FlashBanner message={flash} />}

      <Card>
        <h2 className="font-semibold">Invités sur une période</h2>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Ta routine ne change pas : le menu reste le même (sauf les plats qui contiennent ce qu&apos;ils ne mangent pas), et les quantités des déjeuners et dîners sont multipliées sur la période (courses et batch). Ta portion à toi ne bouge pas.
        </p>
        {upcomingStays.length === 0 && <p className="mt-2 text-sm text-zinc-500">Aucun invité prévu.</p>}
        <ul className="mt-2 flex flex-col gap-2">
          {upcomingStays.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-2 rounded-xl bg-zinc-50 p-3 text-sm dark:bg-zinc-800">
              <span className="min-w-0">
                <span className="font-medium">{s.label || "Invités"}</span> · {ddmm(s.from)} → {ddmm(s.to)}
                <span className="block text-xs text-zinc-500">
                  {partySummary(s)} · {s.slots.length === 2 ? "déjeuners et dîners" : s.slots[0] === "diner" ? "dîners" : "déjeuners"}{s.without?.length ? ` · ${withoutText(s.without)}` : ""}
                </span>
              </span>
              {canEdit && (
                <form action={deleteGuestStayAction}>
                  <input type="hidden" name="id" value={s.id} />
                  <ConfirmSubmit message="Retirer ces invités ?" className="min-h-11 rounded-xl px-3 text-sm text-red-700 dark:text-red-400">Retirer</ConfirmSubmit>
                </form>
              )}
            </li>
          ))}
        </ul>
        {canEdit && (
          <form action={addGuestStayAction} className="mt-4 flex flex-col gap-3 border-t border-zinc-100 pt-3 dark:border-zinc-800">
            <h3 className="text-sm font-semibold">Ajouter des invités</h3>
            <label className="flex flex-col gap-1 text-sm">
              Qui ? (facultatif)
              <input type="text" name="label" maxLength={60} placeholder="Mamie et Papi" className={input} />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-sm">
                Du
                <input type="date" name="from" required defaultValue={today} className={input} />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                Au (inclus)
                <input type="date" name="to" required defaultValue={addDays(today, 6)} className={input} />
              </label>
            </div>
            <PartyFields childPortion={household.childPortion} />
            <fieldset className="flex gap-2 text-sm">
              <legend className="mb-1">Repas partagés</legend>
              {(["dejeuner", "diner"] as const).map((s) => (
                <label key={s} className="flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-xl bg-zinc-100 has-[:checked]:bg-sky-600 has-[:checked]:text-white dark:bg-zinc-800">
                  <input type="checkbox" name="slots" value={s} defaultChecked className="sr-only" />
                  {s === "dejeuner" ? "Déjeuners" : "Dîners"}
                </label>
              ))}
            </fieldset>
            <TapButton className="w-full bg-zinc-900 text-base text-white dark:bg-zinc-100 dark:text-zinc-900">Ajouter</TapButton>
          </form>
        )}
      </Card>

      <Card>
        <h2 className="font-semibold">Repas invités</h2>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Pour une invitation ponctuelle, ouvre le menu et touche « 👥 J&apos;ai des invités » sous le déjeuner ou le dîner concerné.
        </p>
        <ul className="mt-2 flex flex-col gap-2">
          {upcomingMeals.map((m) => (
            <li key={m.id}>
              <Link href={`/menu/invites?w=${weekStart(m.date)}&d=${m.date}&slot=${m.slot}`} className="flex min-h-11 items-center justify-between rounded-xl bg-zinc-50 p-3 text-sm dark:bg-zinc-800">
                <span>
                  <span className="font-medium first-letter:uppercase">{guestMealName(m)}</span>
                  <span className="block text-xs text-zinc-500">{partySummary(m)}{m.without?.length ? ` · ${withoutText(m.without)}` : ""}{m.lighten ? " · autres repas allégés" : ""}</span>
                </span>
                <span aria-hidden className="text-zinc-400">›</span>
              </Link>
            </li>
          ))}
        </ul>
        <Link href="/menu" className="mt-3 flex min-h-11 items-center justify-center rounded-xl border border-zinc-300 text-sm font-medium dark:border-zinc-700">Ouvrir le menu</Link>
      </Card>
    </div>
  );
}

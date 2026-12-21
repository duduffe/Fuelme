import Link from "next/link";
import { redirect } from "next/navigation";
import { TapButton } from "@/components/TapButton";
import { Card, formatDay } from "@/components/ui";
import { isoWeekday } from "@/domain/time";
import { TREATS } from "@/domain/treats";
import { localNow } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { treatDinners } from "@/server/services/treats";
import { currentRole } from "@/server/session";
import { placeTreatAction } from "../actions";

export const dynamic = "force-dynamic";

/** Récompense gagnée : choisir le dîner que le plat remplace. */
export default async function TreatPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const role = await currentRole();
  if (!role) redirect("/login");
  if (role !== "athlete") redirect("/menu");
  const { plat } = await searchParams;
  const treat = TREATS.find((t) => t.slug === plat);
  if (!treat) redirect("/");
  const now = localNow();
  const dinners = treatDinners(getDb(), treat.slug, now) ?? [];

  return (
    <div className="flex flex-col gap-4 pb-8">
      <header className="flex items-center gap-2">
        <Link href="/" className="flex min-h-11 min-w-11 items-center justify-center text-2xl" aria-label="Retour">‹</Link>
        <div>
          <h1 className="text-xl font-bold">🎁 Ma récompense au menu</h1>
          <p className="text-sm text-zinc-500">{treat.title}</p>
        </div>
      </header>
      <p className="text-sm">Quel dîner veux-tu remplacer ? Les ingrédients s&apos;ajoutent à ta liste de courses.</p>
      {dinners.length === 0 && (
        <Card>
          <p className="text-sm">Aucun dîner disponible pour l&apos;instant. Génère d&apos;abord le <Link href="/menu" className="font-medium text-sky-700 dark:text-sky-400">menu de la semaine</Link>, puis reviens ici.</p>
        </Card>
      )}
      <ul className="flex flex-col gap-2">
        {dinners.map((d) => (
          <li key={d.date}>
            <form action={placeTreatAction}>
              <input type="hidden" name="plat" value={treat.slug} />
              <input type="hidden" name="date" value={d.date} />
              <TapButton className="flex w-full flex-col items-start gap-1 rounded-2xl border border-zinc-200 bg-white p-3 text-left dark:border-zinc-800 dark:bg-zinc-900">
                <span className="font-medium">{formatDay(d.date, isoWeekday(d.date))}{d.date === now.date && " (ce soir)"}</span>
                <span className="text-sm text-zinc-500">{d.current ? `Remplace : ${d.current}` : "Rien de prévu"}</span>
                {d.batch && <span className="text-xs text-amber-700 dark:text-amber-400">Plat du batch : vérifie qu&apos;il n&apos;est pas déjà cuisiné</span>}
              </TapButton>
            </form>
          </li>
        ))}
      </ul>
    </div>
  );
}

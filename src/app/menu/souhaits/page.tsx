import Link from "next/link";
import { redirect } from "next/navigation";
import { TapButton } from "@/components/TapButton";
import { Card } from "@/components/ui";
import { parseWeek } from "@/components/WeekNav";
import { WithoutFields } from "@/components/WithoutFields";
import { weekStart } from "@/domain/time";
import { weekName } from "@/domain/weekNav";
import { localNow } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { defaultMenuWeek } from "@/server/services/menu";
import { currentRole } from "@/server/session";
import { weekWish } from "@/server/wishes";
import { saveWishAction } from "../actions";

export const dynamic = "force-dynamic";

/** « Semaine sans… » et « semaine pas chère ». */
export default async function WishesPage({ searchParams }: { searchParams: Promise<{ w?: string }> }) {
  const role = await currentRole();
  if (!role) redirect("/login");
  if (role !== "athlete") redirect("/menu");
  const today = localNow().date;
  const week = parseWeek((await searchParams).w, defaultMenuWeek(today), weekStart);
  const wish = weekWish(getDb(), week);
  return (
    <div className="flex flex-col gap-4 pb-8">
      <header className="flex items-center gap-2">
        <Link href={`/menu?w=${week}`} className="flex min-h-11 min-w-11 items-center justify-center text-2xl" aria-label="Retour">‹</Link>
        <div>
          <h1 className="text-xl font-bold">Une semaine sans… ou pas chère</h1>
          <p className="text-sm text-zinc-500">{weekName(week, today)}, à partir du lundi {week.slice(8)}/{week.slice(5, 7)}</p>
        </div>
      </header>
      <form action={saveWishAction} className="flex flex-col gap-4">
        <input type="hidden" name="week" value={week} />
        <Card>
          <h2 className="mb-2 font-semibold">Sans…</h2>
          <WithoutFields defaults={wish.without} />
          <p className="mt-3 text-xs text-zinc-500">
            Fuelme regarde les ingrédients de chaque plat, et change tout de suite les repas concernés. Tes en-cas de séance ne changent pas.
          </p>
          <p className="mt-1 text-xs text-zinc-500">Pour une allergie, vérifie aussi les étiquettes : Fuelme ne connaît pas la composition des produits tout prêts.</p>
        </Card>
        <Card>
          <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
            <span>
              <span className="font-semibold">Semaine pas chère</span>
              <span className="block text-xs text-zinc-500">
                Les plats les moins chers d&apos;abord, avec les mêmes portions et tes protéines. Avant les courses, le menu est refait ; les plats que tu as choisis toi-même restent.
              </span>
            </span>
            <input type="checkbox" name="cheap" defaultChecked={wish.cheap} className="h-6 w-6 shrink-0" />
          </label>
        </Card>
        <TapButton className="w-full bg-zinc-900 text-base text-white dark:bg-zinc-100 dark:text-zinc-900">Enregistrer</TapButton>
      </form>
      <p className="text-center text-sm text-zinc-500">
        Seulement pour des invités ? <Link href="/invites" className="font-medium text-sky-700 underline dark:text-sky-400">Note-le avec eux</Link> : les autres repas ne changent pas.
      </p>
    </div>
  );
}

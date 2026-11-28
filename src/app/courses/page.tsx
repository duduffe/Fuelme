import Link from "next/link";
import { redirect } from "next/navigation";
import { BottomNav } from "@/components/BottomNav";
import { TapButton } from "@/components/TapButton";
import { Card } from "@/components/ui";
import { parseWeek, WeekNav } from "@/components/WeekNav";
import { weekStart } from "@/domain/time";
import { localNow } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { defaultMenuWeek, liveWeek } from "@/server/services/menu";
import { currentRole } from "@/server/session";
import { toggleItemAction } from "../menu/actions";

export const dynamic = "force-dynamic";

const fmt = (q: number, unit: string) =>
  unit === "piece" ? `${q} pc` : q >= 1000 ? `${(q / 1000).toLocaleString("fr-FR")} ${unit === "g" ? "kg" : "L"}` : `${q} ${unit}`;

export default async function ShoppingPage({ searchParams }: { searchParams: Promise<{ w?: string; placard?: string }> }) {
  const role = await currentRole();
  if (!role) redirect("/login");
  const sp = await searchParams;
  const week = parseWeek(sp.w, defaultMenuWeek(localNow().date), weekStart);
  const stored = liveWeek(getDb(), week, localNow());
  const showPantry = sp.placard === "1";
  const checked = new Set(stored?.shopping.checked ?? []);
  const items = stored?.shopping.groups.flatMap((g) => g.items).filter((i) => showPantry || !i.pantry) ?? [];
  const done = items.filter((i) => checked.has(i.key)).length;
  const canEdit = role === "athlete";

  return (
    <div className="flex flex-col gap-4 pb-24">
      <h1 className="text-2xl font-bold">Liste de courses</h1>
      <WeekNav base="/courses" week={week} />
      {!stored ? (
        <Card>
          <p>Pas encore de menu pour cette semaine.</p>
          <Link href={`/menu?w=${week}`} className="mt-2 inline-block text-sky-600 underline">Générer le menu</Link>
        </Card>
      ) : (
        <>
          <div className="flex items-center justify-between text-sm">
            <span>{done} / {items.length} déjà au frigo ou dans le panier</span>
            <Link href={`/courses?w=${week}${showPantry ? "" : "&placard=1"}`} className="text-sky-600">
              {showPantry ? "Masquer le placard" : "Afficher le placard"}
            </Link>
          </div>
          {stored.shopping.groups.map((g) => {
            const visible = g.items.filter((i) => showPantry || !i.pantry);
            if (!visible.length) return null;
            return (
              <Card key={g.store}>
                <h2 className="mb-1 font-semibold">{g.label}</h2>
                <ul>
                  {visible.map((i) => {
                    const on = checked.has(i.key);
                    return (
                      <li key={i.key} className="border-t border-zinc-100 first:border-t-0 dark:border-zinc-800">
                        <form action={toggleItemAction}>
                          <input type="hidden" name="week" value={week} />
                          <input type="hidden" name="key" value={i.key} />
                          <TapButton pressed={on} className={`flex w-full items-center gap-3 px-0 text-left text-base font-normal ${canEdit ? "" : "pointer-events-none"}`}>
                            <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2 ${on ? "border-vert bg-vert text-white" : "border-zinc-300 dark:border-zinc-600"}`}>{on ? "✓" : ""}</span>
                            <span className={`flex-1 ${on ? "text-zinc-400 line-through" : ""}`}>
                              {i.name}
                              {i.pantry && <span className="ml-1 text-xs text-zinc-500">(placard)</span>}
                            </span>
                            <span className={`shrink-0 tabular-nums ${on ? "text-zinc-400" : "font-semibold"}`}>{fmt(i.quantity, i.unit)}</span>
                          </TapButton>
                        </form>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            );
          })}
        </>
      )}
      <BottomNav active="/courses" />
    </div>
  );
}

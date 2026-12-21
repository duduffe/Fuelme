import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { SLOT_LABEL } from "@/components/labels";
import { TapButton } from "@/components/TapButton";
import { Card, formatDay } from "@/components/ui";
import { isoWeekday, weekStart } from "@/domain/time";
import { dayName } from "@/domain/weekNav";
import { localNow } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { placementOptions } from "@/server/services/menu";
import { listRecipes } from "@/server/services/recipes";
import { currentRole } from "@/server/session";
import { placeMealAction } from "../actions";

export const dynamic = "force-dynamic";

const Params = z.object({ w: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), r: z.coerce.number().int().positive() });

/** « Mettre au menu » : les repas à venir de la semaine où ce plat convient. */
export default async function PlacePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const role = await currentRole();
  if (!role) redirect("/login");
  if (role !== "athlete") redirect("/frigo");
  const p = Params.safeParse(await searchParams);
  if (!p.success || weekStart(p.data.w) !== p.data.w) redirect("/frigo");
  const { w, r } = p.data;
  const db = getDb();
  const now = localNow();
  const byId = new Map(listRecipes(db).map((x) => [x.id, x]));
  const recipe = byId.get(r);
  if (!recipe) redirect(`/frigo?w=${w}`);
  const all = placementOptions(db, w, [r], now).get(r) ?? [];
  const options = all.filter((o) => o.ok);

  return (
    <div className="flex flex-col gap-4 pb-8">
      <header className="flex items-center gap-2">
        <Link href={`/frigo?w=${w}`} className="flex min-h-11 min-w-11 items-center justify-center text-2xl" aria-label="Retour">‹</Link>
        <div className="min-w-0">
          <h1 className="text-xl font-bold">Mettre au menu</h1>
          <p className="text-sm text-zinc-500">{recipe.title}</p>
        </div>
      </header>
      {options.length === 0 ? (
        <Card><p className="text-sm">Ce plat ne convient à aucun repas restant de la semaine (couleur du jour, boîte bureau, conservation, allergie du conjoint, ou plat déjà prévu).</p></Card>
      ) : (
        <>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">Quel repas ? Le plat déjà prévu sera remplacé, et la liste de courses suivra.</p>
          <ul className="flex flex-col gap-2">
            {options.map((o) => {
              const current = o.current ? byId.get(o.current.recipeId) : undefined;
              const here = current?.id === recipe.id;
              return (
                <li key={`${o.date}#${o.slot}`}>
                  <form action={placeMealAction}>
                    <input type="hidden" name="week" value={w} />
                    <input type="hidden" name="date" value={o.date} />
                    <input type="hidden" name="slot" value={o.slot} />
                    <input type="hidden" name="recipe" value={recipe.id} />
                    <TapButton className={`flex w-full flex-col items-start gap-0.5 rounded-2xl border p-3 text-left ${here ? "border-sky-400 bg-sky-50 dark:bg-sky-950" : "border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"}`}>
                      <span className="text-base font-semibold">{dayName(o.date, now.date) ?? formatDay(o.date, isoWeekday(o.date))}, {SLOT_LABEL[o.slot].toLowerCase()}</span>
                      <span className="text-xs font-normal text-zinc-500">
                        {here ? "Déjà prévu ici ✓" : current ? `Remplace : ${current.title}${o.current!.manual ? " (ton choix)" : ""}` : "Repas libre"}
                      </span>
                    </TapButton>
                  </form>
                </li>
              );
            })}
          </ul>
          {options.length < all.length && <p className="text-xs text-zinc-500">Les autres repas ne conviennent pas à ce plat (couleur du jour, boîte bureau, conservation, allergie du conjoint, ou plat déjà prévu).</p>}
        </>
      )}
    </div>
  );
}

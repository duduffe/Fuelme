import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { EGG_LABEL, RELAX_LABEL, SLOT_LABEL } from "@/components/labels";
import { TapButton } from "@/components/TapButton";
import { Badge, Card, formatDay } from "@/components/ui";
import { isoWeekday, weekStart } from "@/domain/time";
import { MEAL_SLOTS } from "@/domain/types";
import { localNow } from "@/server/guard";
import { getDb } from "@/server/runtime";
import { mealCandidates } from "@/server/services/menu";
import { listRecipes } from "@/server/services/recipes";
import { currentRole } from "@/server/session";
import { setMealAction } from "../actions";

export const dynamic = "force-dynamic";

const Params = z.object({
  w: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  d: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  slot: z.enum(MEAL_SLOTS),
  /** Venu de « Repas à revoir » : sans les plats qui ont le même problème. */
  fix: z.literal("1").optional(),
});

/** « Choisir un plat précis » : uniquement les recettes compatibles (mêmes contraintes dures que le générateur). */
export default async function ChoosePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const role = await currentRole();
  if (!role) redirect("/login");
  if (role !== "athlete") redirect("/menu");
  const p = Params.safeParse(await searchParams);
  if (!p.success || weekStart(p.data.w) !== p.data.w) redirect("/menu");
  const { w, d, slot } = p.data;
  const fix = p.data.fix === "1";
  const db = getDb();
  const res = mealCandidates(db, w, d, slot, localNow(), fix);
  if (!res) redirect(`/menu?w=${w}`);
  const byId = new Map(listRecipes(db).map((r) => [r.id, r]));
  const current = res.current?.recipeId != null ? byId.get(res.current.recipeId) : undefined;

  return (
    <div className="flex flex-col gap-4 pb-8">
      <header className="flex items-center gap-2">
        <Link href={`/menu?w=${w}`} className="flex min-h-11 min-w-11 items-center justify-center text-2xl" aria-label="Retour">‹</Link>
        <div>
          <h1 className="text-xl font-bold">Choisir un plat</h1>
          <p className="text-sm text-zinc-500">{SLOT_LABEL[slot]} · {formatDay(d, isoWeekday(d))}</p>
        </div>
      </header>
      {current && (
        <p className="text-sm">
          Actuellement : <Link href={`/recettes/${current.id}`} className="font-medium text-sky-700 dark:text-sky-400">{current.title}</Link>
          {res.current?.manual && <span className="text-zinc-500"> (choix manuel)</span>}
        </p>
      )}
      <p className="text-xs text-zinc-500">Seuls les plats compatibles sont proposés (créneau, couleur, boîte bureau, allègement, allergie du conjoint), classés comme pour « Changer ».{fix && " Sans les plats qui utilisent un article pas trouvé ou un plat pas cuisiné."}</p>
      {res.candidates.length === 0 && <Card><p className="text-sm">Aucune recette compatible pour ce repas.</p></Card>}
      <ul className="flex flex-col gap-2">
        {res.candidates.map(({ recipe, relaxed }) => {
          const r = byId.get(recipe.id);
          if (!r) return null;
          const isCurrent = r.id === current?.id;
          return (
            <li key={r.id}>
              <form action={setMealAction}>
                <input type="hidden" name="week" value={w} />
                <input type="hidden" name="date" value={d} />
                <input type="hidden" name="slot" value={slot} />
                <input type="hidden" name="recipe" value={r.id} />
                <TapButton
                  className={`flex w-full flex-col items-start gap-1 rounded-2xl border p-3 text-left ${isCurrent ? "border-sky-400 bg-sky-50 dark:bg-sky-950" : "border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"}`}
                >
                  <span className="font-medium">{r.title}{isCurrent && " ✓"}</span>
                  <span className="text-xs tabular-nums text-zinc-500">
                    {r.macros_athlete.protein_g} g prot. · {r.macros_athlete.carbs_g} g gluc. · {r.macros_athlete.fat_g} g lip.
                    {r.egg_status === "athlete_seule" && <> · 🥚 {EGG_LABEL.athlete_seule}</>}
                  </span>
                  {relaxed.length > 0 && (
                    <span className="flex flex-wrap gap-1">{relaxed.map((x) => <Badge key={x} tone="neutral">{RELAX_LABEL[x]}</Badge>)}</span>
                  )}
                </TapButton>
              </form>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

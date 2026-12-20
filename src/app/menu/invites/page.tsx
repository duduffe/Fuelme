import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { FlashBanner } from "@/components/FlashBanner";
import { PartyFields } from "@/components/GuestParty";
import { SLOT_LABEL } from "@/components/labels";
import { TapButton } from "@/components/TapButton";
import { Badge, Card, formatDay } from "@/components/ui";
import { guestsAt, partySummary, SHARE_REASON_LABEL, shareCandidates } from "@/domain/guests";
import { isoWeekday, weekStart } from "@/domain/time";
import { getSetting } from "@/server/db/settings";
import { readFlash } from "@/server/flash";
import { localNow } from "@/server/guard";
import { guestMealAt, loadGuests } from "@/server/guests";
import { getDb } from "@/server/runtime";
import { mealCandidates } from "@/server/services/menu";
import { listRecipes } from "@/server/services/recipes";
import { currentRole } from "@/server/session";
import { deleteGuestMealAction, saveGuestMealAction } from "../../invites/actions";

export const dynamic = "force-dynamic";

const Params = z.object({
  w: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  d: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  slot: z.enum(["dejeuner", "diner"]),
});

/**
 * « J'ai des invités » sur un repas : convives, plat (garder le plat prévu ou un plat « à partager »)
 * et option d'alléger les autres repas du jour. La portion de l'Athlète ne change pas.
 */
export default async function GuestMealPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const role = await currentRole();
  if (!role) redirect("/login");
  if (role !== "athlete") redirect("/menu");
  const p = Params.safeParse(await searchParams);
  if (!p.success || weekStart(p.data.w) !== p.data.w || weekStart(p.data.d) !== p.data.w) redirect("/menu");
  const { w, d, slot } = p.data;
  const db = getDb();
  const res = mealCandidates(db, w, d, slot, localNow());
  if (!res) redirect(`/menu?w=${w}`);
  const byId = new Map(listRecipes(db).map((r) => [r.id, r]));
  const current = res.current?.recipeId != null ? byId.get(res.current.recipeId) : undefined;
  const existing = guestMealAt(db, d, slot);
  const household = getSetting(db, "household");
  const { stays } = loadGuests(db);
  const stayHere = guestsAt(stays, [], household, d, slot);
  const ranked = shareCandidates(res.candidates.filter((c) => byId.has(c.recipe.id)).map((c) => ({ ...c, recipe: byId.get(c.recipe.id)! })))
    .filter((c) => c.shareable && c.recipe.id !== current?.id)
    .slice(0, 6);
  const flash = await readFlash();

  return (
    <div className="flex flex-col gap-4 pb-8">
      <header className="flex items-center gap-2">
        <Link href={`/menu?w=${w}`} className="flex min-h-11 min-w-11 items-center justify-center text-2xl" aria-label="Retour">‹</Link>
        <div>
          <h1 className="text-xl font-bold">👥 J&apos;ai des invités</h1>
          <p className="text-sm text-zinc-500">{SLOT_LABEL[slot]} · {formatDay(d, isoWeekday(d))}</p>
        </div>
      </header>
      {flash && <FlashBanner message={flash} />}
      {stayHere.length > 0 && (
        <p className="rounded-xl bg-sky-50 p-3 text-sm text-sky-900 dark:bg-sky-950 dark:text-sky-200">
          Déjà compté : {stayHere.map((g) => g.label).join(", ")}. Indique ici seulement les convives en plus.
        </p>
      )}
      <form action={saveGuestMealAction} className="flex flex-col gap-4">
        <input type="hidden" name="date" value={d} />
        <input type="hidden" name="slot" value={slot} />
        <Card>
          <h2 className="font-semibold">Combien ?</h2>
          <div className="mt-2 flex flex-col gap-3">
            <PartyFields childPortion={household.childPortion} defaults={existing ?? undefined} />
          </div>
        </Card>

        <Card>
          <h2 className="font-semibold">Quel plat ?</h2>
          <p className="mt-1 text-xs text-zinc-500">
            Plats « à partager » : faciles à multiplier et à servir sans rester en cuisine (four, plat unique, cuit tout seul). Ta portion reste calculée sur tes objectifs.
          </p>
          <div className="mt-2 flex flex-col gap-2">
            <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-2xl border border-zinc-200 p-3 has-[:checked]:border-sky-400 has-[:checked]:bg-sky-50 dark:border-zinc-800 dark:has-[:checked]:bg-sky-950">
              <input type="radio" name="recipe" value="" defaultChecked className="mt-1 h-5 w-5" />
              <span className="text-sm">
                <span className="font-medium">Garder mon plat</span>
                <span className="block text-zinc-500">{current ? current.title : "Aucun plat prévu pour ce repas"}</span>
              </span>
            </label>
            {ranked.map((c) => (
              <label key={c.recipe.id} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-2xl border border-zinc-200 p-3 has-[:checked]:border-sky-400 has-[:checked]:bg-sky-50 dark:border-zinc-800 dark:has-[:checked]:bg-sky-950">
                <input type="radio" name="recipe" value={c.recipe.id} className="mt-1 h-5 w-5" />
                <span className="min-w-0 text-sm">
                  <span className="font-medium">{c.recipe.title}</span>
                  <span className="mt-1 flex flex-wrap gap-1">
                    {c.reasons.map((r) => <Badge key={r} tone="ok">{SHARE_REASON_LABEL[r]}</Badge>)}
                  </span>
                </span>
              </label>
            ))}
            {ranked.length === 0 && <p className="text-sm text-zinc-500">Aucun autre plat « à partager » compatible avec ce repas (couleur, allergie, déjà prévu cette semaine).</p>}
          </div>
        </Card>

        <Card>
          <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
            <span>
              <span className="font-medium">Alléger mes autres repas du jour</span>
              <span className="block text-xs text-zinc-500">
                Féculents au bas de la fourchette et sans huile ni beurre ajoutés (protéines inchangées). Rien n&apos;est allégé un Jour Rouge, après une séance ou avant une séance dure.
              </span>
            </span>
            <input type="checkbox" name="lighten" defaultChecked={existing?.lighten ?? false} className="h-6 w-6 shrink-0" />
          </label>
        </Card>

        <TapButton className="w-full bg-zinc-900 text-base text-white dark:bg-zinc-100 dark:text-zinc-900">{existing ? "Mettre à jour" : "Enregistrer"}</TapButton>
        <p className="-mt-2 text-center text-xs text-zinc-500">Les ingrédients en plus sont ajoutés à la liste de courses avec la mention de ce repas.</p>
      </form>
      {existing && (
        <form action={deleteGuestMealAction} className="text-center">
          <input type="hidden" name="date" value={d} />
          <input type="hidden" name="slot" value={slot} />
          <TapButton className="text-red-700 dark:text-red-400">Retirer les invités ({partySummary(existing)})</TapButton>
        </form>
      )}
    </div>
  );
}

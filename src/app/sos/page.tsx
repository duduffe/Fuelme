import Link from "next/link";
import { redirect } from "next/navigation";
import { STORE_LABELS } from "@/domain/recipe.schema";
import { Badge, Card } from "@/components/ui";
import { listSosRecipes } from "@/server/db/recipes";
import { getDb } from "@/server/runtime";
import { currentRole } from "@/server/session";
import { cutOfName } from "@/domain/purchases";
import { formatQuantity } from "@/domain/shopping";
import { weekStart } from "@/domain/time";
import { localNow } from "@/server/guard";
import { liveWeek, menuDays } from "@/server/services/menu";
import { FlashBanner } from "@/components/FlashBanner";
import { readFlash } from "@/server/flash";
import { CookedList } from "@/components/CookedList";
import { eatNowDishes, isDish, readyBases, readyFoods } from "@/server/services/cooked";
import { fridgeMatches } from "@/domain/fridge";
import { listRecipes } from "@/server/services/recipes";
import { sosPantry } from "@/server/services/purchases";

export const dynamic = "force-dynamic";

const ORDER = ["placard_5min", "batch_express_35min", "secours_bureau"] as const;
const KIND_LABEL = {
  placard_5min: "Kit placard 5 min — frigo vide",
  batch_express_35min: "Batch express 35 min — dimanche sauté",
  secours_bureau: "Secours bureau — boîte oubliée",
} as const;

/** Plats d'assemblage proposés avec une base déjà cuite. */
const SHOWN_ASSEMBLIES = 4;

export default async function SosPage() {
  if (!(await currentRole())) redirect("/login");
  const recipes = listSosRecipes(getDb()).sort(
    (a, b) => ORDER.indexOf(a.sos_kind ?? "placard_5min") - ORDER.indexOf(b.sos_kind ?? "placard_5min"),
  );
  // Garde-manger : achats de la semaine (« Mon frigo ») pas encore prévus au menu.
  const now = localNow();
  const week = weekStart(now.date);
  const pantry = sosPantry(getDb(), week, liveWeek(getDb(), week, now)?.menu ?? null, menuDays(getDb(), week, now));
  const inPantry = new Set(pantry.map((p) => p.cut.id));
  // Déjà cuisiné : le repas le plus rapide. Une base cuite donne un plat d'assemblage.
  const role = await currentRole();
  const flash = await readFlash();
  const ready = readyFoods(getDb(), now).filter((f) => !f.expired);
  const dishes = ready.filter(isDish);
  const assemblies = fridgeMatches(readyBases(ready), listRecipes(getDb())).filter((m) => m.recipe.slots.includes("diner") || m.recipe.slots.includes("dejeuner"))
    .sort((a, b) => a.minutes - b.minutes).slice(0, SHOWN_ASSEMBLIES);
  const round = (g: number) => formatQuantity(Math.round(g / 10) * 10, "g");
  return (
    <div className="flex flex-col gap-4 pb-8">
      <header className="flex items-center gap-2">
        <Link href="/" className="flex min-h-11 min-w-11 items-center justify-center text-2xl" aria-label="Retour">‹</Link>
        <h1 className="text-2xl font-bold">SOS Imprévu</h1>
      </header>
      {flash && <FlashBanner key={Date.now()} message={flash} />}
      {dishes.length > 0 && (
        <Card className="border-2 border-emerald-400">
          <h2 className="mb-2 font-semibold">Déjà cuisiné, à réchauffer</h2>
          <CookedList foods={dishes} now={now} eatNow={role === "athlete" ? eatNowDishes(getDb(), dishes, now) : new Set()} />
        </Card>
      )}
      {assemblies.length > 0 && (
        <Card>
          <h2 className="font-semibold">Avec une base déjà cuite</h2>
          <ul className="mt-2 flex flex-col gap-2">
            {assemblies.map((m) => (
              <li key={m.recipe.id}>
                <Link href={`/recettes/${m.recipe.id}`} className="block rounded-xl bg-zinc-100 px-3 py-2 text-sm dark:bg-zinc-800">
                  <span className="flex justify-between gap-2 font-medium"><span>{m.recipe.title}</span><span className="shrink-0 tabular-nums font-normal text-zinc-500">{m.minutes} min</span></span>
                  <span className="mt-0.5 block text-xs text-emerald-700 dark:text-emerald-300">Prêt : {m.uses.join(", ").toLowerCase()}</span>
                  {m.missing.length > 0 && <span className="block text-xs text-zinc-500">Vérifie que tu as : {m.missing.join(", ")}</span>}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Link href={`/frigo?w=${week}`} className="flex min-h-11 items-center justify-between gap-2 rounded-2xl border border-zinc-200 bg-white px-4 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-900">
        <span><span className="font-semibold">🧊 Mon frigo</span> <span className="text-zinc-500">toutes les recettes possibles avec ce que tu as</span></span>
        <span aria-hidden className="text-zinc-400">›</span>
      </Link>
      {pantry.length > 0 && (
        <Card className="border-2 border-emerald-400">
          <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">Dans le garde-manger (Mon frigo)</p>
          <ul className="mt-2 flex flex-col gap-3">
            {pantry.map((p) => (
              <li key={p.cut.id}>
                <p className="flex justify-between gap-2 font-semibold"><span>{p.cut.label}</span><span className="tabular-nums font-normal text-zinc-500">reste {round(p.left)}</span></p>
                {p.recipes.length === 0 ? (
                  <p className="text-sm text-zinc-500">Pas de recette rapide (35 min au plus) avec ce produit.</p>
                ) : (
                  <ul className="mt-1 flex flex-col gap-1">
                    {p.recipes.map((r) => (
                      <li key={r.slug}>
                        <Link href={`/recettes/${r.id}`} className="flex min-h-11 items-center justify-between gap-2 rounded-xl bg-zinc-100 px-3 text-sm dark:bg-zinc-800">
                          <span className="min-w-0 truncate">{r.title}</span>
                          <span className="shrink-0 tabular-nums text-zinc-500">{r.prep_active_min + r.temps_cuisson_autonome_min} min</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {recipes.length === 0 && <p className="text-zinc-500">Aucune fiche SOS dans le catalogue.</p>}
      {recipes.map((r) => (
        <details key={r.slug} className="group" open={recipes.length <= 3}>
          <summary className="cursor-pointer list-none">
            <Card className="group-open:rounded-b-none">
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-600">{r.sos_kind && KIND_LABEL[r.sos_kind]}</p>
              <p className="mt-1 text-lg font-semibold">{r.title}</p>
              <div className="mt-1 flex flex-wrap gap-1">
                <Badge>{r.prep_active_min + r.temps_cuisson_autonome_min} min</Badge>
                <Badge>{r.macros_athlete.protein_g} g prot. (part athlète)</Badge>
                {r.office_friendly && <Badge>Bureau</Badge>}
                {r.egg_status === "athlete_seule" && <Badge tone="warn">🥚 Sans conjoint (plat avec œufs)</Badge>}
              </div>
            </Card>
          </summary>
          <Card className="-mt-px rounded-t-none">
            <h2 className="text-sm font-semibold">Ingrédients</h2>
            <ul className="mt-1 text-sm">
              {r.ingredients.map((i, k) => (
                <li key={k} className="flex justify-between gap-3 py-0.5">
                  <span>{i.name}{i.scope === "athlete" && <span className="text-zinc-500"> (part athlète)</span>}{inPantry.has(cutOfName(i.name)?.id ?? "") && <span className="text-emerald-700 dark:text-emerald-300"> ✓ déjà acheté</span>}</span>
                  <span className="max-w-[55%] shrink-0 text-right tabular-nums text-zinc-500">
                    {i.quantity} {i.unit === "piece" ? "pc" : i.unit} · {STORE_LABELS[i.store]}
                  </span>
                </li>
              ))}
            </ul>
            {r.lego.instructions && <p className="mt-3 text-sm"><strong>Lego :</strong> {r.lego.instructions}</p>}
            <h2 className="mt-3 text-sm font-semibold">Étapes</h2>
            <p className="mt-1 whitespace-pre-line text-sm">{r.steps_md}</p>
          </Card>
        </details>
      ))}
    </div>
  );
}

import Link from "next/link";
import { canonicalLine } from "@/domain/ingredientCanon";
import { notFound, redirect } from "next/navigation";
import { CookSteps } from "@/components/CookSteps";
import { RecipeFeedback } from "@/components/RecipeFeedback";
import { APPLIANCE_LABEL, applianceWithTemp, STARCH_LABEL } from "@/components/labels";
import { COOK_FACTORS, formatQuantity, parseFactor, parseSteps, scaleQuantity } from "@/domain/cookView";
import { RETIRED_LABEL } from "@/domain/recipeFeedback";
import { getSetting } from "@/server/db/settings";
import { getDb } from "@/server/runtime";
import { getRecipe, listRecipes } from "@/server/services/recipes";
import { currentRole } from "@/server/session";

export const dynamic = "force-dynamic";

const STORAGE_LABEL = { frigo: "au frigo", sous_vide: "sous vide", congelateur: "au congélateur" } as const;
const factorLabel = (f: number) => (f === 1 ? "La fiche" : f === 0.5 ? "½" : `×${String(f).replace(".", ",")}`);

/** Vue « Cuisiner » : ingrédients à cocher (quantités ajustables), étapes une par une avec minuteurs. */
export default async function CookRecipePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string; x?: string }> }) {
  const role = await currentRole();
  if (!role) redirect("/login");
  const id = Number((await params).id);
  const recipe = Number.isInteger(id) ? getRecipe(getDb(), id) : null;
  if (!recipe) notFound();
  const { saved, x } = await searchParams;
  const factor = parseFactor(x);
  const bases = new Map(listRecipes(getDb()).filter((r) => r.kind === "base").map((r) => [r.slug, r]));
  const isBase = recipe.kind === "base";
  const steps = parseSteps(recipe.steps_md);
  const toBuy = recipe.ingredients.filter((i) => !i.base);
  const fromBases = recipe.ingredients.filter((i) => i.base);

  return (
    <div className="flex flex-col gap-4 pb-24">
      <header className="flex items-start gap-2">
        <Link href="/recettes" className="flex min-h-11 min-w-11 items-center justify-center text-2xl" aria-label="Retour aux recettes">‹</Link>
        <h1 className="flex-1 pt-1.5 text-xl font-bold leading-snug">{recipe.title}</h1>
        {role === "athlete" && (
          <Link href={`/recettes/${recipe.id}/modifier`} className="flex min-h-11 items-center rounded-full bg-zinc-100 px-4 text-sm font-medium dark:bg-zinc-800">Modifier</Link>
        )}
      </header>
      {recipe.retired && !isBase && <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">{RETIRED_LABEL[recipe.retired]} : le menu ne la propose plus.</p>}
      {saved && <p role="status" className="rounded-xl bg-green-50 p-3 text-sm text-green-800 dark:bg-green-950 dark:text-green-300">Recette enregistrée.</p>}

      <section className="flex flex-wrap gap-2 text-sm">
        <span className="rounded-full bg-zinc-100 px-3 py-1 dark:bg-zinc-800">🔪 {recipe.prep_active_min} min de préparation</span>
        {recipe.temps_cuisson_autonome_min > 0 && <span className="rounded-full bg-zinc-100 px-3 py-1 dark:bg-zinc-800">⏳ {recipe.temps_cuisson_autonome_min} min de cuisson seule</span>}
        <span className="rounded-full bg-zinc-100 px-3 py-1 dark:bg-zinc-800">🍳 {applianceWithTemp(recipe.appliance, recipe.oven_temp_c)}</span>
        {isBase && recipe.base_yield_g && <span className="rounded-full bg-zinc-100 px-3 py-1 dark:bg-zinc-800">⚖️ ≈ {formatQuantity(scaleQuantity(recipe.base_yield_g, "g", factor), "g")} cuits</span>}
      </section>

      <section className="rounded-2xl bg-white p-4 dark:bg-zinc-900">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">Ingrédients</h2>
          <nav aria-label="Quantités" className="flex gap-1">
            {COOK_FACTORS.map((f) => (
              <Link key={f} href={f === 1 ? `/recettes/${recipe.id}` : `/recettes/${recipe.id}?x=${f}`} replace scroll={false}
                aria-current={f === factor ? "true" : undefined}
                className={`flex min-h-10 min-w-10 items-center justify-center rounded-full px-2 text-sm ${f === factor ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : "bg-zinc-100 dark:bg-zinc-800"}`}>
                {factorLabel(f)}
              </Link>
            ))}
          </nav>
        </div>
        <p className="mt-1 text-xs text-zinc-500">
          {isBase ? "Pour une fournée." : `Quantités de la fiche : ${recipe.servings_famille} parts famille${recipe.yield_athlete_meals > 1 ? `, dont ${recipe.yield_athlete_meals} repas pour ${role === "athlete" ? "toi" : "l'Athlète"} (boîtes comprises)` : ""}.`}
        </p>
        {fromBases.length > 0 && (
          <>
            <h3 className="mt-3 text-sm font-semibold">Déjà prêt (bases du batch)</h3>
            <ul className="mt-1 flex flex-col">
              {fromBases.map((i, k) => {
                const b = bases.get(i.base!);
                return (
                  <li key={`b${k}`}>
                    <label className="flex min-h-11 items-center gap-3">
                      <input type="checkbox" className="h-6 w-6 shrink-0" />
                      <span><b>{formatQuantity(scaleQuantity(i.quantity, "g", factor), "g")}</b> de {i.name} <span className="text-zinc-500">(cuit{b?.storage ? `, ${STORAGE_LABEL[b.storage.mode]}` : ""})</span></span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {fromBases.length > 0 && toBuy.length > 0 && <h3 className="mt-3 text-sm font-semibold">Le reste</h3>}
        <ul className="mt-1 flex flex-col">
          {toBuy.map((raw, k) => ({ ...raw, ...canonicalLine(raw.name, raw.quantity, raw.unit, true), k })).map(({ k, ...i }) => (
            <li key={k}>
              <label className="flex min-h-11 items-center gap-3">
                <input type="checkbox" className="h-6 w-6 shrink-0" />
                <span>
                  <b>{formatQuantity(scaleQuantity(i.quantity, i.unit, factor), i.unit)}</b> {i.name}
                  {i.scope === "athlete" && <span className="text-zinc-500"> ({role === "athlete" ? "supplément pour toi" : "supplément Athlète"})</span>}
                  {i.pantry && <span className="text-zinc-500"> · placard</span>}
                </span>
              </label>
            </li>
          ))}
        </ul>
        {!isBase && !recipe.starch_included && recipe.lego.starch_options.length > 0 && (
          <p className="mt-3 rounded-xl bg-zinc-50 p-3 text-sm dark:bg-zinc-950">
            🍚 À côté : {recipe.lego.starch_options.map((o) => STARCH_LABEL[o]).join(" ou ")}
            {recipe.lego.instructions && <> — {recipe.lego.instructions}</>}
            {role === "athlete" && <span className="block text-xs text-zinc-500">Ta portion de féculent du jour est sur l&apos;accueil (selon la couleur).</span>}
          </p>
        )}
      </section>

      {recipe.extra_tasks.length > 0 && (
        <section className="rounded-2xl bg-white p-4 text-sm dark:bg-zinc-900">
          <h2 className="font-semibold">En même temps</h2>
          <ul className="mt-1 list-disc pl-5">
            {recipe.extra_tasks.map((t, k) => (
              <li key={k}>{t.label} — {APPLIANCE_LABEL[t.appliance]}{t.oven_temp_c ? ` ${t.oven_temp_c} °C` : ""}, {t.temps_cuisson_autonome_min} min</li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2 className="mb-2 font-semibold">Étapes</h2>
        <CookSteps recipeId={recipe.id} steps={steps} fallback={recipe.steps_md} serverTimers={role === "athlete"} shortcut={getSetting(getDb(), "iphone_timer_shortcut")} />
      </section>

      {(recipe.storage || recipe.reheat_steps) && (
        <section className="rounded-2xl bg-white p-4 text-sm dark:bg-zinc-900">
          <h2 className="font-semibold">Ensuite</h2>
          {recipe.storage && (
            <p className="mt-1">📦 Se garde {recipe.storage.keeps_days} jours {STORAGE_LABEL[recipe.storage.mode]}{recipe.storage.thaw_lead_h > 0 ? ` ; à sortir du congélateur ${recipe.storage.thaw_lead_h} h avant` : ""}.</p>
          )}
          {recipe.reheat_steps ? <p className="mt-1">🔥 Pour réchauffer : {recipe.reheat_steps}</p> : recipe.eaten_cold && <p className="mt-1">❄️ Se mange froid.</p>}
        </section>
      )}
      {role === "athlete" && <RecipeFeedback id={recipe.id} rating={recipe.rating} retired={recipe.retired} seasons={recipe.seasons} isBase={isBase} />}
    </div>
  );
}

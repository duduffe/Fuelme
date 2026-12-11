import Link from "next/link";
import { redirect } from "next/navigation";
import { RecipeForm } from "@/components/RecipeForm";
import { EMPTY_RECIPE } from "@/components/recipeDefaults";
import { knownIngredients } from "@/domain/quickRecipe";
import { currentRole } from "@/server/session";
import { getDb } from "@/server/runtime";
import { listRecipes } from "@/server/services/recipes";

export default async function NewRecipePage({ searchParams }: { searchParams: Promise<{ type?: string; from?: string }> }) {
  if ((await currentRole()) !== "athlete") redirect("/recettes");
  const { type, from } = await searchParams;
  const all = listRecipes(getDb());
  const bases = all.filter((r) => r.kind === "base").map((r) => ({ slug: r.slug, title: r.title }));
  // « Partir d'une recette proche » : la fiche choisie sert de modèle, sous un nouveau nom.
  const model = from ? all.find((r) => String(r.id) === from) : undefined;
  const isBase = model ? model.kind === "base" : type === "base";
  let initial: Record<string, unknown> = EMPTY_RECIPE;
  if (model) {
    const { id: _id, ...rest } = model;
    initial = { ...rest, slug: "", title: "" };
  } else if (isBase) {
    initial = {
      ...EMPTY_RECIPE, kind: "base", base_type: "proteine", base_yield_g: 800, slots: [], office_friendly: false,
      lego: { starch_options: [], instructions: "" }, storage: { mode: "sous_vide", keeps_days: 5, thaw_lead_h: 0 },
    };
  }
  return (
    <div className="flex flex-col gap-4 pb-24">
      <header className="flex items-center gap-2">
        <Link href="/recettes" className="flex min-h-11 min-w-11 items-center justify-center text-2xl" aria-label="Retour">‹</Link>
        <h1 className="text-2xl font-bold">{isBase ? "Nouvelle base du batch" : "Nouvelle recette"}</h1>
      </header>
      {model ? (
        <p className="rounded-xl bg-zinc-100 p-3 text-sm dark:bg-zinc-800">
          Modèle : « {model.title} ». Donne un titre, change ce qui diffère, puis enregistre : la recette d&apos;origine n&apos;est pas touchée.
        </p>
      ) : (
        <details className="rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
          <summary className="flex min-h-12 cursor-pointer items-center px-4 text-sm font-semibold">Partir d&apos;une recette proche</summary>
          <form className="flex flex-col gap-2 px-4 pb-4">
            <select name="from" required defaultValue="" aria-label="Recette modèle" className="min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3 dark:border-zinc-700 dark:bg-zinc-950">
              <option value="" disabled>Choisir une recette…</option>
              {all.filter((r) => (r.kind === "base") === isBase).map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
            </select>
            <button type="submit" className="min-h-11 rounded-xl bg-zinc-100 text-sm font-semibold dark:bg-zinc-800">Reprendre ses réglages</button>
          </form>
        </details>
      )}
      <RecipeForm key={model?.id ?? (isBase ? "base" : "plat")} initial={initial} bases={bases} known={knownIngredients(all)} />
    </div>
  );
}

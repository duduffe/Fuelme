import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { RecipeForm } from "@/components/RecipeForm";
import { lintRecipe } from "@/domain/recipe.lint";
import { raceIssues, richeProfile } from "@/domain/riche";
import { getDb } from "@/server/runtime";
import { ConvertCard } from "@/components/ConvertCard";
import { baseOptions, conversionFor, deletionBlocker, getRecipe, listRecipes } from "@/server/services/recipes";
import { currentRole } from "@/server/session";
import { ConfirmSubmit } from "@/components/ConfirmSubmit";
import { deleteRecipeAction, duplicateRecipeAction } from "../../actions";

export const dynamic = "force-dynamic";

export default async function EditRecipePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ converted?: string }> }) {
  const role = await currentRole();
  if (!role) redirect("/login");
  // Lecture seule pour le Conjoint : la vue « Cuisiner ».
  if (role !== "athlete") redirect(`/recettes/${(await params).id}`);
  const id = Number((await params).id);
  const recipe = Number.isInteger(id) ? getRecipe(getDb(), id) : null;
  if (!recipe) notFound();
  const { converted } = await searchParams;
  const suggestions = role === "athlete" ? conversionFor(getDb(), recipe) : [];
  const warnings = lintRecipe(recipe);
  // Repères Riché (les plats d'assemblage héritent de leurs bases).
  const bases = new Map(listRecipes(getDb()).filter((r) => r.kind === "base").map((r) => [r.slug, r]));
  const riche = richeProfile(recipe, bases);
  const race = raceIssues(riche);
  const blocker = deletionBlocker(getDb(), recipe.id);
  const { id: _, ...data } = recipe;

  return (
    <div className="flex flex-col gap-4 pb-24">
      <header className="flex items-center gap-2">
        <Link href={`/recettes/${recipe.id}`} className="flex min-h-11 min-w-11 items-center justify-center text-2xl" aria-label="Retour à la recette">‹</Link>
        <h1 className="text-xl font-bold">Modifier : {recipe.title}</h1>
      </header>
      {converted && (
        <p role="status" className="rounded-xl bg-green-50 p-3 text-sm text-green-800 dark:bg-green-950 dark:text-green-300">
          Recette convertie en plat d&apos;assemblage : les lignes choisies sont prises sur les bases du batch.
        </p>
      )}
      {suggestions.length > 0 && <ConvertCard id={recipe.id} suggestions={suggestions} />}
      {warnings.length > 0 && (
        <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          <p className="font-semibold">À vérifier (non bloquant) :</p>
          <ul className="mt-1 list-disc pl-5">{warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul>
        </div>
      )}
      <p className="rounded-xl bg-zinc-100 p-3 text-sm dark:bg-zinc-800">
        <span className="font-semibold">Repères Riché : </span>
        {riche.digestion === "douce" ? "digestion douce, possible avant une séance dure" : `pas avant une séance dure${riche.reasons.length ? ` (${riche.reasons.join(", ")})` : ""}`}
        {riche.digestionSet && " — choisi sur la fiche"}
        {" · "}
        {race.length ? `avant une compétition : ${race.join(", ")}` : "compatible avant une compétition"}
      </p>
      {role === "athlete" ? (
        <>
          <RecipeForm initial={data} id={recipe.id} bases={baseOptions(getDb())} />
          <div className="flex gap-2">
            <form action={duplicateRecipeAction} className="flex-1">
              <input type="hidden" name="id" value={recipe.id} />
              <button className="min-h-12 w-full rounded-2xl bg-zinc-100 font-medium dark:bg-zinc-800">Dupliquer</button>
            </form>
            {!blocker && (
              <form action={deleteRecipeAction} className="flex-1">
                <input type="hidden" name="id" value={recipe.id} />
                <ConfirmSubmit message={`Supprimer « ${recipe.title} » ? C'est définitif.`} className="min-h-12 w-full rounded-2xl border border-rouge font-medium text-rouge">Supprimer</ConfirmSubmit>
              </form>
            )}
          </div>
          {blocker && <p className="text-xs text-zinc-500">{blocker}</p>}
        </>
      ) : (
        <p className="whitespace-pre-line text-sm">{recipe.steps_md}</p>
      )}
    </div>
  );
}

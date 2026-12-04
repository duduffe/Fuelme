import Link from "next/link";
import { redirect } from "next/navigation";
import { RecipeForm } from "@/components/RecipeForm";
import { EMPTY_RECIPE } from "@/components/recipeDefaults";
import { currentRole } from "@/server/session";
import { getDb } from "@/server/runtime";
import { baseOptions } from "@/server/services/recipes";

export default async function NewRecipePage() {
  if ((await currentRole()) !== "athlete") redirect("/recettes");
  return (
    <div className="flex flex-col gap-4 pb-24">
      <header className="flex items-center gap-2">
        <Link href="/recettes" className="flex min-h-11 min-w-11 items-center justify-center text-2xl" aria-label="Retour">‹</Link>
        <h1 className="text-2xl font-bold">Nouvelle recette</h1>
      </header>
      <RecipeForm initial={EMPTY_RECIPE} bases={baseOptions(getDb())} />
    </div>
  );
}

import Link from "next/link";
import { redirect } from "next/navigation";
import { ImportForm } from "@/components/ImportForm";
import { currentRole } from "@/server/session";

export default async function ImportPage() {
  if ((await currentRole()) !== "athlete") redirect("/recettes");
  return (
    <div className="flex flex-col gap-4 pb-24">
      <header className="flex items-center gap-2">
        <Link href="/recettes" className="flex min-h-11 min-w-11 items-center justify-center text-2xl" aria-label="Retour">‹</Link>
        <h1 className="text-2xl font-bold">Import JSON</h1>
      </header>
      <p className="text-sm text-zinc-500">
        Charge ton fichier de recettes : chaque recette est vérifiée (allergie œufs, aliments exclus, protéines, boîte bureau…) et tu vois
        un aperçu avant que quoi que ce soit soit enregistré. Format : celui de <code>seed_recipes.json</code>.{" "}
        <a href="/api/recettes/export" className="text-sky-600 underline">Exporter mon catalogue actuel</a> (modèle à compléter).
      </p>
      <ImportForm />
    </div>
  );
}

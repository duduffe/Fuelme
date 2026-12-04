"use client";

import Link from "next/link";
import { useActionState } from "react";
import { importStarterAction, type ImportState } from "@/app/recettes/actions";

/** Ajoute en 1 tap le catalogue de départ (recettes manquantes seulement). */
export function StarterCatalog({ missing }: { missing: number }) {
  const [result, action, pending] = useActionState<ImportState, FormData>(importStarterAction, null);
  if (result?.ok)
    return (
      <div role="status" className="rounded-2xl bg-green-50 p-4 text-sm text-green-800 dark:bg-green-950 dark:text-green-300">
        <p className="font-semibold">{result.created.length} recette{result.created.length > 1 ? "s" : ""} ajoutée{result.created.length > 1 ? "s" : ""} au catalogue.</p>
        <p className="mt-1">Prochaine étape : <Link href="/menu" className="font-medium underline">Menu → « Régénérer tout le menu »</Link>.</p>
      </div>
    );
  if (missing === 0) return null;
  return (
    <form action={action} className="rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
      <h2 className="font-semibold">Pas encore de fichier ? Catalogue de départ</h2>
      <p className="mt-1 text-sm text-zinc-500">
        {missing} recette{missing > 1 ? "s" : ""} prête{missing > 1 ? "s" : ""} à l&apos;emploi : plats sans œufs pour toute la famille, 38–40 g de protéines par repas,
        petits-déjeuners et collations adaptés aux jours Vert, Jaune et Rouge. Tes recettes existantes ne sont pas modifiées.
      </p>
      <button type="submit" disabled={pending} className="mt-3 min-h-12 w-full rounded-2xl bg-zinc-900 font-semibold text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900">
        {pending ? "Ajout…" : `Ajouter les ${missing} recettes`}
      </button>
      {result && !result.ok && <p role="alert" className="mt-2 text-sm text-rouge">{result.parseError ?? "Ajout impossible."}</p>}
    </form>
  );
}

"use client";

import { useActionState } from "react";
import { convertRecipeAction, type RecipeFormState } from "@/app/recettes/actions";
import type { ConversionSuggestion } from "@/domain/conversion";

/** Étape 6 bis : proposer de prendre des lignes déjà cuites sur les bases du batch. */
export function ConvertCard({ id, suggestions }: { id: number; suggestions: readonly ConversionSuggestion[] }) {
  const [state, action, pending] = useActionState<RecipeFormState, FormData>(convertRecipeAction, null);
  return (
    <form action={action} className="rounded-xl border border-zinc-200 bg-white p-3 text-sm dark:border-zinc-800 dark:bg-zinc-900">
      <input type="hidden" name="id" value={id} />
      <p className="font-semibold">🔁 Utiliser les bases du batch</p>
      <p className="mt-1 text-zinc-600 dark:text-zinc-300">
        Ces ingrédients déjà cuits peuvent être pris sur les bases préparées au batch (plus besoin de les acheter ni de les cuire à part).
      </p>
      <ul className="mt-2 flex flex-col gap-1">
        {suggestions.map((s) => (
          <li key={s.index}>
            <label className="flex min-h-11 items-center gap-3">
              <input type="checkbox" name="line" value={s.index} defaultChecked className="h-5 w-5" />
              <span>
                {s.ingredient} ({s.quantity} g{s.athlete ? ", part Athlète" : ""}) → <strong>{s.baseTitle.replace(/ \(base\)$/, "")}</strong>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-zinc-500">
        Le plat devient un plat d&apos;assemblage : fini le soir même, ou la veille au soir pour la boîte bureau. Vérifie ensuite son temps de
        travail (la finition seulement).
      </p>
      {state?.issues.length ? (
        <ul role="alert" className="mt-2 list-disc pl-5 text-rouge">{state.issues.map((i, k) => <li key={k}>{i.message}</li>)}</ul>
      ) : null}
      <button disabled={pending} className="mt-2 min-h-12 w-full rounded-2xl bg-zinc-900 font-semibold text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900">
        {pending ? "Conversion…" : "Convertir"}
      </button>
    </form>
  );
}

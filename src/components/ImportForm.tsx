"use client";

import { useActionState } from "react";
import { importRecipesAction, type ImportState } from "@/app/recettes/actions";

export function ImportForm() {
  const [state, action, pending] = useActionState<ImportState, FormData>(importRecipesAction, null);
  return (
    <form action={action} className="flex flex-col gap-3">
      <textarea name="json" required rows={14} spellCheck={false} placeholder='{ "version": 1, "recipes": [ … ] }  ou  [ … ]'
        className="rounded-xl border border-zinc-300 bg-white p-3 font-mono text-xs dark:border-zinc-700 dark:bg-zinc-950" />
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" name="overwrite" className="h-5 w-5" /> Écraser les recettes existantes (même slug)
      </label>
      <button disabled={pending} className="min-h-12 rounded-2xl bg-zinc-900 font-semibold text-white disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900">
        {pending ? "Validation…" : "Valider et importer"}
      </button>
      {state && !state.ok && (
        <div role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-rouge dark:bg-red-950">
          <p className="font-semibold">{state.parseError ?? "Import refusé : rien n'a été enregistré."}</p>
          <ul className="mt-1 list-disc pl-5">
            {state.issues.slice(0, 20).map((i, k) => <li key={k}><code>{i.path}</code> : {i.message}</li>)}
          </ul>
        </div>
      )}
      {state?.ok && (
        <div role="status" className="rounded-xl bg-green-50 p-3 text-sm text-green-800 dark:bg-green-950 dark:text-green-300">
          {state.created.length} créée(s), {state.updated.length} mise(s) à jour, {state.skipped.length} ignorée(s) (slug existant)
          {state.skipped.length > 0 && <p className="mt-1 text-xs">Ignorées : {state.skipped.join(", ")}</p>}
        </div>
      )}
    </form>
  );
}

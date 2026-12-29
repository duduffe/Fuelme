import { SUGGESTED_FOODS } from "@/domain/without";

/** « Sans… » : aliments courants d'un geste, et un champ libre pour le reste. */
export function WithoutFields({ defaults = [] }: { defaults?: readonly string[] }) {
  return (
    <fieldset className="flex flex-col gap-3 text-sm">
      <legend className="sr-only">Sans quoi ?</legend>
      <div className="flex flex-wrap gap-2">
        {SUGGESTED_FOODS.map((f) => (
          <label key={f} className="flex min-h-11 cursor-pointer items-center rounded-full bg-zinc-100 px-4 has-[:checked]:bg-sky-700 has-[:checked]:text-white has-[:focus-visible]:outline-2 dark:bg-zinc-800">
            <input type="checkbox" name="without" value={f} defaultChecked={defaults.includes(f)} className="sr-only" />
            <span className="first-letter:uppercase">{f}</span>
          </label>
        ))}
      </div>
      <p className="text-xs text-zinc-500">Fruits séchés : dattes, pruneaux, raisins. Fruits à coque : noix, amandes, pistaches.</p>
      <label className="flex flex-col gap-1">
        Autre chose
        <input
          type="text" name="without" maxLength={300} placeholder="champignons, coriandre" autoCapitalize="none"
          defaultValue={defaults.filter((f) => !SUGGESTED_FOODS.includes(f)).join(", ")}
          className="min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3 text-base dark:border-zinc-700 dark:bg-zinc-950"
        />
      </label>
    </fieldset>
  );
}

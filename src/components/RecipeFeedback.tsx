import { rateRecipeAction, retireRecipeAction, seasonsRecipeAction } from "@/app/recettes/actions";
import { RATINGS, RATING_LABEL, RETIRED_LABEL, SEASONS, SEASON_LABEL, type Retired, type Season } from "@/domain/recipeFeedback";

/** Avis de l'Athlète sur la fiche : note de 1 à 5 et retrait du menu (mon catalogue ou catalogue général). */
export function RecipeFeedback({ id, rating, retired, seasons, isBase }: { id: number; rating: number | null; retired: Retired | null; seasons: readonly Season[]; isBase: boolean }) {
  const btn = "flex min-h-11 items-center justify-center rounded-xl px-3 text-sm";
  return (
    <section className="rounded-2xl bg-white p-4 text-sm dark:bg-zinc-900">
      <h2 className="font-semibold">Mon avis</h2>
      <form action={rateRecipeAction} className="mt-2 flex items-center gap-1">
        <input type="hidden" name="id" value={id} />
        {RATINGS.map((n) => (
          <button key={n} name="rating" value={n} aria-label={`${n} sur 5 : ${RATING_LABEL[n]}`} aria-pressed={rating === n}
            className={`flex min-h-11 min-w-11 items-center justify-center rounded-full text-2xl ${rating !== null && n <= rating ? "text-amber-500" : "text-zinc-300 dark:text-zinc-600"}`}>
            ★
          </button>
        ))}
        {rating !== null && <button name="rating" value={0} className="ml-1 min-h-11 px-2 text-xs text-zinc-500 underline">Effacer</button>}
      </form>
      <p className="mt-1 text-xs text-zinc-500">
        {rating === null ? "Pas encore notée." : `${rating} sur 5 : ${RATING_LABEL[rating as 1 | 2 | 3 | 4 | 5]}. `}
        {rating !== null && (rating <= 2 ? "Le menu la proposera en dernier." : rating >= 4 ? "Le menu la proposera un peu plus volontiers." : "")}
      </p>
      {!isBase && (
        <form action={seasonsRecipeAction} className="mt-3 flex flex-col gap-2 border-t border-zinc-100 pt-3 dark:border-zinc-800">
          <input type="hidden" name="id" value={id} />
          <fieldset>
            <legend className="font-medium">À ne proposer qu&apos;en saison</legend>
            <div className="mt-1 grid grid-cols-2 gap-x-3">
              {SEASONS.map((x) => (
                <label key={x} className="flex min-h-11 items-center gap-3">
                  <input type="checkbox" name="season" value={x} defaultChecked={seasons.includes(x)} className="h-6 w-6 shrink-0" />
                  {SEASON_LABEL[x]}
                </label>
              ))}
            </div>
          </fieldset>
          <button className={`${btn} bg-zinc-100 dark:bg-zinc-800`}>Enregistrer les saisons</button>
          <p className="text-xs text-zinc-500">
            {seasons.length === 0 ? "Aucune case cochée : proposée toute l\u2019année." : `Proposée seulement : ${seasons.map((x) => SEASON_LABEL[x].toLowerCase()).join(", ")}.`}
          </p>
        </form>
      )}
      {!isBase && (
        <form action={retireRecipeAction} className="mt-3 flex flex-col gap-2 border-t border-zinc-100 pt-3 dark:border-zinc-800">
          <input type="hidden" name="id" value={id} />
          {retired ? (
            <>
              <p role="status" className="rounded-xl bg-amber-50 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                {RETIRED_LABEL[retired]} : le menu ne la propose plus. La fiche est gardée.
              </p>
              <button name="retired" value="" className={`${btn} bg-zinc-900 font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900`}>Remettre au menu</button>
              {retired === "mine" && <button name="retired" value="general" className={`${btn} bg-zinc-100 dark:bg-zinc-800`}>À retirer aussi du catalogue général</button>}
              {retired === "general" && <button name="retired" value="mine" className={`${btn} bg-zinc-100 dark:bg-zinc-800`}>Seulement de mon catalogue</button>}
            </>
          ) : (
            <>
              <button name="retired" value="mine" className={`${btn} bg-zinc-100 dark:bg-zinc-800`}>Retirer de mon catalogue</button>
              <button name="retired" value="general" className={`${btn} bg-zinc-100 dark:bg-zinc-800`}>Retirer du catalogue général</button>
              <p className="text-xs text-zinc-500">
                « Mon catalogue » : elle ne te plaît pas, mais d&apos;autres pourront l&apos;aimer. « Catalogue général » : elle ne mérite pas d&apos;y rester.
                Dans les deux cas le menu ne te la propose plus ; si elle est déjà au menu, touche « Changer » sur ce repas.
              </p>
            </>
          )}
        </form>
      )}
    </section>
  );
}

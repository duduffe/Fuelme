import { tasteAction } from "@/app/day-actions";
import { TASTE_LABEL, TASTES, type Taste } from "@/domain/recipeFeedback";
import { TapButton } from "./TapButton";

/** « C'était bon ? » sous un plat mangé : quatre réponses, une touche. Déjà noté : l'avis, avec de quoi le changer. */
export function TasteAsk({ recipeId, taste }: { recipeId: number; taste: Taste | null }) {
  const buttons = (
    <form action={tasteAction} className="mt-1 grid grid-cols-2 gap-1" aria-label="Mon avis sur ce plat">
      <input type="hidden" name="id" value={recipeId} />
      {TASTES.map((t) => (
        <TapButton key={t} name="taste" value={t} className={t === taste ? "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200" : "bg-zinc-100 dark:bg-zinc-800"}>{TASTE_LABEL[t]}</TapButton>
      ))}
    </form>
  );
  if (!taste) return <div className="mt-3"><p className="text-sm font-medium">C&apos;était bon ?</p>{buttons}</div>;
  return (
    <details className="group mt-1 text-sm">
      <summary className="flex min-h-11 cursor-pointer list-none items-center text-zinc-600 dark:text-zinc-400 [&::-webkit-details-marker]:hidden">
        Ton avis : {TASTE_LABEL[taste]} <span aria-hidden className="ml-1 transition-transform group-open:rotate-180">▾</span>
      </summary>
      {buttons}
    </details>
  );
}

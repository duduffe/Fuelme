import type { SurpriseAnswer } from "@/server/surpriseNote";

/** Réponse à un imprévu : ce qui change, affichée une heure sur l'accueil, au-dessus de la consigne en cours. */
export const SurpriseNote = ({ note }: { note: SurpriseAnswer }) => (
  <section role="status" className="rounded-2xl bg-sky-50 p-4 text-sky-950 dark:bg-sky-950 dark:text-sky-100">
    <p className="font-semibold">{note.title}</p>
    {note.lines.map((l) => <p key={l} className="mt-1 text-[15px]">{l}</p>)}
  </section>
);

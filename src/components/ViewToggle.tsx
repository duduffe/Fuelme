import { setViewAction } from "@/app/actions";
import type { Role } from "@/server/auth/core";

/** Passe de la vue Athlète à la vue Conjoint, et retour. */
export const ViewToggle = ({ view }: { view: Role }) => (
  <form action={setViewAction}>
    <button name="view" value={view === "athlete" ? "conjoint" : "athlete"} className="min-h-11 rounded-full bg-zinc-200 px-3 text-sm dark:bg-zinc-800" aria-label={`Vue ${view === "athlete" ? "Athlète" : "Conjoint"} (changer)`}>
      {view === "athlete" ? "Athlète" : "Conjoint"} ⇄
    </button>
  </form>
);

import { Card } from "@/components/ui";
import { changePinsAction } from "../actions";

const pin = "min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3 tracking-[0.3em] dark:border-zinc-700 dark:bg-zinc-950";
const SOURCE = { site: "choisi sur le site (haché)", env: "défini dans l'environnement", aucun: "aucun : ce profil ne peut pas se connecter" } as const;

/** Sécurité : changer les PIN d'accès (profil Athlète, PIN actuel exigé). */
export function Security({ sources }: { sources: { athlete: keyof typeof SOURCE; conjoint: keyof typeof SOURCE } }) {
  return (
    <form action={changePinsAction} id="securite" className="scroll-mt-16" autoComplete="off">
      <Card>
        <h2 className="font-semibold">Sécurité — codes PIN</h2>
        <p className="text-sm text-zinc-500">
          Les PIN sont enregistrés hachés, jamais en clair. Changer un PIN déconnecte les appareils de ce profil. Champ vide = inchangé.
        </p>
        <label className="mt-3 flex flex-col gap-1 text-sm">
          PIN Athlète actuel
          <input name="current_pin" type="password" inputMode="numeric" autoComplete="current-password" required className={pin} />
        </label>
        <label className="mt-3 flex flex-col gap-1 text-sm">
          Nouveau PIN Athlète (6 à 12 chiffres)
          <input name="athlete_pin" type="password" inputMode="numeric" pattern="[0-9]{6,12}" maxLength={12} autoComplete="new-password" className={pin} />
        </label>
        <p className="text-xs text-zinc-500">Actuel : {SOURCE[sources.athlete]}.</p>
        <label className="mt-3 flex flex-col gap-1 text-sm">
          Nouveau PIN Conjoint (différent)
          <input name="conjoint_pin" type="password" inputMode="numeric" pattern="[0-9]{6,12}" maxLength={12} autoComplete="new-password" className={pin} />
        </label>
        <p className="text-xs text-zinc-500">Actuel : {SOURCE[sources.conjoint]}.</p>
        <button type="submit" className="mt-4 min-h-12 w-full rounded-2xl bg-zinc-900 font-semibold text-white active:scale-[0.98] dark:bg-zinc-100 dark:text-zinc-900">
          Changer les PIN
        </button>
      </Card>
    </form>
  );
}

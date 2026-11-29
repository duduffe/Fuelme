import { redirect } from "next/navigation";
import { setupNeeded } from "@/server/auth/pins";
import { getEnv } from "@/server/env";
import { getDb } from "@/server/runtime";
import { setupAction } from "../actions";

export const dynamic = "force-dynamic";

const pin = "rounded-xl border border-zinc-300 bg-white px-4 py-3 text-center text-2xl tracking-[0.4em] dark:border-zinc-700 dark:bg-zinc-900";

/** Première installation : on choisit ses PIN ici, sur le site (aucun fichier à modifier sur le serveur). */
export default async function SetupPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (!setupNeeded(getDb(), getEnv())) redirect("/login");
  const { error } = await searchParams;
  const message = error === "blocked" ? "Trop d'essais. Réessaie dans 15 minutes." : error;
  return (
    <form action={setupAction} className="mx-auto flex max-w-sm flex-col gap-4 pt-12" autoComplete="off">
      <h1 className="text-center text-3xl font-bold">Bienvenue sur Fuelme</h1>
      <p className="text-center text-sm text-zinc-500">
        Première installation : choisis les codes PIN d&apos;accès. Ils sont enregistrés hachés (jamais en clair) et se changent ensuite dans Réglages.
      </p>
      {message && <p className="rounded-xl bg-red-50 p-3 text-center text-sm text-rouge dark:bg-red-950">{message}</p>}
      <label className="flex flex-col gap-2 text-sm font-medium">
        PIN Athlète (6 à 12 chiffres)
        <input name="athlete_pin" type="password" inputMode="numeric" pattern="[0-9]{6,12}" minLength={6} maxLength={12} autoComplete="new-password" required autoFocus className={pin} />
      </label>
      <label className="flex flex-col gap-2 text-sm font-medium">
        Confirmer le PIN Athlète
        <input name="athlete_pin_confirm" type="password" inputMode="numeric" pattern="[0-9]{6,12}" minLength={6} maxLength={12} autoComplete="new-password" required className={pin} />
      </label>
      <label className="flex flex-col gap-2 text-sm font-medium">
        PIN Conjoint (facultatif, différent)
        <input name="conjoint_pin" type="password" inputMode="numeric" pattern="[0-9]{6,12}" minLength={6} maxLength={12} autoComplete="new-password" className={pin} />
      </label>
      <button type="submit" className="rounded-xl bg-zinc-900 py-3 text-lg font-semibold text-white active:scale-[0.98] dark:bg-zinc-100 dark:text-zinc-900">
        Créer mon accès
      </button>
      <p className="text-center text-xs text-zinc-500">
        Cette page n&apos;existe que tant qu&apos;aucun PIN n&apos;a été choisi : fais cette étape dès la mise en ligne.
      </p>
    </form>
  );
}

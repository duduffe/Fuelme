import { loginAction } from "../actions";
import { redirect } from "next/navigation";
import { setupNeeded } from "@/server/auth/pins";
import { getEnv } from "@/server/env";
import { getDb } from "@/server/runtime";

const ERRORS: Record<string, string> = {
  pin: "PIN incorrect.",
  blocked: "Trop d'essais. Réessaie dans 15 minutes.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  if (setupNeeded(getDb(), getEnv())) redirect("/installation");
  if (getEnv().AUTH_MODE === "cloudflare") {
    return <p className="pt-24 text-center">Connexion gérée par Cloudflare Access.</p>;
  }
  return (
    <form action={loginAction} className="mx-auto flex max-w-xs flex-col gap-4 pt-24">
      <h1 className="text-center text-3xl font-bold">Fuelme</h1>
      <label className="flex flex-col gap-2 text-sm font-medium">
        Code PIN
        <input
          name="pin"
          type="password"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="current-password"
          autoFocus
          required
          className="rounded-xl border border-zinc-300 bg-white px-4 py-3 text-center text-2xl tracking-[0.5em] dark:border-zinc-700 dark:bg-zinc-900"
        />
      </label>
      {error && ERRORS[error] && <p className="text-center text-sm text-rouge">{ERRORS[error]}</p>}
      <button type="submit" className="rounded-xl bg-zinc-900 py-3 text-lg font-semibold text-white active:scale-[0.98] dark:bg-zinc-100 dark:text-zinc-900">
        Entrer
      </button>
    </form>
  );
}

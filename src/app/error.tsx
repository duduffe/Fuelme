"use client";

export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <div className="flex flex-col items-center gap-4 pt-24 text-center">
      <p className="text-lg font-semibold">Oups, action impossible.</p>
      <p className="text-sm text-zinc-500">{error.message}</p>
      <button onClick={reset} className="min-h-11 rounded-xl bg-zinc-900 px-4 text-white dark:bg-zinc-100 dark:text-zinc-900">
        Réessayer
      </button>
    </div>
  );
}

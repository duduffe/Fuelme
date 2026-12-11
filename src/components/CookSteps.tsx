"use client";

import { useState } from "react";
import { startCookTimerAction, stopCookTimerAction } from "@/app/recettes/actions";
import { formatClock, shortcutTimerUrl, timerRemainingS, type CookStep } from "@/domain/cookView";
import { TimerHint, useDoneList, useTimers, useWakeLock } from "./useTimers";

/**
 * Étapes à suivre en cuisine : gros texte, « Fait » pour passer à la suivante, minuteurs (message Telegram
 * à la fin pour l'Athlète, raccourci iPhone en option), écran maintenu allumé si possible.
 */
export function CookSteps({ recipeId, steps, fallback, serverTimers = false, shortcut = "" }: {
  recipeId: number; steps: CookStep[]; fallback: string;
  /** Athlète : le serveur prévient par Telegram à la fin (écran verrouillé compris). */
  serverTimers?: boolean;
  /** Nom du raccourci iPhone qui lance le minuteur de l'Horloge (Réglages) ; vide = aucun. */
  shortcut?: string;
}) {
  /** `true` : Telegram préviendra ; `false` : pas configuré ; `null` : aucun minuteur lancé. */
  const [telegram, setTelegram] = useState<boolean | null>(null);
  const t = useTimers(`fuelme.cook.${recipeId}.timers`);
  const d = useDoneList<number>(`fuelme.cook.${recipeId}.done`);
  const awake = useWakeLock();

  if (!steps.length) return <p className="whitespace-pre-line text-lg leading-relaxed">{fallback || "Pas d'étapes sur cette fiche."}</p>;
  const current = steps.find((x) => !d.done.includes(x.n))?.n ?? null;
  const start = (key: string, n: number, min: number) => {
    t.start(key, min);
    if (serverTimers) void startCookTimerAction(recipeId, n, min).then(setTelegram).catch(() => setTelegram(false));
  };
  const stop = (key: string, n: number, min: number) => {
    t.stop(key);
    if (serverTimers) void stopCookTimerAction(recipeId, n, min).catch(() => undefined);
  };

  return (
    <div className="flex flex-col gap-3">
      {awake && <p className="text-xs text-zinc-500">☀️ L&apos;écran reste allumé tant que cette page est ouverte.</p>}
      <ol className="flex flex-col gap-3">
        {steps.map((st) => {
          const done = d.done.includes(st.n);
          const isCurrent = st.n === current;
          return (
            <li key={st.n} className={`rounded-2xl p-4 ${isCurrent ? "bg-sky-50 ring-2 ring-sky-500 dark:bg-sky-950" : "bg-white dark:bg-zinc-900"} ${done ? "opacity-50" : ""}`}>
              <p className={`leading-relaxed ${isCurrent ? "text-xl" : "text-lg"} ${done ? "line-through" : ""}`}>
                <span className="mr-2 font-bold">{st.n}.</span>{st.text}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {st.timers.map((min) => {
                  const key = `${st.n}-${min}`;
                  const end = t.timers[key];
                  const url = shortcutTimerUrl(shortcut, min);
                  const idle = "flex min-h-11 items-center rounded-full bg-zinc-100 px-4 font-medium dark:bg-zinc-800";
                  if (end)
                    return (
                      <button key={key} type="button" onClick={() => stop(key, st.n, min)} className="min-h-11 rounded-full bg-amber-500 px-4 font-mono font-semibold text-white" aria-label="Arrêter le minuteur">
                        ⏱ {formatClock(timerRemainingS(end, t.now))}
                      </button>
                    );
                  // Raccourci iPhone réglé : le même geste lance aussi le minuteur de l'Horloge.
                  return url ? (
                    <a key={key} href={url} onClick={() => start(key, st.n, min)} className={idle}>⏱ {min} min</a>
                  ) : (
                    <button key={key} type="button" onClick={() => start(key, st.n, min)} className={idle}>⏱ {min} min</button>
                  );
                })}
                <button type="button" onClick={() => d.toggle(st.n)} className={`ml-auto min-h-11 rounded-full px-4 font-medium ${done ? "bg-zinc-100 dark:bg-zinc-800" : "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"}`}>
                  {done ? "Refaire" : "Fait ✓"}
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      {current === null && (
        <div className="flex items-center justify-between rounded-2xl bg-green-50 p-4 text-green-900 dark:bg-green-950 dark:text-green-200">
          <span>Toutes les étapes sont faites 🎉</span>
          <button type="button" className="min-h-11 px-2 text-sm underline" onClick={() => { d.reset(); t.clear(); }}>Recommencer</button>
        </div>
      )}
      {steps.some((x) => x.timers.length > 0) && <TimerHint shortcut={shortcut} serverTimers={serverTimers} telegram={telegram} />}
    </div>
  );
}

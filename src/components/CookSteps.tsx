"use client";

import { useEffect, useState } from "react";
import { startCookTimerAction, stopCookTimerAction } from "@/app/recettes/actions";
import { formatClock, shortcutTimerUrl, timerRemainingS, type CookStep } from "@/domain/cookView";

const KEY = (recipeId: number) => `fuelme.cook.${recipeId}`;

interface Saved {
  done: number[];
  /** Minuteurs : `${step}-${minutes}` → heure de fin (ms). */
  timers: Record<string, number>;
}

function load(recipeId: number): Saved {
  try {
    const raw = localStorage.getItem(KEY(recipeId));
    if (raw) return JSON.parse(raw) as Saved;
  } catch {}
  return { done: [], timers: {} };
}

function ring() {
  try { navigator.vibrate?.([300, 150, 300, 150, 300]); } catch {}
  try {
    const ctx = new AudioContext();
    for (let i = 0; i < 3; i++) {
      const o = ctx.createOscillator();
      o.frequency.value = 880;
      o.connect(ctx.destination);
      o.start(ctx.currentTime + i * 0.4);
      o.stop(ctx.currentTime + i * 0.4 + 0.25);
    }
  } catch {}
}

/**
 * Étapes à suivre en cuisine : gros texte, « Fait » pour passer à la suivante, minuteurs (heure de fin
 * gardée sur l'appareil : ils survivent à l'écran verrouillé), écran maintenu allumé si possible.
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
  const [s, setS] = useState<Saved>({ done: [], timers: {} });
  const [now, setNow] = useState(() => Date.now());
  const [awake, setAwake] = useState(false);

  useEffect(() => setS(load(recipeId)), [recipeId]);
  useEffect(() => {
    try { localStorage.setItem(KEY(recipeId), JSON.stringify(s)); } catch {}
  }, [recipeId, s]);

  // Horloge des minuteurs + sonnerie à l'échéance.
  useEffect(() => {
    if (!Object.keys(s.timers).length) return;
    const t = setInterval(() => {
      const n = Date.now();
      setNow(n);
      const ended = Object.entries(s.timers).filter(([, end]) => end <= n);
      if (ended.length) {
        ring();
        setS((x) => ({ ...x, timers: Object.fromEntries(Object.entries(x.timers).filter(([, end]) => end > n)) }));
      }
    }, 1000);
    return () => clearInterval(t);
  }, [s.timers]);

  // Écran allumé (Safari iOS 16.4+), repris au retour sur la page.
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } };
    const acquire = async () => {
      try { lock = (await nav.wakeLock?.request("screen")) ?? null; setAwake(!!lock); } catch { setAwake(false); }
    };
    const onVisible = () => { if (document.visibilityState === "visible") void acquire(); };
    void acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => { document.removeEventListener("visibilitychange", onVisible); void lock?.release().catch(() => {}); };
  }, []);

  if (!steps.length) return <p className="whitespace-pre-line text-lg leading-relaxed">{fallback || "Pas d'étapes sur cette fiche."}</p>;
  const current = steps.find((x) => !s.done.includes(x.n))?.n ?? null;
  const toggle = (n: number) => setS((x) => ({ ...x, done: x.done.includes(n) ? x.done.filter((d) => d !== n) : [...x.done, n] }));
  const start = (key: string, n: number, min: number) => {
    setNow(Date.now());
    setS((x) => ({ ...x, timers: { ...x.timers, [key]: Date.now() + min * 60_000 } }));
    if (serverTimers) void startCookTimerAction(recipeId, n, min).then(setTelegram).catch(() => setTelegram(false));
  };
  const stop = (key: string, n: number, min: number) => {
    setS((x) => ({ ...x, timers: Object.fromEntries(Object.entries(x.timers).filter(([k]) => k !== key)) }));
    if (serverTimers) void stopCookTimerAction(recipeId, n, min).catch(() => undefined);
  };

  return (
    <div className="flex flex-col gap-3">
      {awake && <p className="text-xs text-zinc-500">☀️ L&apos;écran reste allumé pendant que tu cuisines.</p>}
      <ol className="flex flex-col gap-3">
        {steps.map((st) => {
          const done = s.done.includes(st.n);
          const isCurrent = st.n === current;
          return (
            <li key={st.n} className={`rounded-2xl p-4 ${isCurrent ? "bg-sky-50 ring-2 ring-sky-500 dark:bg-sky-950" : "bg-white dark:bg-zinc-900"} ${done ? "opacity-50" : ""}`}>
              <p className={`leading-relaxed ${isCurrent ? "text-xl" : "text-lg"} ${done ? "line-through" : ""}`}>
                <span className="mr-2 font-bold">{st.n}.</span>{st.text}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {st.timers.map((min) => {
                  const key = `${st.n}-${min}`;
                  const end = s.timers[key];
                  const url = shortcutTimerUrl(shortcut, min);
                  const idle = "flex min-h-11 items-center rounded-full bg-zinc-100 px-4 font-medium dark:bg-zinc-800";
                  if (end)
                    return (
                      <button key={key} type="button" onClick={() => stop(key, st.n, min)} className="min-h-11 rounded-full bg-amber-500 px-4 font-mono font-semibold text-white" aria-label="Arrêter le minuteur">
                        ⏱ {formatClock(timerRemainingS(end, now))}
                      </button>
                    );
                  // Raccourci iPhone réglé : le même geste lance aussi le minuteur de l'Horloge.
                  return url ? (
                    <a key={key} href={url} onClick={() => start(key, st.n, min)} className={idle}>⏱ {min} min</a>
                  ) : (
                    <button key={key} type="button" onClick={() => start(key, st.n, min)} className={idle}>⏱ {min} min</button>
                  );
                })}
                <button type="button" onClick={() => toggle(st.n)} className={`ml-auto min-h-11 rounded-full px-4 font-medium ${done ? "bg-zinc-100 dark:bg-zinc-800" : "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"}`}>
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
          <button type="button" className="min-h-11 px-2 text-sm underline" onClick={() => setS({ done: [], timers: {} })}>Recommencer</button>
        </div>
      )}
      {steps.some((x) => x.timers.length > 0) && (
        <p className="text-xs text-zinc-500">
          {shortcut ? "⏱ lance aussi le minuteur de ton iPhone. " : ""}
          {telegram === true || (telegram === null && serverTimers)
            ? "À la fin d'un minuteur, tu reçois un message Telegram, même écran verrouillé."
            : telegram === false
              ? "Telegram n'est pas connecté : le minuteur ne sonne que si cette page reste ouverte."
              : "Le minuteur sonne tant que cette page reste ouverte."}
          {!shortcut && serverTimers ? " Pour lancer le minuteur de l'iPhone d'un geste : Réglages → Minuteur de cuisine." : ""}
        </p>
      )}
    </div>
  );
}

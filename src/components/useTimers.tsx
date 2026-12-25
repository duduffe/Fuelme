"use client";

import { useEffect, useState } from "react";

/** Sonnerie et vibration, là où le navigateur le permet. */
export function ring() {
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
 * Minuteurs d'une page (clé → heure de fin en ms), gardés sur l'appareil : ils reprennent à l'heure exacte
 * après un écran verrouillé. Sonnerie et vibration à l'échéance si la page est ouverte.
 */
export function useTimers(storageKey: string) {
  const [timers, setTimers] = useState<Record<string, number>>({});
  const [now, setNow] = useState(() => Date.now());
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    try { setTimers(JSON.parse(localStorage.getItem(storageKey) ?? "{}") as Record<string, number>); } catch {}
    setLoaded(true);
  }, [storageKey]);
  useEffect(() => {
    if (!loaded) return;
    try { localStorage.setItem(storageKey, JSON.stringify(timers)); } catch {}
  }, [storageKey, timers, loaded]);
  useEffect(() => {
    if (!Object.keys(timers).length) return;
    const t = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (Object.values(timers).some((end) => end <= n)) {
        ring();
        setTimers((x) => Object.fromEntries(Object.entries(x).filter(([, end]) => end > n)));
      }
    }, 1000);
    return () => clearInterval(t);
  }, [timers]);

  return {
    timers,
    now,
    start: (key: string, minutes: number) => { setNow(Date.now()); setTimers((x) => ({ ...x, [key]: Date.now() + minutes * 60_000 })); },
    stop: (key: string) => setTimers((x) => Object.fromEntries(Object.entries(x).filter(([k]) => k !== key))),
    clear: () => setTimers({}),
  };
}

/** Écran maintenu allumé (Safari iOS 16.4+), repris au retour sur la page ; `true` si obtenu. */
export function useWakeLock(): boolean {
  const [awake, setAwake] = useState(false);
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
  return awake;
}

/** Liste d'identifiants cochés, gardée sur l'appareil. */
export function useDoneList<T extends string | number>(storageKey: string) {
  const [done, setDone] = useState<T[]>([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    try { setDone(JSON.parse(localStorage.getItem(storageKey) ?? "[]") as T[]); } catch {}
    setLoaded(true);
  }, [storageKey]);
  useEffect(() => {
    if (!loaded) return;
    try { localStorage.setItem(storageKey, JSON.stringify(done)); } catch {}
  }, [storageKey, done, loaded]);
  return { done, toggle: (id: T) => setDone((x) => (x.includes(id) ? x.filter((d) => d !== id) : [...x, id])), reset: () => setDone([]) };
}

export function TimerHint({ shortcut, serverTimers, telegram }: { shortcut: string; serverTimers: boolean; telegram: boolean | null }) {
  return (
    <p className="text-xs text-zinc-500">
      {shortcut ? "⏱ lance aussi le minuteur de ton iPhone. " : ""}
      {telegram === true || (telegram === null && serverTimers)
        ? "À la fin d'un minuteur, tu reçois un message Telegram, même écran verrouillé."
        : telegram === false
          ? "Telegram n'est pas connecté : le minuteur ne sonne que si cette page reste ouverte."
          : "Le minuteur sonne tant que cette page reste ouverte."}
      {!shortcut && serverTimers ? " Pour lancer le minuteur de l'iPhone d'un geste : Réglages → Minuteur de cuisine." : ""}
    </p>
  );
}

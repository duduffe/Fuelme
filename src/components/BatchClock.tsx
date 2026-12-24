"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ring, useWakeLock } from "./useTimers";

/**
 * Pendant le batch : l'écran reste allumé, sonne et se met à jour à chaque heure de `at` (ms), et quand l'appli revient à
 * l'écran. Tout est gardé sur le serveur : un autre téléphone peut prendre le relais.
 */
export function BatchClock({ at }: { at: number[] }) {
  const router = useRouter();
  const next = Math.min(...at);
  useWakeLock();
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setInterval(() => {
      if (Date.now() < next) return;
      clearInterval(timer);
      if (document.visibilityState === "visible") ring();
      router.refresh();
    }, 1000);
    return () => clearInterval(timer);
  }, [next, router]);
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === "visible") router.refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [router]);
  return null;
}

/** « dans 12 min », puis « dans 45 s ». */
export function Countdown({ to }: { to: number }) {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setLeft(Math.max(0, Math.round((to - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [to]);
  if (left === null) return null;
  const min = Math.ceil(left / 60);
  return <span className="tabular-nums">{left < 60 ? `dans ${left} s` : min < 60 ? `dans ${min} min` : `dans ${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")}`}</span>;
}

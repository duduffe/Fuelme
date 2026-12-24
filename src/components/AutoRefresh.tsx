"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

const CHECK_MS = 15_000;

/**
 * L'écran avance tout seul : la page se relit dans `inS` secondes (l'heure de la consigne suivante), et quand l'appli
 * revient à l'écran. Rien ne se passe quand elle est cachée. `stamp` : l'heure de cette lecture, qui relance l'attente.
 */
export function AutoRefresh({ inS, stamp }: { inS: number; stamp: string }) {
  const router = useRouter();
  useEffect(() => {
    const at = Date.now() + inS * 1000;
    let hidden = document.visibilityState !== "visible";
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && Date.now() >= at) router.refresh();
    }, CHECK_MS);
    const onVisibility = () => {
      if (document.visibilityState === "visible" && hidden) router.refresh();
      hidden = document.visibilityState !== "visible";
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [inS, stamp, router]);
  return null;
}

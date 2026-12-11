"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { startBatchTimerAction, stopBatchTimerAction } from "@/app/batch/actions";
import { runbookClock, type RunbookItem } from "@/domain/batchRunbook";
import { formatClock, formatQuantity, shortcutTimerUrl, timerRemainingS } from "@/domain/cookView";
import { applianceWithTemp, formatT } from "./labels";
import { TimerHint, useDoneList, useTimers, useWakeLock } from "./useTimers";

const ICON = { cuisson: "🍳", feculent: "🍚", boite: "📦" } as const;

/**
 * Déroulé du batch : une seule liste dans l'ordre réel, avec pour chaque moment quoi faire (étapes de la
 * fiche, pesées, appareil), ce qui cuit pendant ce temps, les temps morts, un minuteur par cuisson et
 * des cases « Fait ». Heure de début choisie → heures réelles.
 */
export function BatchRunbook({ week, items, hrefs, serverTimers, shortcut }: {
  week: string;
  items: RunbookItem[];
  /** Lien « Cuisiner » par identifiant de recette (slug). */
  hrefs: Record<string, string>;
  serverTimers: boolean;
  shortcut: string;
}) {
  const t = useTimers(`fuelme.batch.${week}.timers`);
  const d = useDoneList<string>(`fuelme.batch.${week}.done`);
  const awake = useWakeLock();
  const [telegram, setTelegram] = useState<boolean | null>(null);
  const [startAt, setStartAt] = useState("");
  useEffect(() => {
    try { setStartAt(localStorage.getItem(`fuelme.batch.${week}.start`) ?? ""); } catch {}
  }, [week]);
  const saveStart = (v: string) => {
    setStartAt(v);
    try { localStorage.setItem(`fuelme.batch.${week}.start`, v); } catch {}
  };
  const when = (min: number) => (startAt ? runbookClock(startAt, min) : formatT(min));
  const current = items.find((x) => !d.done.includes(x.id))?.id ?? null;
  const start = (it: RunbookItem) => {
    t.start(it.id, it.autonomousMin);
    if (serverTimers) void startBatchTimerAction(week, it.id).then(setTelegram).catch(() => setTelegram(false));
  };
  const stop = (it: RunbookItem) => {
    t.stop(it.id);
    if (serverTimers) void stopBatchTimerAction(week, it.id).catch(() => undefined);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label className="flex items-center gap-2">
          Je commence à
          <input type="time" value={startAt} onChange={(e) => saveStart(e.target.value)} className="min-h-11 rounded-xl border border-zinc-300 bg-white px-2 dark:border-zinc-700 dark:bg-zinc-950" />
        </label>
        <button type="button" className="min-h-11 rounded-full bg-zinc-100 px-3 dark:bg-zinc-800" onClick={() => { const n = new Date(); saveStart(`${String(n.getHours()).padStart(2, "0")}:${String(n.getMinutes()).padStart(2, "0")}`); }}>
          Maintenant
        </button>
        {d.done.length > 0 && <button type="button" className="min-h-11 px-2 underline" onClick={() => { d.reset(); t.clear(); }}>Tout décocher</button>}
      </div>
      {awake && <p className="text-xs text-zinc-500">☀️ L&apos;écran reste allumé tant que cette page est ouverte.</p>}
      <ol className="flex flex-col gap-3">
        {items.map((it) => {
          const done = d.done.includes(it.id);
          const isCurrent = it.id === current;
          const end = t.timers[it.id];
          const url = shortcutTimerUrl(shortcut, it.autonomousMin);
          const href = it.recipeSlug ? hrefs[it.recipeSlug] : undefined;
          const idle = "flex min-h-11 items-center rounded-full bg-zinc-100 px-4 font-medium dark:bg-zinc-800";
          return (
            <li key={it.id} className="flex flex-col gap-3">
              {it.waitBeforeMin >= 5 && <p className="text-center text-sm text-zinc-500">⏸ Rien à faire pendant {it.waitBeforeMin} min — reprise à {when(it.at)}</p>}
              <div className={`rounded-2xl p-4 ${isCurrent ? "bg-sky-50 ring-2 ring-sky-500 dark:bg-sky-950" : "bg-white dark:bg-zinc-900"} ${done ? "opacity-50" : ""}`}>
                <p className="text-sm font-semibold tabular-nums text-zinc-500">{when(it.at)} · {ICON[it.kind]} {it.activeMin} min</p>
                <p className={`mt-1 font-semibold leading-snug ${isCurrent ? "text-lg" : ""} ${done ? "line-through" : ""}`}>{it.title}</p>
                {it.appliance !== "aucun" && (
                  <p className="text-sm text-zinc-600 dark:text-zinc-400">
                    {applianceWithTemp(it.appliance, it.ovenTempC)}
                    {it.autonomousMin > 0 && <> · cuit tout seul {it.autonomousMin} min → prêt à {when(it.readyAt)}</>}
                  </p>
                )}
                {!done && (
                  <>
                    {it.ingredients.length > 0 && (
                      <details className="mt-2 text-sm" open={isCurrent || undefined}>
                        <summary className="min-h-9 cursor-pointer font-medium">Pesées ({it.ingredients.length})</summary>
                        <ul className="mt-1 flex flex-col gap-0.5">
                          {it.ingredients.map((g, k) => <li key={k}><b>{formatQuantity(g.quantity, g.unit)}</b> {g.name}</li>)}
                        </ul>
                      </details>
                    )}
                    {it.steps.length > 0 && (
                      <ol className={`mt-2 list-decimal pl-5 leading-relaxed ${isCurrent ? "text-lg" : ""}`}>
                        {it.steps.map((s, k) => <li key={k}>{s}</li>)}
                      </ol>
                    )}
                    {it.later.length > 0 && <p className="mt-2 text-sm text-zinc-500">Ensuite, après la cuisson : {it.later.join(" ")}</p>}
                    {it.kidsTask && <p className="mt-2 text-sm">👧 Atelier enfants : {it.kidsTask}</p>}
                    {it.running.length > 0 && (
                      <p className="mt-2 text-sm text-zinc-500">Pendant ce temps, ça cuit : {it.running.map((r) => `${r.label} (prêt à ${when(r.readyAt)})`).join(" ; ")}</p>
                    )}
                  </>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  {it.autonomousMin > 0 && (end ? (
                    <button type="button" onClick={() => stop(it)} className="min-h-11 rounded-full bg-amber-500 px-4 font-mono font-semibold text-white" aria-label="Arrêter le minuteur">⏱ {formatClock(timerRemainingS(end, t.now))}</button>
                  ) : url ? (
                    <a href={url} onClick={() => start(it)} className={idle}>⏱ {it.autonomousMin} min</a>
                  ) : (
                    <button type="button" onClick={() => start(it)} className={idle}>⏱ {it.autonomousMin} min</button>
                  ))}
                  {href && <Link href={href} className={idle}>Fiche ›</Link>}
                  <button type="button" onClick={() => d.toggle(it.id)} className={`ml-auto min-h-11 rounded-full px-4 font-medium ${done ? "bg-zinc-100 dark:bg-zinc-800" : "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"}`}>
                    {done ? "Refaire" : "Fait ✓"}
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      {current === null && items.length > 0 && <p className="rounded-2xl bg-green-50 p-4 text-green-900 dark:bg-green-950 dark:text-green-200">Batch terminé 🎉</p>}
      <TimerHint shortcut={shortcut} serverTimers={serverTimers} telegram={telegram} />
    </div>
  );
}

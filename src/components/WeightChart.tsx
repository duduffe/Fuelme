"use client";

import { useState } from "react";

export interface ChartPoint {
  /** Libellé du jour (« lun. 7 déc. »). */
  label: string;
  weightKg: number | null;
  averageKg: number | null;
}

const W = 340;
const H = 150;
const PAD = { l: 34, r: 8, t: 10, b: 20 };
const kg = (n: number) => `${n.toFixed(1).replace(".", ",")} kg`;

/** Poids moyen sur 7 jours (trait) et pesées du jour (points discrets). Toucher la courbe affiche les valeurs. */
export function WeightChart({ points }: { points: readonly ChartPoint[] }) {
  const [at, setAt] = useState<number | null>(null);
  const values = points.flatMap((p) => [p.weightKg, p.averageKg]).filter((v): v is number => v !== null);
  if (values.length === 0) return null;
  // Au moins 2 kg d'amplitude : une variation d'eau ne doit pas ressembler à une falaise.
  const mid = (Math.min(...values) + Math.max(...values)) / 2;
  const half = Math.max(1, (Math.max(...values) - Math.min(...values)) / 2 + 0.3);
  const [lo, hi] = [mid - half, mid + half];
  const x = (i: number) => PAD.l + (i / Math.max(1, points.length - 1)) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + ((hi - v) / (hi - lo)) * (H - PAD.t - PAD.b);
  const step = hi - lo > 6 ? 2 : 1;
  const ticks: number[] = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) ticks.push(t);
  let d = "";
  points.forEach((p, i) => {
    if (p.averageKg !== null) d += `${i === 0 || points[i - 1]!.averageKg === null ? "M" : "L"}${x(i).toFixed(1)} ${y(p.averageKg).toFixed(1)}`;
  });
  const pick = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const target = (((e.clientX - box.left) / box.width) * W - PAD.l) / (W - PAD.l - PAD.r) * (points.length - 1);
    let best: number | null = null;
    points.forEach((p, i) => {
      if ((p.weightKg !== null || p.averageKg !== null) && (best === null || Math.abs(i - target) < Math.abs(best - target))) best = i;
    });
    setAt(best);
  };
  const sel = at === null ? null : points[at]!;
  return (
    <div>
      <p className="min-h-5 text-xs tabular-nums text-zinc-600 dark:text-zinc-400" aria-live="polite">
        {sel
          ? [sel.label, sel.averageKg !== null ? `moyenne ${kg(sel.averageKg)}` : null, sel.weightKg !== null ? `pesée ${kg(sel.weightKg)}` : null].filter(Boolean).join(" · ")
          : "Trait : poids moyen sur 7 jours. Points : pesées."}
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} className="mt-1 w-full touch-pan-y select-none" role="img" aria-label="Courbe du poids moyen sur 12 semaines" onPointerDown={pick} onPointerMove={pick}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} className="stroke-zinc-200 dark:stroke-zinc-800" strokeWidth="1" />
            <text x={PAD.l - 6} y={y(t) + 3.5} textAnchor="end" className="fill-zinc-500 text-[10px] tabular-nums">{t}</text>
          </g>
        ))}
        <text x={PAD.l} y={H - 5} className="fill-zinc-500 text-[10px]">{points[0]!.label}</text>
        <text x={W - PAD.r} y={H - 5} textAnchor="end" className="fill-zinc-500 text-[10px]">{points.at(-1)!.label}</text>
        {points.map((p, i) => p.weightKg !== null && <circle key={i} cx={x(i)} cy={y(p.weightKg)} r="1.8" className="fill-zinc-400 dark:fill-zinc-500" />)}
        <path d={d} fill="none" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" className="stroke-violet-600 dark:stroke-violet-400" />
        {sel && at !== null && (
          <>
            <line x1={x(at)} x2={x(at)} y1={PAD.t} y2={H - PAD.b} className="stroke-zinc-400" strokeWidth="1" />
            <circle cx={x(at)} cy={y((sel.averageKg ?? sel.weightKg)!)} r="4.5" strokeWidth="2" className="fill-violet-600 stroke-white dark:fill-violet-400 dark:stroke-zinc-900" />
          </>
        )}
      </svg>
    </div>
  );
}

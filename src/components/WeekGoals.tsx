import Link from "next/link";
import { JOKER_POINTS, type EarnedJokers } from "@/domain/motivation";
import type { WeekGoal } from "@/domain/weekGoals";

/** Un objectif de la semaine : une pastille par réussite. */
export function WeekGoalRow({ g }: { g: WeekGoal }) {
  return (
    <li className="flex min-h-8 items-center justify-between gap-3 text-sm">
      <span>
        {g.label} <span className="whitespace-nowrap tabular-nums text-zinc-500">{g.done}/{g.target}{g.reached ? " ✓" : ""}</span>
      </span>
      <span aria-hidden className="flex shrink-0 gap-1">
        {Array.from({ length: g.target }, (_, i) => (
          <span key={i} className={`size-4 rounded-full ${i < g.done ? "bg-vert" : "bg-zinc-200 dark:bg-zinc-700"}`} />
        ))}
      </span>
    </li>
  );
}

export function WeekGoalList({ goals }: { goals: readonly WeekGoal[] }) {
  return <ul className="mt-1 flex flex-col gap-0.5" aria-label="Objectifs de la semaine">{goals.map((g) => <WeekGoalRow key={g.id} g={g} />)}</ul>;
}

/** Jokers gagnés par les séances faites (série « Repas »). */
export function EarnedJokersLine({ e }: { e: EarnedJokers }) {
  const full = e.available >= JOKER_POINTS.maxJokers;
  return (
    <p className="mt-1 text-sm">
      🃏 Jokers gagnés au sport : <strong className="tabular-nums">{e.available}</strong>
      <span className="text-zinc-600 dark:text-zinc-400"> · {full ? "stock plein" : `${e.points}/${JOKER_POINTS.perJoker} séances vers le prochain`}</span>
    </p>
  );
}

/** Rappel vers « Mes progrès » quand quelque chose y attend l'Athlète. */
export const ProgressLink = ({ children }: { children: React.ReactNode }) => (
  <Link href="/progres" className="mt-2 flex min-h-11 items-center justify-between rounded-xl bg-violet-50 px-3 text-sm font-medium text-violet-900 dark:bg-violet-950 dark:text-violet-200">
    {children}<span aria-hidden>›</span>
  </Link>
);

import Link from "next/link";
import { JOKER_POINTS, type EarnedJokers } from "@/domain/motivation";
import type { IsoDate } from "@/domain/time";
import type { WeekGoal } from "@/domain/weekGoals";
import type { Motivation } from "@/server/services/motivation";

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

/** Jokers gagnés par les séances faites (série « Repas ») : combien, à quoi ça sert, comment avoir le prochain. */
export function EarnedJokersLine({ e }: { e: EarnedJokers }) {
  const full = e.available >= JOKER_POINTS.maxJokers;
  const left = JOKER_POINTS.perJoker - e.points;
  return (
    <div className="mt-3 text-sm">
      <p className="font-semibold">🃏 {e.available === 0 ? "Pas de joker en réserve" : `${e.available} joker${e.available > 1 ? "s" : ""} en réserve`}</p>
      <p className="text-zinc-600 dark:text-zinc-400">
        Un joker pardonne un jour de repas manqué, en plus de celui pardonné chaque semaine.
      </p>
      <p className="text-zinc-600 dark:text-zinc-400">
        {full ? "Réserve pleine." : `Prochain joker : encore ${left} séance${left > 1 ? "s" : ""} de sport.`}
      </p>
    </div>
  );
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const dayName = (d: IsoDate) => new Date(`${d}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "long", timeZone: "UTC" });

/** Série « Sport » : ce qui fait compter un jour, ce qui manque aujourd'hui, et pourquoi elle est à zéro. */
export function SportStreakBlock({ m }: { m: Pick<Motivation, "sport" | "sportToday" | "sportBreak"> }) {
  const { sport: s, sportToday, sportBreak } = m;
  const grey = "text-zinc-600 dark:text-zinc-400";
  return (
    <div className="mt-3 border-t border-zinc-100 pt-3 text-sm dark:border-zinc-800">
      <p className="font-semibold">
        {s.current > 0 ? "🔥 " : ""}Série sport : {s.current} jour{s.current > 1 ? "s" : ""}
        {s.best > s.current && <span className="font-normal text-zinc-500"> · record {s.best}</span>}
      </p>
      <p className={grey}>Pour compter un jour : séances prévues + mouvement du jour (12 min de marche ou course).</p>
      {s.todayDone ? <p>Aujourd&apos;hui compte ✓</p> : sportToday.length > 0 && <p>Aujourd&apos;hui, il reste : {sportToday.join(" et ")}.</p>}
      {s.current > 0 && s.jokerDate && <p>{cap(dayName(s.jokerDate))} manqué : pardonné, ta série continue.</p>}
      {sportBreak.length > 0 && (
        <p className={grey}>Ce qui a manqué : {sportBreak.map((d) => `${dayName(d.date)}, ${d.missing.join(" et ")}`).join(" ; ")}.</p>
      )}
    </div>
  );
}

/** Rappel vers « Mes progrès » quand quelque chose y attend l'Athlète. */
export const ProgressLink = ({ children }: { children: React.ReactNode }) => (
  <Link href="/progres" className="mt-2 flex min-h-11 items-center justify-between rounded-xl bg-violet-50 px-3 text-sm font-medium text-violet-900 dark:bg-violet-950 dark:text-violet-200">
    {children}<span aria-hidden>›</span>
  </Link>
);

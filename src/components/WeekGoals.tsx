import Link from "next/link";
import type { SportWeeks } from "@/domain/motivation";
import type { WeekGoal } from "@/domain/weekGoals";
import type { FreeMeals } from "@/server/services/motivation";

const Dots = ({ done, target }: { done: number; target: number }) => (
  <span aria-hidden className="flex shrink-0 gap-1">
    {Array.from({ length: target }, (_, i) => (
      <span key={i} className={`size-4 rounded-full ${i < done ? "bg-vert" : "bg-zinc-200 dark:bg-zinc-700"}`} />
    ))}
  </span>
);

/** Un objectif de la semaine : une pastille par réussite. */
export function WeekGoalRow({ g }: { g: WeekGoal }) {
  return (
    <li className="flex min-h-8 items-center justify-between gap-3 text-sm">
      <span>
        {g.label} <span className="whitespace-nowrap tabular-nums text-zinc-500">{g.done}/{g.target}{g.reached ? " ✓" : ""}</span>
      </span>
      <Dots done={g.done} target={g.target} />
    </li>
  );
}

export function WeekGoalList({ goals }: { goals: readonly WeekGoal[] }) {
  return <ul className="mt-1 flex flex-col gap-0.5" aria-label="Objectifs de la semaine">{goals.map((g) => <WeekGoalRow key={g.id} g={g} />)}</ul>;
}

/** Repas libres de la semaine : combien il en reste, et ce qu'ils font. */
export function FreeMealsLine({ f }: { f: FreeMeals }) {
  const left = f.allowed - f.used;
  return (
    <div className="mt-3 text-sm">
      <p className="font-semibold">🍽 {left > 0 ? `Encore ${left} repas libre${left > 1 ? "s" : ""} cette semaine` : "Repas libres de la semaine : pris"}</p>
      <p className="text-zinc-600 dark:text-zinc-400">
        {left <= 0
          ? "Un autre écart n'est pas grave : note-le, et reprends au repas suivant. Le compteur repart lundi."
          : f.copieuxUsed
            ? "Ton repas copieux est pris : garde le prochain normal ou léger. Ta série continue."
            : `${left > 1 ? "L'un d'eux peut" : "Il peut"} être copieux. Note-le avec « J'ai mangé autre chose » : ta série continue.`}
      </p>
    </div>
  );
}

/** Série « Sport » : jours de la semaine déjà comptés, et ce qui fait compter un jour. */
export function SportStreakBlock({ s }: { s: SportWeeks }) {
  const left = s.week.target - s.week.done;
  return (
    <div className="mt-3 border-t border-zinc-100 pt-3 text-sm dark:border-zinc-800">
      <p className="font-semibold">
        {s.current > 0 ? "🔥 " : ""}Série sport : {s.current} semaine{s.current > 1 ? "s" : ""}
        {s.best > s.current && <span className="font-normal text-zinc-500"> · record {s.best}</span>}
      </p>
      {s.week.target > 0 && (
        <div className="flex min-h-8 items-center justify-between gap-3">
          <span>Jours de sport <span className="tabular-nums text-zinc-500">{s.week.done}/{s.week.target}{s.week.reached ? " ✓" : ""}</span></span>
          <Dots done={s.week.done} target={s.week.target} />
        </div>
      )}
      <p className="text-zinc-600 dark:text-zinc-400">
        {s.week.target === 0
          ? "Vacances : rien à tenir cette semaine."
          : left > 0
            ? `Encore ${left} jour${left > 1 ? "s" : ""} pour réussir ta semaine. Une séance ou 12 min de marche suffit.`
            : "Semaine réussie, le reste est du bonus. Le repos compte aussi."}
      </p>
    </div>
  );
}

/** Rappel vers « Mes progrès » quand quelque chose y attend l'Athlète. */
export const ProgressLink = ({ children }: { children: React.ReactNode }) => (
  <Link href="/progres" className="mt-2 flex min-h-11 items-center justify-between rounded-xl bg-violet-50 px-3 text-sm font-medium text-violet-900 dark:bg-violet-950 dark:text-violet-200">
    {children}<span aria-hidden>›</span>
  </Link>
);

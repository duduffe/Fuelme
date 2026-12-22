import Link from "next/link";
import { addDays, weekStart, type IsoDate } from "@/domain/time";
import { weekName, weekOffset, type WeekStep, type WeekStepId } from "@/domain/weekNav";
import { formatDay } from "./ui";

const STEP_HREF: Record<WeekStepId, string> = { menu: "/menu", courses: "/courses", batch: "/batch" };

/**
 * En-tête commun de Menu, Courses et Batch : quelle semaine on regarde (nom parlant + dates),
 * retour à la semaine en cours, et les 3 étapes dans l'ordre avec celle à faire maintenant.
 * La semaine affichée est gardée d'une étape à l'autre.
 */
export function WeekHeader({ base, week, today, steps, hint, away = false }: {
  base: "/menu" | "/courses" | "/batch";
  week: IsoDate;
  today: IsoDate;
  steps: readonly WeekStep[];
  hint: string;
  /** Semaine entière de vacances : ni étapes ni consigne. */
  away?: boolean;
}) {
  const offset = weekOffset(week, today);
  const arrow = "flex min-h-11 min-w-11 items-center justify-center rounded-xl bg-zinc-100 text-2xl dark:bg-zinc-800";
  return (
    <div className="flex flex-col gap-2">
      <nav aria-label="Semaine affichée" className="flex items-center justify-between gap-2">
        <Link href={`${base}?w=${addDays(week, -7)}`} className={arrow} aria-label="Semaine précédente">‹</Link>
        <div className="text-center leading-tight">
          <p className="text-lg font-semibold">{weekName(week, today)}</p>
          <p className="text-sm text-zinc-500">{formatDay(week, 1)} → {formatDay(addDays(week, 6), 7)}</p>
        </div>
        <Link href={`${base}?w=${addDays(week, 7)}`} className={arrow} aria-label="Semaine suivante">›</Link>
      </nav>
      {offset !== 0 && (
        <Link href={`${base}?w=${weekStart(today)}`} className="mx-auto flex min-h-9 items-center rounded-full bg-sky-100 px-3 text-sm font-medium text-sky-800 dark:bg-sky-950 dark:text-sky-200">
          ↩ Revenir à cette semaine
        </Link>
      )}
      {away ? <p className="text-center text-sm text-zinc-600 dark:text-zinc-400">🏖 Semaine de vacances : rien à préparer, profite !</p> : (<>
      <ol aria-label="Étapes de la semaine" className="grid grid-cols-3 gap-1.5">
        {steps.map((s) => {
          const here = STEP_HREF[s.id] === base;
          const tone = s.state === "done"
            ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
            : s.state === "todo"
              ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
              : "bg-zinc-100 text-zinc-500 dark:bg-zinc-800";
          return (
            <li key={s.id}>
              <Link
                href={`${STEP_HREF[s.id]}?w=${week}`}
                aria-current={here ? "step" : undefined}
                className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-1 text-sm font-medium ${tone} ${here ? "ring-2 ring-zinc-900 dark:ring-zinc-100" : ""}`}
              >
                <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/70 text-xs font-bold dark:bg-black/30">{s.state === "done" ? "✓" : s.n}</span>
                {s.label}
                <span className="sr-only">{s.state === "done" ? " : fait" : s.state === "todo" ? " : à faire" : " : plus tard"}</span>
              </Link>
            </li>
          );
        })}
      </ol>
      <p className="text-center text-sm text-zinc-600 dark:text-zinc-400">{hint}</p>
      </>)}
    </div>
  );
}

export function parseWeek(w: string | undefined, fallback: string, mondayOf: (d: string) => string): string {
  return w && /^\d{4}-\d{2}-\d{2}$/.test(w) ? mondayOf(w) : fallback;
}

import Link from "next/link";
import { isoWeekday } from "@/domain/time";
import type { treatFor } from "@/domain/treats";
import type { Motivation } from "@/server/services/motivation";
import { Card, formatDay } from "./ui";
import { FreeMealsLine, SportStreakBlock } from "./WeekGoals";

const day = (d: string) => formatDay(d, isoWeekday(d));

export interface EarnedTreat { date: string; at: number; reward: string; treat: ReturnType<typeof treatFor>; plannedOn: string | null }

/** « Mes séries » : la série repas, le plaisir en vue et ceux déjà gagnés, puis la série sport. L'accueil n'en garde qu'une ligne. */
export function StreakCard({ m, earned, canEdit }: { m: Motivation; earned: readonly EarnedTreat[]; canEdit: boolean }) {
  const { meals, stake } = m;
  const goal = (!stake.todayDone && stake.today) || stake.next;
  const joker = meals.current > 0 ? meals.jokerDate : null;
  return (
    <Card>
      <h2 className="font-semibold">Mes séries</h2>
      <p className="mt-2 text-sm font-semibold">
        {meals.current > 0 ? "🔥 " : ""}Série repas : {meals.current} jour{meals.current > 1 ? "s" : ""}
        {meals.best > meals.current && <span className="font-normal text-zinc-500"> · record {meals.best}</span>}
      </p>
      {goal && (
        <>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800" role="progressbar" aria-label="Vers le prochain plaisir" aria-valuemin={0} aria-valuemax={goal.at} aria-valuenow={Math.min(meals.current, goal.at)}>
            <div className="h-full rounded-full bg-vert" style={{ width: `${Math.min(100, Math.round((meals.current / goal.at) * 100))}%` }} />
          </div>
          <p className="mt-2 text-sm">🎁 <strong>{goal.at} jours</strong> : {goal.reward}</p>
        </>
      )}
      {(m.comeback || m.offPlanToday) && (
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          {m.comeback ? "💪 Bravo pour le retour : ta journée est complète, après un jour manqué hier." : "Un repas différent aujourd'hui, et c'est noté : la régularité se joue sur la semaine, pas sur un repas."}
        </p>
      )}
      {joker && <p className="mt-1 text-sm">🃏 {day(joker)} manqué : pardonné, ta série continue.</p>}
      {earned.map((e) => (
        <div key={`${e.date}-${e.at}`} className="mt-1 text-sm font-medium text-green-800 dark:text-green-300">
          <p>🏅 Gagné le {day(e.date)} ({e.at} jours) : {e.reward}</p>
          {e.plannedOn && <p className="font-normal">Au dîner du {day(e.plannedOn)} ✓</p>}
          {canEdit && e.treat && !e.plannedOn && (
            <Link href={`/menu/recompense?plat=${e.treat.slug}`} className="mt-1 flex min-h-11 items-center justify-center rounded-xl bg-green-700 px-4 font-semibold text-white">🎁 Mettre au menu</Link>
          )}
        </div>
      ))}
      {m.freeMeals && <FreeMealsLine f={m.freeMeals} />}
      <SportStreakBlock s={m.sport} />
      <p className="mt-3 text-xs text-zinc-500">« Journée suivie », le soir, fait avancer la série repas. Un jour manqué par semaine est pardonné, le deuxième remet à zéro. La série sport compte les semaines.</p>
    </Card>
  );
}

import { measureAction } from "@/app/day-actions";
import type { BodyMeasure } from "@/domain/bodyTrend";
import { bodyTrendLines } from "@/domain/bodyTrend";
import { PAUSE_TEXT, type GoalPhase } from "@/domain/goal";
import type { IsoDate } from "@/domain/time";
import { Card } from "./ui";

const input = "min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3 tabular-nums dark:border-zinc-700 dark:bg-zinc-950";

/** Suivi « m'affiner » : saisie du jour et tendances (jamais de cible de poids). */
export function BodyTracking({ date, measures, goal, canEdit }: { date: IsoDate; measures: readonly BodyMeasure[]; goal: GoalPhase; canEdit: boolean }) {
  const today = measures.find((m) => m.date === date);
  const lines = bodyTrendLines(measures, date);
  const fmt = (n: number | null | undefined) => (n == null ? "" : String(n).replace(".", ","));
  return (
    <Card>
      <h2 className="font-semibold">📏 Suivi « m&apos;affiner »</h2>
      <p className="mt-1 text-sm">
        {goal.phase === "affiner"
          ? "Phase « m'affiner » : déficit surtout les Jours Verts."
          : `Pas de déficit en ce moment : ${goal.reasons.map((r) => PAUSE_TEXT[r]).join(", ")}.`}
      </p>
      <ul className="mt-1 list-disc pl-5 text-sm" aria-label="Tendances">
        {lines.map((l) => <li key={l}>{l}</li>)}
      </ul>
      {canEdit && (
        <form action={measureAction} className="mt-2 grid grid-cols-3 gap-2 text-sm" aria-label="Mesures du jour">
          <input type="hidden" name="date" value={date} />
          <label className="flex flex-col gap-1">Poids (kg)<input name="weightKg" inputMode="decimal" defaultValue={fmt(today?.weightKg)} placeholder="ex. 79,4" className={input} /></label>
          <label className="flex flex-col gap-1">Taille (cm)<input name="waistCm" inputMode="decimal" defaultValue={fmt(today?.waistCm)} placeholder="nombril" className={input} /></label>
          <label className="flex flex-col gap-1">Hanches (cm)<input name="hipsCm" inputMode="decimal" defaultValue={fmt(today?.hipsCm)} className={input} /></label>
          <button className="col-span-3 min-h-11 rounded-xl bg-violet-600 font-semibold text-white">Enregistrer</button>
        </form>
      )}
      <p className="mt-2 text-xs text-zinc-500">Poids le matin, lu en moyenne sur 7 jours ; tour de taille une fois par semaine. Ce n&apos;est pas un avis médical.</p>
    </Card>
  );
}

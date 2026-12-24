import { checkpointAction, measureAction, removeStepAction } from "@/app/day-actions";
import type { CheckpointInfo } from "@/server/services/checkpoint";
import type { BodyMeasure } from "@/domain/bodyTrend";
import type { TapeReminder } from "@/domain/bodyTape";
import { bodyTrendLines, compositionLines, TAPES } from "@/domain/bodyTrend";
import { PAUSE_TEXT, type GoalPhase } from "@/domain/goal";
import { isoWeekday, type IsoDate } from "@/domain/time";
import { Card, formatDay } from "./ui";

const input = "min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3 tabular-nums dark:border-zinc-700 dark:bg-zinc-950";

/** Suivi « m'affiner » : saisie du jour et tendances (jamais de cible de poids). */
export function BodyTracking({ date, measures, tape, goal, canEdit, checkpoint, luteal }: { luteal: boolean; tape: TapeReminder; date: IsoDate; measures: readonly BodyMeasure[]; goal: GoalPhase; canEdit: boolean; checkpoint: CheckpointInfo }) {
  const today = measures.find((m) => m.date === date);
  const lines = [...bodyTrendLines(measures, date, tape.due), ...checkpoint.lines];
  const composition = compositionLines(measures, date);
  const questions = [
    ["hungry", "As-tu faim entre les repas ?"],
    ["tired", "Te sens-tu fatiguée ou faible ?"],
    ["sessionsOk", "Tes séances se passent-elles bien ?"],
  ] as const;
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
      {composition.length > 0 && (
        <>
          <ul className="mt-2 list-disc pl-5 text-sm" aria-label="Composition corporelle">
            {composition.map((l) => <li key={l}>{l}</li>)}
          </ul>
          <p className="text-xs text-zinc-500">Composition mesurée par la balance (moyenne sur 7 jours) : indicative, elle varie avec l&apos;hydratation.</p>
        </>
      )}
      {canEdit && checkpoint.view.due && (
        <form action={checkpointAction} className="mt-2 rounded-xl border border-violet-300 p-3 text-sm dark:border-violet-800" aria-label="Point des 4 semaines">
          <p className="font-semibold">Point des 4 semaines : tu stagnes. Comment te sens-tu ?</p>
          {questions.map(([name, label]) => (
            <div key={name} role="group" aria-label={label} className="mt-2 flex min-h-11 items-center justify-between gap-3">
              <span>{label}</span>
              <span className="flex gap-4">
                <label className="flex min-h-11 items-center gap-1"><input type="radio" name={name} value="oui" required /> Oui</label>
                <label className="flex min-h-11 items-center gap-1"><input type="radio" name={name} value="non" required /> Non</label>
              </span>
            </div>
          ))}
          <button className="mt-2 min-h-11 w-full rounded-xl bg-violet-600 font-semibold text-white">Valider le point</button>
          <p className="mt-1 text-xs text-zinc-500">Si tout va bien, le déficit se creuse d&apos;un cran (environ 100 kcal par jour). Sinon, une semaine d&apos;entretien.</p>
        </form>
      )}
      {canEdit && checkpoint.state.steps > 0 && (
        <form action={removeStepAction} className="mt-2">
          <button className="min-h-11 w-full rounded-xl border border-zinc-300 text-sm dark:border-zinc-700">Retirer un cran de déficit</button>
        </form>
      )}
      {canEdit && (
        <form action={measureAction} className="mt-2 grid grid-cols-2 gap-2 text-sm" aria-label="Mesures du jour">
          <input type="hidden" name="date" value={date} />
          <label className="col-span-2 flex flex-col gap-1">Poids (kg)<input name="weightKg" inputMode="decimal" defaultValue={fmt(today?.weightKg)} placeholder="ex. 79,4" className={input} /></label>
          <p className="col-span-2 mt-1">
            <span className="font-medium">Mensurations</span>
            <span className="text-zinc-600 dark:text-zinc-400">{tape.due ? " · à prendre maintenant" : tape.next ? ` · prochaine fois : ${formatDay(tape.next, isoWeekday(tape.next))}` : ""}</span>
            <span className="block text-xs text-zinc-500">Le matin, avant le sport. Mètre à plat, sans serrer, toujours du même côté.</span>
          </p>
          {TAPES.map((t) => (
            <label key={t.field} className="flex flex-col gap-1">
              <span>{t.short} (cm)<span className="block text-xs text-zinc-500">{t.where}</span></span>
              <input name={t.field} inputMode="decimal" defaultValue={fmt(today?.[t.field])} className={input} />
            </label>
          ))}
          <label className="col-span-2 flex min-h-11 items-center gap-2">
            <input type="checkbox" name="retention" defaultChecked={today ? !!today.retention : luteal} className="size-5" />
            Rétention d&apos;eau (autour des règles) : ne pas compter dans les tendances
          </label>
          <button className="col-span-2 min-h-11 rounded-xl bg-violet-600 font-semibold text-white">Enregistrer</button>
        </form>
      )}
      <p className="mt-2 text-xs text-zinc-500">Poids le matin, lu en moyenne sur 7 jours ; mensurations toutes les 2 semaines. Ce n&apos;est pas un avis médical.</p>
    </Card>
  );
}

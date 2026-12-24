import { hasAssumedStart, type SessionEval } from "@/domain/sessions";
import { SESSION_TIMINGS } from "@/domain/types";
import { timingAction, zapAction } from "@/app/day-actions";
import { TapButton } from "./TapButton";
import { Badge, chip } from "./ui";

const CATEGORY_BADGE = {
  commute: "Vélotaf",
  movement: "Mouvement",
  strength: "Muscu (hors TSS)",
  cardio: null,
  skipped: null,
} as const;
const TIMING_LABEL = { matin: "Matin", midi: "Midi", soir: "Soir" } as const;

/**
 * Séance : ligne d'une liste (« Demain »), ou carte dans la chronologie du jour (`timeline`) avec son heure en
 * tête, le ravitaillement à prendre pendant l'effort et une couleur d'alerte si l'horaire n'est pas renseigné.
 */
export function SessionRow({ e, canEdit, canZap, timeline = false, fueling = null }: {
  e: SessionEval; canEdit: boolean; canZap: boolean; timeline?: boolean;
  fueling?: { carbs: string; sodium: string; sodiumHelp: string; energy: string | null } | null;
}) {
  const w = e.workout;
  const skipped = w.status === "skipped";
  const assumed = hasAssumedStart(w) && (e.category === "cardio" || e.category === "strength");
  const untimedPlanned = w.startTime === null && w.status !== "completed";
  const timing = w.timingOverride ?? null;
  return (
    <li
      className={
        timeline
          ? `flex flex-col gap-2 rounded-2xl border-2 p-4 shadow-sm ${assumed ? "border-amber-400 bg-amber-50 dark:bg-amber-950" : "border-sky-300 bg-sky-50 dark:border-sky-900 dark:bg-sky-950"}`
          : `flex flex-col gap-2 border-t border-zinc-100 py-3 first:border-t-0 first:pt-0 last:pb-0 dark:border-zinc-800 ${assumed ? "rounded-xl bg-amber-50 px-2 dark:bg-amber-950" : ""}`
      }
      data-session={w.id}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={`font-semibold ${skipped ? "text-zinc-400 line-through" : ""}`}>
            {timeline && <span className="mr-2 tabular-nums text-zinc-500">{e.start}</span>}
            {timeline && e.category !== "commute" && e.category !== "movement" ? "Séance : " : ""}{w.title}
          </p>
          <p className="text-sm text-zinc-500">
            {w.startTime ?? `sans heure · ${timing ? TIMING_LABEL[timing].toLowerCase() : "supposée"} (${e.start})`} · {w.durationMin} min
            {e.category !== "strength" && e.category !== "skipped" && <> · TSS {Math.round(e.tss)}</>}
          </p>
          <div className="mt-1 flex flex-wrap gap-1">
            {w.status === "completed" && <Badge tone="ok">Réalisée</Badge>}
            {skipped && <Badge tone="muted">Zappée</Badge>}
            {e.brickId && <Badge>Brick</Badge>}
            {CATEGORY_BADGE[e.category] && <Badge>{CATEGORY_BADGE[e.category]}</Badge>}
            {e.intense && e.category === "cardio" && <Badge tone="warn">Intensité</Badge>}
            {e.tssEstimated && e.category === "cardio" && <Badge tone="warn">TSS estimé</Badge>}
            {assumed && !skipped && <Badge tone="warn">⏰ Horaire à renseigner</Badge>}
          </div>
          {assumed && !skipped && (
            <p className="mt-1 text-sm text-amber-900 dark:text-amber-200">
              Pas d&apos;horaire dans intervals.icu : je la place à {e.start.replace(":", " h ")}. Renseigne l&apos;heure là-bas, ou choisis un moment ci-dessous.
            </p>
          )}
          {fueling && !skipped && w.status !== "completed" && (
            <div className="mt-2 text-sm">
              <p className="font-medium">⚡ À prendre pendant la séance</p>
              <p>{fueling.carbs}</p>
              <p>{fueling.sodium}</p>
              <details className="text-xs opacity-80">
                <summary className="flex min-h-9 cursor-pointer items-center">Comment doser le sodium ?</summary>
                <p>{fueling.sodiumHelp}</p>
              </details>
            </div>
          )}
          {fueling?.energy && !skipped && <p className="mt-1 text-sm">{fueling.energy}</p>}
        </div>
        {canEdit && canZap && w.status !== "completed" && (
          <form action={zapAction} className="shrink-0">
            <input type="hidden" name="workoutId" value={w.id} />
            {skipped ? (
              <TapButton name="undo" value="1" className="bg-zinc-100 dark:bg-zinc-800">Rétablir</TapButton>
            ) : (
              <TapButton className="bg-rouge text-white">Zapper</TapButton>
            )}
          </form>
        )}
      </div>
      {canEdit && untimedPlanned && !skipped && (
        <form action={timingAction} className="flex gap-1" aria-label="Moment de la séance">
          <input type="hidden" name="workoutId" value={w.id} />
          {SESSION_TIMINGS.map((t) => (
            <TapButton key={t} name="timing" value={t} pressed={timing === t} className={`flex-1 ${chip(timing === t)}`}>
              {TIMING_LABEL[t]}
            </TapButton>
          ))}
        </form>
      )}
    </li>
  );
}

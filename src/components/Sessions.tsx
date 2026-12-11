import type { SessionEval } from "@/domain/sessions";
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

export function SessionRow({ e, canEdit, canZap }: { e: SessionEval; canEdit: boolean; canZap: boolean }) {
  const w = e.workout;
  const skipped = w.status === "skipped";
  const untimedPlanned = w.startTime === null && w.status !== "completed";
  const timing = w.timingOverride ?? null;
  return (
    <li className="flex flex-col gap-2 border-t border-zinc-100 py-3 first:border-t-0 first:pt-0 last:pb-0 dark:border-zinc-800">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={`font-semibold ${skipped ? "text-zinc-400 line-through" : ""}`}>{w.title}</p>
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
          </div>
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

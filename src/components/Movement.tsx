import { WALK } from "@/domain/constants";
import type { DayPlan } from "@/domain/dayPlan";
import { movementAction } from "@/app/day-actions";
import { TapButton } from "./TapButton";
import { Badge, Card } from "./ui";

/** Bouger : la marche des jours sans séance ni vélotaf, à heure fixe. Rien à choisir. */
export function MovementCard({ plan, canEdit }: { plan: DayPlan; canEdit: boolean }) {
  const m = plan.movement;
  return (
    <Card>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold">Bouger</h2>
          <p className="mt-1">{m.start ? `${m.start.replace(":", " h ")} : ${WALK.durationMin} min de marche` : m.reason}</p>
        </div>
        {m.start && m.status === "done" && <Badge tone="ok">Fait ✓</Badge>}
      </div>
      {canEdit && m.start && (
        <form action={movementAction} className="mt-3">
          <input type="hidden" name="date" value={plan.date} />
          {m.status === "done"
            ? <TapButton name="status" value="pending" className="w-full bg-zinc-100 dark:bg-zinc-800">Annuler</TapButton>
            : <TapButton name="status" value="done" className="w-full bg-vert text-white">Fait</TapButton>}
        </form>
      )}
    </Card>
  );
}

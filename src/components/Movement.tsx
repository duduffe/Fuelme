import type { DayPlan } from "@/domain/dayPlan";
import { MOVEMENT_SLOTS } from "@/domain/types";
import { movementAction } from "@/app/day-actions";
import { TapButton } from "./TapButton";
import { Badge, Card, chip } from "./ui";

const MODE = {
  run_walk: "Course/Marche ≤ 140 bpm",
  fast_walk: "Marche rapide GLUT4",
  covered: "Couvert par ta séance CAP/Brick",
} as const;
const SLOT = { matin: "Matin", avant_dejeuner: "Avant déj.", apres_dejeuner: "Après déj.", fin_journee: "Fin journée", apres_diner: "Après dîner" } as const;

export function MovementCard({ plan, tendonStiffness, canEdit }: { plan: DayPlan; tendonStiffness: boolean; canEdit: boolean }) {
  const m = plan.movement;
  return (
    <Card>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold">Mouvement du jour</h2>
          <p className="mt-1">{MODE[m.mode]}{m.mode !== "covered" && " — 15 à 20 min"}</p>
          {m.mode !== "covered" && <p className="text-sm text-zinc-500">{m.reasons.join(" · ")}</p>}
        </div>
        {m.status === "done" && <Badge tone="ok">Fait ✓</Badge>}
        {m.status === "skipped" && <Badge tone="muted">Zappé</Badge>}
      </div>
      {canEdit && m.mode !== "covered" && (
        <div className="mt-3 flex flex-col gap-2">
          <form action={movementAction} className="grid grid-cols-5 gap-1" aria-label="Créneau">
            <input type="hidden" name="date" value={plan.date} />
            <input type="hidden" name="kind" value="slot" />
            {MOVEMENT_SLOTS.map((s) => (
              <TapButton key={s} name="slot" value={m.slot === s ? "" : s} pressed={m.slot === s} className={`px-1 text-xs ${chip(m.slot === s)}`}>
                {SLOT[s]}
              </TapButton>
            ))}
          </form>
          <form action={movementAction} className="flex gap-1">
            <input type="hidden" name="date" value={plan.date} />
            <input type="hidden" name="kind" value="status" />
            {m.status === "pending" ? (
              <>
                <TapButton name="status" value="done" className="flex-1 bg-vert text-white">
                  {m.mode === "run_walk" ? "Fait Run/Walk" : "Fait Marche"}
                </TapButton>
                <TapButton name="status" value="skipped" className="bg-zinc-100 dark:bg-zinc-800">Zappé</TapButton>
              </>
            ) : (
              <TapButton name="status" value="pending" className="flex-1 bg-zinc-100 dark:bg-zinc-800">Annuler</TapButton>
            )}
          </form>
          <form action={movementAction}>
            <input type="hidden" name="date" value={plan.date} />
            <input type="hidden" name="kind" value="stiffness" />
            <TapButton name="on" value={tendonStiffness ? "0" : "1"} pressed={tendonStiffness} className={`w-full ${chip(tendonStiffness)}`}>
              {tendonStiffness ? "Raideur tendineuse signalée ✓" : "Signaler une raideur tendineuse"}
            </TapButton>
          </form>
        </div>
      )}
    </Card>
  );
}

import type { DayPlanInput } from "./dayPlan";
import type { Workout } from "./types";

let seq = 0;
export function wo(partial: Partial<Workout> & Pick<Workout, "discipline" | "durationMin">): Workout {
  seq += 1;
  return {
    id: partial.id ?? `w${seq}`,
    date: "2026-12-01",
    startTime: null,
    title: "Séance",
    description: null,
    tssPlanned: null,
    tssActual: null,
    status: "planned",
    ...partial,
  };
}

/** Mardi 1er décembre 2026, 05h00, télétravail, aucune séance. */
export function planInput(over: Partial<DayPlanInput> = {}): DayPlanInput {
  return {
    date: "2026-12-01",
    now: { date: "2026-12-01", time: "05:00" },
    workouts: { yesterday: [], today: [], tomorrow: [] },
    office: { yesterday: false, today: false, tomorrow: false },
    hrvSeries: [],
    tendonStiffness: false,
    movementSlot: null,
    movementManualStatus: "pending",
    ...over,
  };
}

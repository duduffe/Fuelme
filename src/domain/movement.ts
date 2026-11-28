import { MOVEMENT_RULES, MOVEMENT_SLOT_START, NOTIFICATION_RULES, OFFICE_MORNING_MOVEMENT } from "./constants";
import { isRunOrBrick, type SessionEval } from "./sessions";
import { addDays, fromMinutes, toMinutes, type HHMM, type IsoDate } from "./time";
import type { MealSlot, MovementMode, MovementSlot, MovementStatus, WellnessPoint, Workout } from "./types";

/**
 * VFC en baisse : VFC du jour < moyenne des 7 jours précédents − 1 écart-type.
 * Retourne `null` si la donnée est absente ou insuffisante (règle ignorée).
 */
export function hrvIsLow(series: readonly WellnessPoint[], date: IsoDate): boolean | null {
  const byDate = new Map(series.map((p) => [p.date, p.hrv]));
  const today = byDate.get(date);
  if (today === null || today === undefined) return null;
  const window: number[] = [];
  for (let i = 1; i <= MOVEMENT_RULES.hrvWindowDays; i++) {
    const v = byDate.get(addDays(date, -i));
    if (v !== null && v !== undefined) window.push(v);
  }
  if (window.length < MOVEMENT_RULES.hrvMinPoints) return null;
  const mean = window.reduce((s, v) => s + v, 0) / window.length;
  const sd = Math.sqrt(window.reduce((s, v) => s + (v - mean) ** 2, 0) / window.length);
  return today < mean - sd;
}

export interface MovementProposal {
  mode: MovementMode;
  reasons: string[];
}

export function proposeMovement(input: {
  todayEvals: readonly SessionEval[];
  yesterdayEvals: readonly SessionEval[];
  hrvLow: boolean | null;
  tendonStiffness: boolean;
}): MovementProposal {
  if (input.todayEvals.some(isRunOrBrick)) {
    return { mode: "covered", reasons: ["Couvert par ta séance CAP/Brick"] };
  }
  const reasons: string[] = [];
  if (input.yesterdayEvals.some(isRunOrBrick)) reasons.push("Séance CAP/Brick hier");
  if (input.hrvLow === true) reasons.push("VFC en baisse");
  if (input.tendonStiffness) reasons.push("Raideur tendineuse signalée");
  if (reasons.length > 0) return { mode: "fast_walk", reasons };
  return { mode: "run_walk", reasons: ["Aucune séance CAP/Brick hier ni aujourd'hui"] };
}

/** Détection automatique : activité Run/Walk réalisée ≥ 12 min. */
export function movementDetected(today: readonly Workout[]): boolean {
  return today.some(
    (w) =>
      w.status === "completed" &&
      (w.discipline === "run" || w.discipline === "walk" || w.discipline === "brick") &&
      w.durationMin >= MOVEMENT_RULES.detectionMinMin,
  );
}

/** Choix manuel prioritaire ; sinon « fait » dès qu'une activité Run/Walk/Brick ≥ 12 min est réalisée
 *  (y compris la séance CAP/Brick qui « couvre » le défi : planifiée seulement, elle reste en attente). */
export function movementStatus(manual: MovementStatus, today: readonly Workout[], _mode: MovementMode): MovementStatus {
  if (manual !== "pending") return manual;
  return movementDetected(today) ? "done" : "pending";
}

/**
 * Début du mouvement quotidien et heure du rappel selon le créneau choisi et les horaires des prises.
 * Jour de Bureau + Matin : avant le départ en vélotaf (le petit-déjeuner est pris au bureau).
 */
export function movementSlotTiming(
  slot: MovementSlot,
  isOfficeDay: boolean,
  mealTimes: Record<MealSlot, HHMM>,
): { start: HHMM; reminder: HHMM } {
  if (slot === "matin" && isOfficeDay) return { ...OFFICE_MORNING_MOVEMENT };
  const rule = MOVEMENT_SLOT_START[slot];
  const start = toMinutes(mealTimes[rule.after]) + rule.offsetMin;
  return { start: fromMinutes(start), reminder: fromMinutes(start - NOTIFICATION_RULES.movementReminderLeadMin) };
}

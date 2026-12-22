import type { BodyMeasure } from "./bodyTrend";
import { dayComplete, type StreakDay } from "./motivation";

/**
 * Objectifs de la semaine (Athlète, 22 décembre 2026) : nourriture et poids seulement, l'entraînement se suit dans
 * Velocity. Comptés du lundi au dimanche, pour que la semaine reste réussie même avec un jour manqué.
 */
export interface WeekTargets {
  completeDays: number;
  weighIns: number;
}

/** 3 pesées : le minimum pour calculer le poids moyen sur 7 jours (`BODY_TREND.minWeighIns`). */
export const WEEK_TARGETS: WeekTargets = { completeDays: 5, weighIns: 3 };

export type WeekGoalId = keyof WeekTargets;

export interface WeekGoal {
  id: WeekGoalId;
  label: string;
  done: number;
  target: number;
  reached: boolean;
}

export function weekGoals(input: { days: readonly StreakDay[]; measures: readonly BodyMeasure[]; targets: WeekTargets }): WeekGoal[] {
  const goal = (id: WeekGoalId, label: string, done: number): WeekGoal => ({ id, label, done, target: input.targets[id], reached: done >= input.targets[id] });
  return [
    goal("completeDays", "Journées à 4 prises", input.days.filter(dayComplete).length),
    goal("weighIns", "Pesées", input.measures.filter((m) => m.weightKg !== null).length),
  ];
}

/** « 4 sur 5 ». */
export const goalCount = (g: WeekGoal): string => `${g.done} sur ${g.target}`;

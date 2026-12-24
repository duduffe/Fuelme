import { MOVEMENT_RULES } from "./constants";
import type { SessionEval } from "./sessions";
import { addDays, type IsoDate } from "./time";
import type { MovementMode, MovementStatus, WellnessPoint, Workout } from "./types";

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
  reason: string;
}

/**
 * Bouger : une seule consigne, déjà placée (Athlète, 24 décembre 2026 : ne plus rien avoir à décider). Une séance ou le
 * vélotaf suffit pour la journée ; sinon, 30 min de marche à heure fixe (`WALK`). Une séance pas faite n'ajoute rien :
 * la journée reste au repos. Avant : course / marche ou marche rapide « GLUT4 » de 15 à 20 min, créneau à choisir.
 */
export function proposeMovement(todayEvals: readonly SessionEval[], bikeCommute: boolean): MovementProposal {
  if (todayEvals.some((e) => e.category !== "commute")) return { mode: "covered", reason: "Ta séance du jour suffit" };
  if (bikeCommute) return { mode: "covered", reason: "Ton vélo du travail suffit" };
  return { mode: "walk", reason: "Pas de séance ni de vélo aujourd'hui" };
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
export function movementStatus(manual: MovementStatus, today: readonly Workout[]): MovementStatus {
  if (manual !== "pending") return manual;
  return movementDetected(today) ? "done" : "pending";
}

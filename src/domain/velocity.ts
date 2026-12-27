import type { IsoDate } from "./time";
import type { Workout } from "./types";

/** Qui allège les séances après une mauvaise nuit (Réglages) : Fuelme (défaut), ou Velocity, le coach. */
export const EASING_BY = ["fuelme", "velocity"] as const;
export type EasingBy = (typeof EASING_BY)[number];
export const EASING_LABEL: Record<EasingBy, string> = { fuelme: "Fuelme", velocity: "Velocity" };

/** Velocity n'a rien décidé à ce moment-là : Fuelme relit intervals.icu, puis allège lui-même si la nuit a été mauvaise. */
export const VELOCITY_FALLBACK_MIN = 45;
/** Pas de la vérification du secours : une seule relecture par séance. */
export const VELOCITY_CHECK_EVERY_MIN = 5;

const DECISIONS = ["normale", "allegee", "complete"] as const;
export type CoachDecision = (typeof DECISIONS)[number];

/**
 * Décision du matin écrite par Velocity dans la description de la séance :
 * `[velocity] type=dure decision=allegee date=2027-01-11 raison=recuperation prevu=60`.
 * Elle ne vaut que pour le jour écrit : `null` avant la décision, ou si la séance a changé de jour depuis.
 */
export function coachDecision(description: string | null | undefined, date: IsoDate): NonNullable<Workout["coach"]> | null {
  const line = (description ?? "").match(/\[velocity\][^\r\n<]*/gi)?.at(-1)?.toLowerCase();
  if (!line) return null;
  const field = (key: string) => new RegExp(`\\s${key}=([^\\s;,]+)`).exec(line)?.[1];
  const decision = DECISIONS.find((d) => d === field("decision"));
  if (!decision || field("date") !== date) return null;
  return { decision, recovery: decision === "allegee" && field("raison") === "recuperation" };
}
